import { EvolutionError } from '../shared/error.ts'
import { applyChanges, assertManifest, canonicalJson, manifestMap, utf8 } from '../shared/codec.ts'
import type {
  Actor, Change, ChangeSet, CommitRecord, Entry, EventRecord, Manifest, Origin, ProposalRecord, ReadEvidence, Snapshot,
} from '../shared/model.ts'
import { isProtectedEntry } from '../shared/path-rules.ts'
import type { VaultIo } from '../platform/io.ts'
import { VaultDisk, type ReconcileIssue, type ReconcileReport } from './disk.ts'
export type { ReconcileIssue, ReconcileReport } from './disk.ts'
import { conflict, replayCommit, replayRequest, requestHash } from './request-ledger.ts'
import { changedPaths } from './reconcile-scope.ts'
import { projectAfterCommit } from './projecting.ts'
import { VaultDb, type CommitEvent, type CommitOptions, type CommitResult, type EventQuery, type StageOptions } from './store.ts'
export type { CommitEvent, CommitOptions, CommitResult, EventQuery, StageOptions } from './store.ts'
import { SCHEMA_VERSION } from './schema.ts'

export interface OpenVaultOptions {
  readonly root: string
  readonly io: VaultIo
  readonly heldRoot?: string
  /** Optional legacy external memory root (`<DSH_HOME>/memories`); logical memory/* paths map here. */
  readonly memoryRoot?: string
  /** Optional legacy skills root; logical skills/* map directly there and archive/* to <skillsRoot>/.archive. */
  readonly skillsRoot?: string
  readonly lockWaitMs?: number
  readonly autoReconcile?: boolean
  readonly maxFileBytes?: number
  readonly reconcileOnCommit?: boolean
  readonly readOnly?: boolean
}

interface ExternalCandidate {
  readonly path: string
  readonly bytes: Uint8Array | null
  readonly blob?: string
}

function normalizeRoot(root: string): string {
  return root.replaceAll('\\', '/').replace(/\/+$/, '')
}

function isProtected(entry: Entry | undefined): boolean {
  return entry !== undefined && (isProtectedEntry(entry) || entry.attrs?.protectedName === true)
}

export async function openVault(options: OpenVaultOptions): Promise<Vault> {
  const root = normalizeRoot(options.root)
  const heldRoot = options.heldRoot === undefined ? `${root}-held` : normalizeRoot(options.heldRoot)
  await options.io.mkdirp(root)
  const db = VaultDb.open(options.io, `${root}/state.db`, options.io.now(), options.readOnly === true)
  const memoryRoot = options.memoryRoot === undefined ? null : normalizeRoot(options.memoryRoot)
  const requestedSkillsRoot = options.skillsRoot === undefined ? null : normalizeRoot(options.skillsRoot)
  const skillsRoot = requestedSkillsRoot === `${root}/skills` ? null : requestedSkillsRoot
  const vault = new Vault(options.io, root, heldRoot, db, options.lockWaitMs ?? 15_000, options.maxFileBytes ?? 1_048_576, memoryRoot, skillsRoot, options.reconcileOnCommit ?? true)
  if (options.autoReconcile !== false) await vault.reconcile()
  return vault
}

/**
 * Commit vault + checkout projector. All writes happen under one home lock; reads use SQLite snapshots.
 * The Vault object owns no caches: every method re-reads committed state.
 */
export class Vault {
  readonly io: VaultIo
  readonly root: string
  readonly heldRoot: string
  readonly db: VaultDb
  readonly lockWaitMs: number
  readonly maxFileBytes: number
  readonly memoryRoot: string | null
  readonly skillsRoot: string | null
  readonly #reconcileOnCommit: boolean
  readonly #disk: VaultDisk
  #closed = false

  constructor(io: VaultIo, root: string, heldRoot: string, db: VaultDb, lockWaitMs = 15_000, maxFileBytes = 1_048_576, memoryRoot: string | null = null, skillsRoot: string | null = null, reconcileOnCommit = true) {
    this.io = io
    this.root = root
    this.heldRoot = heldRoot
    this.db = db
    this.lockWaitMs = lockWaitMs
    this.maxFileBytes = maxFileBytes
    this.memoryRoot = memoryRoot
    this.skillsRoot = skillsRoot
    this.#reconcileOnCommit = reconcileOnCommit
    this.#disk = new VaultDisk({ io, root, heldRoot, memoryRoot, skillsRoot, maxFileBytes: this.maxFileBytes, db })
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    this.db.close()
  }

  headSeq(): number { return this.db.headSeq() }
  materializedSeq(): number { return this.db.materializedSeq() }
  getCommit(seq: number): CommitRecord | null { return this.db.getCommit(seq) }
  headCommit(): CommitRecord | null { return this.db.getHeadCommit() }

  snapshot(seq?: number): Snapshot {
    const at = seq ?? this.headSeq()
    return { seq: at, manifest: this.db.manifestAt(at) }
  }

  /** Synchronous read snapshot: head seq, manifest and any db read inside fn share one transaction. */
  read<T>(fn: (snapshot: Snapshot) => T): T {
    return this.db.readTransaction(() => {
      const at = this.headSeq()
      return fn({ seq: at, manifest: this.db.manifestAt(at) })
    })
  }

  history(limit = 100): CommitRecord[] { return this.db.listCommits(limit) }

  readBlob(blob: string): Uint8Array | null { return this.db.getObject(blob) }

  putBlob(bytes: Uint8Array, kind = 'blob'): string {
    const blob = this.io.hash(bytes)
    this.db.putObject(blob, bytes, kind, this.io.now())
    return blob
  }

  putText(text: string, kind = 'blob'): string { return this.putBlob(utf8(text), kind) }

  listProposals(state?: ProposalRecord['state']): ProposalRecord[] { return this.db.listProposals(state) }
  getProposal(id: string): ProposalRecord | null { return this.db.getProposal(id) }

  recordRead(actor: string, resource: string, blob: string, via: string, seq = this.headSeq()): void {
    this.db.recordEvidence(actor, resource, blob, via, seq)
  }

  hasRead(actor: string, resource: string, blob: string): boolean {
    return this.db.getEvidence(actor, resource, blob) !== null
  }

  hasReadBlob(actor: string, blob: string): boolean { return this.db.hasEvidenceForBlob(actor, blob) }

  /** All read evidence recorded for one actor key. */
  listReadEvidence(actor: string): ReadEvidence[] { return this.db.listEvidence(actor) }

  /** Append observation/domain events outside a content commit (B-write; headSeq unchanged). */
  async appendEvents(events: readonly CommitEvent[], options: { readonly commitId?: string; readonly requestId?: string } = {}): Promise<{ readonly seqs: number[]; readonly eventSeq: number }> {
    if (events.length === 0) return { seqs: [], eventSeq: this.db.eventSeq() }
    const normalized = events.map((event) => ({
      kind: event.kind, actor: event.actor ?? { kind: 'system' }, payload: event.payload ?? {},
      ...(event.at === undefined ? {} : { at: event.at }),
    }))
    const requestDigest = requestHash(this.io.hash, { events: normalized, commitId: options.commitId ?? null })
    return this.withHomeLock(async () => {
      if (options.requestId !== undefined) {
        const replay = replayRequest(this.db, options.requestId, 'events.append', requestDigest)
        if (replay !== null) {
          const result = replay as { kind?: string; seqs?: number[] } | null
          if (result?.kind === 'events' && Array.isArray(result.seqs)) return { seqs: result.seqs, eventSeq: this.db.eventSeq() }
          throw conflict(options.requestId)
        }
      }
      const seqs: number[] = []
      this.db.runTransaction(() => {
        for (const event of events) {
          seqs.push(this.db.appendEvent(event.kind, event.actor ?? { kind: 'system' }, event.payload ?? {}, options.commitId, event.at))
        }
        if (options.requestId !== undefined) this.db.setRequest(options.requestId, 'events.append', { kind: 'events', seqs }, requestDigest)
      })
      return { seqs, eventSeq: this.db.eventSeq() }
    })
  }

  /** Read the event log (ascending seq); optional kinds/seq filters and newest-limit window. */
  listEvents(query: EventQuery = {}): EventRecord[] {
    return this.db.queryEvents(query)
  }

  eventSeq(): number {
    return this.db.eventSeq()
  }

  async withHomeLock<T>(fn: () => Promise<T>, options: { waitMs?: number; skipIfBusy?: boolean } = {}): Promise<T> {
    const waitMs = options.skipIfBusy === true ? 0 : (options.waitMs ?? this.lockWaitMs); return this.io.withLock(`${this.root}/home`, fn, { waitMs })
  }

  async commit(changeSet: ChangeSet, options: CommitOptions): Promise<CommitResult> {
    const requestDigest = options.requestId === undefined ? undefined : requestHash(this.io.hash, { changeSet, actor: options.actor, origin: options.origin })
    return this.withHomeLock(async () => {
      if (options.requestId !== undefined) {
        const existing = replayCommit<CommitRecord>(this.db, options.requestId, changeSet.intent, requestDigest!)
        if (existing !== null) return { commit: existing, headSeq: this.headSeq(), materializedSeq: this.materializedSeq(), externalCommit: null, replayed: true }
      }
      if (this.#reconcileOnCommit) await this.#reconcileLocked(changedPaths(changeSet.changes))
      const head = this.headSeq()
      if (changeSet.base !== head) throw new EvolutionError('STALE', { base: changeSet.base, head })
      const parent = this.headCommit()
      const commit = this.#insertCommit(changeSet, parent, options.actor, options.origin, options.requestId, options.createdAt ?? this.io.now(), undefined, options.events, requestDigest)
      return projectAfterCommit(this.db, () => this.#materializeLocked(), { commit, headSeq: this.headSeq(), materializedSeq: this.materializedSeq(), replayed: false })
    })
  }

  /** Offline migration sink: validate and insert a complete historical chain into an empty vault, then materialize its head. */
  async importHistory(records: readonly CommitRecord[]): Promise<{ headSeq: number; materializedSeq: number; commits: number }> {
    return this.withHomeLock(async () => {
      if (records.length === 0) return { headSeq: this.headSeq(), materializedSeq: this.materializedSeq(), commits: 0 }
      if (this.headSeq() !== 0) throw new EvolutionError('INVALID_STATE', { reason: 'import-history-not-empty', head: this.headSeq() })
      let previous: Manifest = { entries: [] }
      let previousId: string | null = null
      let previousSeq: number | null = null
      for (let index = 0; index < records.length; index += 1) {
        const record = records[index]!
        if (record.seq !== index + 1) throw new EvolutionError('INVALID_INPUT', { reason: 'history-seq', seq: record.seq, expected: index + 1 })
        if (record.parentSeq !== previousSeq || record.parentId !== previousId) throw new EvolutionError('INVALID_INPUT', { reason: 'history-parent', seq: record.seq })
        const applied = applyChanges(previous, record.changes)
        if (canonicalJson(applied) !== canonicalJson(record.manifest)) throw new EvolutionError('INVALID_INPUT', { reason: 'history-manifest', seq: record.seq })
        for (const entry of record.manifest.entries) {
          if (!this.db.hasObject(entry.blob)) throw new EvolutionError('BLOB_MISSING', { path: entry.path, blob: entry.blob })
        }
        previous = record.manifest
        previousId = record.id
        previousSeq = record.seq
      }
      this.db.runTransaction(() => {
        for (const record of records) {
          this.db.insertCommit(record, this.db.nextRevision())
          this.db.appendEvent('commit', record.actor, { intent: record.intent, summary: record.summary }, record.id, record.createdAt)
        }
        this.db.setHeadSeq(records.length)
        this.db.setMaterializedSeq(0)
      })
      await this.#materializeLocked()
      return { headSeq: this.headSeq(), materializedSeq: this.materializedSeq(), commits: records.length }
    })
  }

  async stageProposal(changeSet: ChangeSet, options: StageOptions): Promise<ProposalRecord> {
    const requestDigest = options.requestId === undefined ? undefined : requestHash(this.io.hash, { changeSet, actor: options.actor, origin: options.origin, policy: options.policy ?? {}, ttlMs: options.ttlMs ?? null })
    return this.withHomeLock(async () => {
      if (options.requestId !== undefined) {
        const replay = replayRequest(this.db, options.requestId, changeSet.intent, requestDigest!)
        if (replay !== null) {
          const result = replay as { kind?: string; proposalId?: string } | null
          if (result?.kind === 'proposal' && typeof result.proposalId === 'string') {
            const existing = this.db.getProposal(result.proposalId)
            if (existing !== null) return existing
          }
          throw conflict(options.requestId)
        }
      }
      await this.#reconcileLocked(changedPaths(changeSet.changes))
      const head = this.headSeq()
      if (changeSet.base !== head) throw new EvolutionError('STALE', { base: changeSet.base, head })
      this.#validateChanges(changeSet, this.snapshot(head).manifest)
      const now = options.now ?? this.io.now()
      const ttl = options.ttlMs === undefined ? 0 : options.ttlMs
      const expiresAt = ttl === null || ttl === 0 ? null : now + ttl
      const proposal: ProposalRecord = {
        id: `prop_${this.io.randomId().replaceAll('-', '').slice(0, 16)}`,
        base: changeSet.base,
        changes: changeSet.changes,
        intent: changeSet.intent,
        summary: changeSet.summary,
        ...(changeSet.reason === undefined ? {} : { reason: changeSet.reason }),
        actor: options.actor,
        origin: options.origin,
        policy: options.policy ?? {},
        state: 'pending',
        expiresAt,
        createdAt: now,
      }
      this.db.runTransaction(() => {
        this.db.insertProposal(proposal)
        this.db.appendEvent('proposal.staged', options.actor, { proposalId: proposal.id, intent: proposal.intent }, undefined)
        if (options.requestId !== undefined) this.db.setRequest(options.requestId, changeSet.intent, { kind: 'proposal', proposalId: proposal.id }, requestDigest!)
      })
      return proposal
    })
  }

  async setProposalOutcome(id: string, state: ProposalRecord['state'], actor?: Actor, commitId?: string, decidedReason?: string): Promise<void> {
    await this.withHomeLock(async () => {
      const proposal = this.db.getProposal(id)
      if (proposal === null) throw new EvolutionError('NOT_FOUND', { proposalId: id })
      if (proposal.state === state) return
      if (proposal.state !== 'pending') throw new EvolutionError('INVALID_STATE', { proposalId: id, state: proposal.state })
      this.db.runTransaction(() => {
        const changed = this.db.updateProposal(id, { state, decidedAt: this.io.now(), ...(actor === undefined ? {} : { decidedBy: actor }), ...(commitId === undefined ? {} : { commitId }), ...(decidedReason === undefined ? {} : { decidedReason }) })
        if (!changed) throw new EvolutionError('INVALID_STATE', { proposalId: id })
        this.db.appendEvent(`proposal.${state}`, actor ?? { kind: 'system' }, { proposalId: id }, commitId)
      })
    })
  }

  /** Atomically verify a pending proposal against the current head, commit its original ChangeSet and mark it approved. */
  async approveProposalAtomic(proposalId: string, options: { decidedBy: Actor; validate?: (proposal: ProposalRecord) => void; events?: readonly CommitEvent[]; allowRebase?: boolean }): Promise<CommitResult> {
    return this.withHomeLock(async () => {
      const proposal = this.db.getProposal(proposalId)
      if (proposal === null) throw new EvolutionError('NOT_FOUND', { proposalId })
      await this.#reconcileLocked(changedPaths(proposal.changes))
      if (proposal.state !== 'pending') throw new EvolutionError('INVALID_STATE', { proposalId, state: proposal.state })
      const now = this.io.now()
      if (proposal.expiresAt !== null && proposal.expiresAt < now) {
        this.db.runTransaction(() => {
          if (!this.db.updateProposal(proposalId, { state: 'expired', decidedAt: now, decidedReason: 'ttl_expired' })) throw new EvolutionError('INVALID_STATE', { proposalId })
          this.db.appendEvent('proposal.expired', options.decidedBy, { proposalId })
        })
        throw new EvolutionError('EXPIRED', { proposalId })
      }
    const head = this.headSeq()
    let effective = proposal
    if (proposal.base !== head) {
      if (options.allowRebase === true) {
        effective = { ...proposal, base: head }
      }
    }
    if (effective.base !== head) {
        this.db.runTransaction(() => {
          if (!this.db.updateProposal(proposalId, { state: 'superseded', decidedAt: now, decidedReason: 'STALE' })) throw new EvolutionError('INVALID_STATE', { proposalId })
          this.db.appendEvent('proposal.superseded', options.decidedBy, { proposalId, base: proposal.base, head })
        })
        throw new EvolutionError('SUPERSEDED', { proposalId, base: proposal.base, head })
      }
      if (options.validate !== undefined) {
        try {
      options.validate(effective)
        } catch (error) {
          const reason = error instanceof EvolutionError ? error.code : 'PLAN_INVALID'
          this.db.runTransaction(() => {
            if (!this.db.updateProposal(proposalId, { state: 'superseded', decidedAt: now, decidedBy: options.decidedBy, decidedReason: reason })) {
              throw new EvolutionError('INVALID_STATE', { proposalId })
            }
            this.db.appendEvent('proposal.superseded', options.decidedBy, { proposalId, base: proposal.base, code: reason })
          })
          throw error
        }
      }
      const changeSet: ChangeSet = {
      base: effective.base, intent: proposal.intent, changes: proposal.changes, summary: proposal.summary,
        ...(proposal.reason === undefined ? {} : { reason: proposal.reason }),
      }
      const commit = this.#insertCommit(changeSet, this.headCommit(), proposal.actor, proposal.origin, undefined, now, {
        proposalId, decidedBy: options.decidedBy,
      }, options.events)
      return projectAfterCommit(this.db, () => this.#materializeLocked(), { commit, headSeq: this.headSeq(), materializedSeq: this.materializedSeq(), replayed: false })
    })
  }

  /** Build an exact rollback ChangeSet to head.parent; authorization/staging happens in the pipeline. */
  buildUndoChangeSet(): ChangeSet {
    const head = this.headCommit()
    if (head === null || head.parentSeq === null) throw new EvolutionError('NOTHING_TO_UNDO', { head: head?.seq ?? null })
    const parent = this.getCommit(head.parentSeq)
    if (parent === null) throw new EvolutionError('NOTHING_TO_UNDO', { head: head.seq, reason: 'parent-pruned' })
    const before = manifestMap(head.manifest)
    const target = manifestMap(parent.manifest)
    const changes: Change[] = []
    for (const [path, entry] of target) {
      const old = before.get(path)
      if (old === undefined || old.blob !== entry.blob || canonicalJson(old.attrs ?? {}) !== canonicalJson(entry.attrs ?? {})) {
        changes.push({ op: 'put', path, blob: entry.blob, attrs: entry.attrs ?? {} })
      }
    }
    for (const path of before.keys()) if (!target.has(path)) changes.push({ op: 'delete', path })
    if (changes.length === 0) throw new EvolutionError('NOTHING_TO_UNDO', { head: head.seq })
    const restored = applyChanges(head.manifest, changes)
    if (canonicalJson(restored) !== canonicalJson(parent.manifest)) throw new EvolutionError('VAULT_CORRUPT', { reason: 'undo-manifest-mismatch' })
    return { base: head.seq, intent: 'history.undo', changes, summary: `Restore manifest of commit ${parent.seq}` }
  }

  async backup(file?: string): Promise<string> {
    return this.withHomeLock(async () => {
      await this.#reconcileLocked()
      const backupDirectory = this.root.endsWith('/evolution') ? `${this.root.slice(0, -'/evolution'.length)}/evolution-backups` : `${this.root}/../evolution-backups`
      const target = (file ?? `${backupDirectory}/evolution-${this.io.now()}.db`).replaceAll('\\', '/')
      const directory = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : '.'
      await this.io.mkdirp(directory)
      await this.io.vacuumInto(this.db.db, target)
      return target
    })
  }

  async reconcile(options: { paths?: readonly string[]; waitMs?: number; skipIfBusy?: boolean; mode?: 'fast' | 'hash' } = {}): Promise<ReconcileReport> {
    const scope = options.paths === undefined ? undefined : new Set(options.paths)
    const lock = { ...(options.waitMs === undefined ? {} : { waitMs: options.waitMs }), ...(options.skipIfBusy === undefined ? {} : { skipIfBusy: options.skipIfBusy }) }
    return this.withHomeLock(async () => await this.#reconcileLocked(scope, options.mode ?? 'hash'), lock)
  }

  #validateChanges(changeSet: ChangeSet, parent: Manifest): Manifest {
    for (const change of changeSet.changes) {
      if (change.op === 'put' && !this.db.hasObject(change.blob)) throw new EvolutionError('BLOB_MISSING', { path: change.path, blob: change.blob })
      if (change.op === 'move' && change.blob !== undefined && !this.db.hasObject(change.blob)) throw new EvolutionError('BLOB_MISSING', { path: change.to, blob: change.blob })
    }
    try {
      return assertManifest(applyChanges(parent, changeSet.changes))
    } catch (error) {
      if (error instanceof EvolutionError) throw error
      throw new EvolutionError('PLAN_INVALID', { reason: 'changes', detail: error instanceof Error ? error.message : String(error) })
    }
  }

  #insertCommit(
    changeSet: ChangeSet,
    parent: CommitRecord | null,
    actor: Actor,
    origin: Origin,
    requestId: string | undefined,
    createdAt: number,
    approval?: { proposalId: string; decidedBy: Actor },
    events?: readonly CommitEvent[],
    requestDigest?: string,
  ): CommitRecord {
    const parentManifest = parent?.manifest ?? { entries: [] }
    const manifest = this.#validateChanges(changeSet, parentManifest)
    const seq = (parent?.seq ?? 0) + 1
    const nonce = this.io.randomId()
    const id = `tx_${this.io.hash(utf8(canonicalJson({
      parent: parent?.id ?? null, manifest, actor, origin, intent: changeSet.intent, summary: changeSet.summary,
      reason: changeSet.reason ?? null, createdAt, nonce,
    })))}`
    const record: CommitRecord = {
      seq, id, parentId: parent?.id ?? null, parentSeq: parent?.seq ?? null, manifest, changes: changeSet.changes,
      actor, origin, intent: changeSet.intent, summary: changeSet.summary,
      ...(changeSet.reason === undefined ? {} : { reason: changeSet.reason }), createdAt,
      ...(requestId === undefined ? {} : { requestId }),
    }
    this.db.runTransaction(() => {
      this.db.insertCommit(record, this.db.nextRevision())
      this.db.setHeadSeq(seq)
      this.db.appendEvent('commit', actor, { intent: changeSet.intent, summary: changeSet.summary }, id)
    for (const event of events ?? []) this.db.appendEvent(event.kind, event.actor ?? actor, event.payload ?? {}, id, event.at)
      if (requestId !== undefined) this.db.setRequest(requestId, changeSet.intent, { kind: 'commit', commitId: id, seq }, requestDigest ?? requestHash(this.io.hash, { changeSet, actor, origin }))
      if (approval !== undefined) {
        const changed = this.db.updateProposal(approval.proposalId, { state: 'approved', decidedAt: createdAt, decidedBy: approval.decidedBy, commitId: id })
        if (!changed) throw new EvolutionError('INVALID_STATE', { proposalId: approval.proposalId })
        this.db.appendEvent('proposal.approved', approval.decidedBy, { proposalId: approval.proposalId }, id)
      }
    })
    return record
  }

  async #materializeLocked(): Promise<CommitRecord | null> {
    const materialized = this.materializedSeq()
    const head = this.headSeq()
    if (materialized >= head) return null
    const baseManifest = this.db.manifestAt(materialized)
    let targetSeq = head
    let targetManifest = this.db.manifestAt(targetSeq)
    const baseMap = manifestMap(baseManifest)
    const targetMap = manifestMap(targetManifest)
    const candidates: ExternalCandidate[] = []
    const paths = [...new Set([...baseMap.keys(), ...targetMap.keys()])].sort()

    for (const path of paths) {
      const diskPath = this.#disk.diskPath(path)
      const base = baseMap.get(path)
      const target = targetMap.get(path)
      const baseHash = base?.blob ?? null
      const targetHash = target?.blob ?? null
      if (base !== undefined && target !== undefined && base.blob === target.blob && base.mode === target.mode) continue
      const protectedPath = isProtected(target ?? base)
      if (await this.#disk.ensureSafeParents(path)) {
        if (target !== undefined) {
          const blobBytes = this.db.getObject(target.blob)
          if (blobBytes === null) throw new EvolutionError('BLOB_MISSING', { path, blob: target.blob })
          await this.#disk.writeEntry(diskPath, target, blobBytes)
        }
        continue
      }
      const stat = await this.io.lstat(diskPath)
      if (stat !== null && stat.kind !== 'file') {
        await this.#disk.holdDiskPath(path, false)
        if (target !== undefined) {
          const blobBytes = this.db.getObject(target.blob)
          if (blobBytes === null) throw new EvolutionError('BLOB_MISSING', { path, blob: target.blob })
          await this.#disk.writeEntry(diskPath, target, blobBytes)
        }
        continue
      }
      const bytes = stat === null ? null : await this.io.readFile(diskPath)
      if (stat !== null && bytes === null) throw new EvolutionError('IO_ERROR', { path })
      const actualHash = bytes === null ? null : this.io.hash(bytes)
      if (actualHash === targetHash) {
        if (target?.mode !== undefined && this.io.chmod !== undefined) await this.io.chmod(diskPath, target.mode)
        continue
      }
      if (actualHash === baseHash) {
        if (target === undefined) await this.io.unlink(diskPath)
        else {
          const blobBytes = this.db.getObject(target.blob)
          if (blobBytes === null) throw new EvolutionError('BLOB_MISSING', { path, blob: target.blob })
          await this.#disk.writeEntry(diskPath, target, blobBytes)
        }
        continue
      }
      if (protectedPath) {
        if (stat !== null) await this.#disk.holdDiskPath(path, false)
        if (target !== undefined) {
          const blobBytes = this.db.getObject(target.blob)
          if (blobBytes === null) throw new EvolutionError('BLOB_MISSING', { path, blob: target.blob })
          await this.#disk.writeEntry(diskPath, target, blobBytes)
        }
        continue
      }
      candidates.push(bytes === null ? { path, bytes: null } : { path, bytes })
    }

    const adopted = await this.#adoptCandidates(candidates, targetSeq, targetManifest, targetMap)
    const markerSkills = new Set<string>()
    for (const [path, entry] of targetMap) {
      if (entry.kind !== 'skill-doc') continue
      const old = baseMap.get(path)
      if (old === undefined || canonicalJson(old.attrs ?? {}) !== canonicalJson(entry.attrs ?? {})) {
        const match = /^skills\/([^/]+)\/SKILL\.md$/.exec(path)
        if (match !== null) markerSkills.add(match[1]!)
      }
    }
    for (const [path, entry] of baseMap) {
      if (entry.kind !== 'skill-doc' || targetMap.has(path)) continue
      const match = /^skills\/([^/]+)\/SKILL\.md$/.exec(path)
      if (match !== null) markerSkills.add(match[1]!)
    }
    for (const id of markerSkills) await this.#disk.syncSkillMarkers(id, targetMap.get(`skills/${id}/SKILL.md`)?.attrs)
    this.db.setMaterializedSeq(adopted.seq)
    if (this.db.getMeta('projection_error') !== null) this.db.setMeta('projection_error', '')
    return adopted.commit
  }

  async #adoptCandidates(
    candidates: readonly ExternalCandidate[],
    targetSeq: number,
    targetManifest: Manifest,
    targetMap: Map<string, Entry>,
  ): Promise<{ commit: CommitRecord | null; seq: number }> {
    if (candidates.length === 0) return { commit: null, seq: targetSeq }
    const changes: Change[] = []
    for (const candidate of candidates) {
      if (candidate.bytes === null) {
        if (targetMap.has(candidate.path)) changes.push({ op: 'delete', path: candidate.path })
      } else {
        const blob = this.io.hash(candidate.bytes)
        this.db.putObject(blob, candidate.bytes, 'blob', this.io.now())
        changes.push({ op: 'put', path: candidate.path, blob })
      }
    }
    if (changes.length === 0) return { commit: null, seq: targetSeq }
    const target = this.db.getCommit(targetSeq)
    const seq = targetSeq + 1
    const manifest = applyChanges(targetManifest, changes)
    const createdAt = this.io.now()
    const actor: Actor = { kind: 'external' }
    const id = `tx_${this.io.hash(utf8(canonicalJson({
      parent: target?.id ?? null, manifest, actor, origin: 'reconcile', intent: 'external', changes, createdAt, nonce: this.io.randomId(),
    })))}`
    const externalCommit: CommitRecord = {
      seq, id, parentId: target?.id ?? null, parentSeq: targetSeq, manifest, changes, actor, origin: 'reconcile',
      intent: 'external', summary: 'Adopt external file changes', createdAt,
    }
    this.db.runTransaction(() => {
      this.db.insertCommit(externalCommit, this.db.nextRevision())
      this.db.setHeadSeq(seq)
      this.db.appendEvent('external.adopted', actor, { paths: changes.map((change) => 'path' in change ? change.path : change.to) }, id)
    })
    return { commit: externalCommit, seq }
  }

  async #reconcileLocked(scope?: ReadonlySet<string>, _mode: 'fast' | 'hash' = 'hash'): Promise<ReconcileReport> {
    if (this.materializedSeq() < this.headSeq()) {
      await this.#materializeLocked()
    }
    const head = this.headSeq()
    const headCommit = this.db.getCommit(head)
    if (headCommit === null && head !== 0) throw new EvolutionError('VAULT_CORRUPT', { reason: 'head-missing', head })
    const headManifest = headCommit?.manifest ?? { entries: [] }
    const headMap = manifestMap(headManifest)
    const scan = await this.#disk.readReconcileDisk(headMap, scope)
    const disk = scan.disk
    const issues: ReconcileIssue[] = [...scan.issues]
    const repaired: string[] = [...scan.repaired]
    const changes: Change[] = []
    const protectedChanged: string[] = []
    for (const [path, entry] of headMap) {
      if (scope !== undefined && !scope.has(path)) continue
      const actual = disk.get(path)
      if (isProtected(entry)) {
        if (actual === undefined || actual.hash !== entry.blob) {
          let hadExternal = actual !== undefined
          if (hadExternal) await this.#disk.holdDiskPath(path, false)
          const blob = this.db.getObject(entry.blob)
          if (blob === null) throw new EvolutionError('BLOB_MISSING', { path, blob: entry.blob })
          await this.#disk.writeEntry(this.#disk.diskPath(path), entry, blob)
          protectedChanged.push(path)
        }
        continue
      }
      if (actual === undefined) changes.push({ op: 'delete', path })
      else if (actual.hash !== entry.blob) changes.push({ op: 'put', path, blob: actual.hash })
      if (actual !== undefined) {
        const blob = this.io.hash(actual.bytes)
        this.db.putObject(blob, actual.bytes, 'blob', this.io.now())
      }
    }
    for (const [path, actual] of disk) {
      if (scope !== undefined && !scope.has(path)) continue
      if (headMap.has(path)) continue
      const blob = this.io.hash(actual.bytes)
      this.db.putObject(blob, actual.bytes, 'blob', this.io.now())
      changes.push({ op: 'put', path, blob })
    }
    if (changes.length > 0) {
      const createdAt = this.io.now()
      const actor: Actor = { kind: 'external' }
      const manifest = applyChanges(headManifest, changes)
      const seq = head + 1
      const id = `tx_${this.io.hash(utf8(canonicalJson({
        parent: headCommit?.id ?? null, manifest, actor, origin: 'reconcile', intent: 'external', changes, createdAt, nonce: this.io.randomId(),
      })))}`
      const record: CommitRecord = {
        seq, id, parentId: headCommit?.id ?? null, parentSeq: headCommit?.seq ?? null, manifest, changes, actor, origin: 'reconcile', intent: 'external',
        summary: 'Adopt external file changes', createdAt,
      }
      this.db.runTransaction(() => {
        this.db.insertCommit(record, this.db.nextRevision())
        this.db.setHeadSeq(seq)
        this.db.appendEvent('external.adopted', actor, { paths: changes.map((change) => 'path' in change ? change.path : change.to) }, id)
      })
      this.db.setMaterializedSeq(seq)
    } else {
      this.db.setMaterializedSeq(head)
    }
    // A protected path whose external content was already identical to the commit stays untouched.
    if (protectedChanged.length > 0) {
      this.db.appendEvent('external.protected', { kind: 'external' }, { paths: protectedChanged }, headCommit?.id)
      for (const path of protectedChanged) {
        if (!repaired.includes(path)) repaired.push(path)
        issues.push({ path, issue: 'protected-external-change' })
      }
    }
    return { repaired, issues }
  }

  schemaIsCurrent(): boolean { return this.db.getMeta('schema_version') === String(SCHEMA_VERSION) }
}
