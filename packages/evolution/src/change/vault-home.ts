/**
 * G4a s1 build-time façade: Vault-backed read + memory.write apply/propose/decide.
 * Internal only (not exported, not wired into runtime). Old MemoryService remains the consumer.
 */
import { EvolutionError as LegacyError } from '../shared/errors.ts'
import { EvolutionError as E2Error } from '../shared/error.ts'
import { actorKey as e2ActorKey, type Actor as E2Actor, type ChangeSet, type Origin, type ProposalRecord } from '../shared/model.ts'
import type { PolicyConfig } from '../shared/policy-config.ts'
import { authorizeChange } from './authorizer.ts'
import { toLegacyError } from './error-bridge.ts'
import { convertLegacyPlan, legacyEventsToE2, legacyPathKind, memoryEventsFor, skillEventsFor, type LegacyConvertiblePlan } from './legacy-plan-convert.ts'
import { policyConfigFromLegacyConfig, type LegacyConfigReader } from './legacy-config.ts'
import { txPlanBlobs, type LegacyTxPlan } from './legacy-txplan.ts'
import { buildMemoryProposalMeta, buildProposalMeta, memoryProposalMetaOf, proposalMetaOf } from './proposal-meta.ts'
import { applyLegacyState, type LegacyStatePlan, type LegacyStateReceipt } from './vault-state.ts'
import { LegacyVaultRun } from './vault-run.ts'
import { fromE2Actor, proposalPlanView, proposalViewFor } from './vault-proposal-view.ts'
import { VaultRunLedger } from '../vault/run-ledger.ts'
import type { Vault } from '../vault/vault.ts'

export interface LegacyActor { readonly type: string; readonly id?: string }
export interface LegacyPlanEvent { readonly type: string; readonly payload: Record<string, unknown> }
export interface LegacyPolicy { readonly requiresApproval?: boolean; readonly pendingOnly?: boolean; readonly [key: string]: unknown }
export interface LegacyPlan extends LegacyTxPlan {
  readonly actor: LegacyActor
  readonly events: readonly LegacyPlanEvent[]
  readonly preview: { readonly files: ReadonlyArray<Record<string, unknown>>; readonly state?: readonly unknown[] }
  readonly policy: LegacyPolicy
  readonly meta?: Record<string, unknown>
  readonly inputs?: ReadonlyArray<Record<string, unknown>>
}
export interface LegacyEvidence { resource: string; hash: string; paths: string[]; source: string; at: number }
export interface LegacyProposalView {
  proposalId: string
  kind: string
  status: 'pending' | 'applied' | 'stale' | 'rejected' | 'cancelled'
  applicable: boolean
  plan: LegacyPlan | null
  baseRevision: number
  reportArtifactId: string | null
  runId: string | null
  createdBy: LegacyActor
  createdAt: number
  decidedBy: LegacyActor | null
  decidedAt: number | null
  appliedTx: string | null
  reason: string | null
  expiresAt?: number | null
}
export interface LegacyReceipt {
  txId: string
  rev: number
  contentRev: number
  baseRevision: number
  class: 'A'
  kind: string
  files: Array<{ path: string; op: 'write' | 'delete'; pathKind: string; beforeHash: string | null; afterHash: string | null; mode: number }>
  events: readonly LegacyPlanEvent[]
  warnings: []
  materialized: 'done'
}
export interface VaultMemoryHomeOptions { readonly config?: LegacyConfigReader; readonly now?: () => number; readonly paths?: object }

function toE2Actor(actor: LegacyActor): E2Actor {
  if (actor.type === 'user') return { kind: 'human', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.type === 'system' || actor.type === 'migration') return { kind: 'system', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.type === 'external') return { kind: 'external', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.type === 'agent') return { kind: 'model', ...(actor.id === undefined ? {} : { id: actor.id }) }
  return { kind: 'model', ...(actor.id === undefined ? {} : { id: actor.id, sessionId: actor.id }) }
}

function legacyActorKey(actor: LegacyActor): string { return actor.type + ':' + (actor.id ?? '') }

/** Split transport runId from persisted provenance; malformed values are dropped. */
function editRoundTxMeta(raw: unknown): { runId?: string; stored?: Record<string, unknown> } {
  const r = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : null
  if (r === null || typeof r.source !== 'string' || (r.kind !== 'turn' && r.kind !== 'run')) return {}
  const { runId, ...stored } = r
  return { ...(typeof runId === 'string' && runId !== '' ? { runId } : {}), stored }
}

/** Each commit has one `legacy.tx.meta` payload; later writers merge into it (the vault upsert overwrites by commit). */
function mergeLegacyTxMeta(events: Array<{ kind: string; payload: Record<string, unknown> }>, payload: Record<string, unknown>): void {
  if (Object.keys(payload).length === 0) return
  const index = events.findIndex((event) => event.kind === 'legacy.tx.meta')
  if (index < 0) {
    events.push({ kind: 'legacy.tx.meta', payload })
    return
  }
  const first = events[index]!
  events[index] = { kind: 'legacy.tx.meta', payload: { ...first.payload, ...payload } }
  for (let i = events.length - 1; i > index; i -= 1) {
    if (events[i]?.kind === 'legacy.tx.meta') events.splice(i, 1)
  }
}

function legacyEvidenceResource(path: string): string | null {
  const parts = path.split('/')
  if (parts[0] === 'skills' && parts.length >= 3 && parts[1] !== undefined) {
    return parts.length === 3 && parts[2] === 'SKILL.md' ? `skill:${parts[1]}` : `support:${parts[1]}:${parts.slice(2).join('/')}`
  }
  if (parts[0] === 'memory' && parts[1] !== undefined) return `memory:${parts[1]}`
  return null
}

function toE2Origin(origin: unknown, actor: LegacyActor): Origin {
  if (actor.type === 'system') return 'system'
  if (actor.type === 'migration') return 'migration'
  if (origin === 'user') return 'ui'
  if (origin === 'command') return 'cli'
  if (origin === 'background_review' || origin === 'subagent') return 'job'
  return 'tool'
}

import { VaultHomeReader } from './vault-home-reader.ts'

export class VaultMemoryHome {
  readonly #vault: Vault
  readonly #config: LegacyConfigReader | undefined
  readonly #listeners = new Set<(event: { rev: number; txId: string; class: 'A' | 'B'; kind: string }) => void>()
  readonly run: LegacyVaultRun
  readonly paths: Record<string, unknown>
  readonly instanceId: string
  #closed = false
  readonly #legacyHandlers = new Map<string, (plan: LegacyPlan, ctx: unknown, phase: string) => void>()
  readonly #now: () => number
  readonly #byActor = new Map<string, Map<string, LegacyEvidence>>()
  readonly evidence: {
    record(actor: LegacyActor, resource: string, hash: string, paths: string[], source: string, at?: number): void
    get(actor: LegacyActor, resource: string): LegacyEvidence | null
    list(actor: LegacyActor): LegacyEvidence[]
    clear(actor: LegacyActor): void
  }

  constructor(vault: Vault, options: VaultMemoryHomeOptions = {}) {
    this.#vault = vault
    this.#config = options.config
    this.#now = options.now ?? (() => vault.io.now())
    this.run = new LegacyVaultRun(vault)
    this.instanceId = vault.io.randomId()
    const root = vault.root
    this.paths = (options.paths as Record<string, unknown> | undefined) ?? {
      dshHome: root, homeDir: root, dbFile: `${root}/state.db`, lockAnchor: `${root}/home`,
      skillsRoot: vault.skillsRoot ?? `${root}/skills`, memoryRoot: vault.memoryRoot ?? `${root}/memory`,
      stageRoot: `${root}/stage`, legacyRoot: `${root}/legacy`, backupRoot: `${root}/backups`, migrationRoot: `${root}/migration`,
    }
    this.evidence = {
      record: (actor, resource, hash, paths, source, at = Date.now()) => {
        if (!/^[0-9a-f]{64}$/.test(hash)) throw new LegacyError('PLAN_INVALID', { reason: 'evidence-hash', resource })
        if (!Array.isArray(paths) || paths.length === 0) throw new LegacyError('PLAN_INVALID', { reason: 'evidence-paths', resource })
        const key = legacyActorKey(actor)
        let map = this.#byActor.get(key)
        if (map === undefined) { map = new Map(); this.#byActor.set(key, map) }
        map.set(resource, { resource, hash, paths: [...paths], source, at })
        this.#vault.recordRead(e2ActorKey(toE2Actor(actor)), resource, hash, source, this.#vault.headSeq())
      },
      get: (actor, resource) => this.#byActor.get(legacyActorKey(actor))?.get(resource) ?? null,
      list: (actor) => [...(this.#byActor.get(legacyActorKey(actor))?.values() ?? [])],
      clear: (actor) => { this.#byActor.delete(legacyActorKey(actor)) },
    }
  }

  #requireOpen(): void { if (this.#closed) throw new LegacyError('HOME_CLOSED', {}) }
  revision(): number { this.#requireOpen(); return this.#vault.db.revision() }
  contentRevision(): number { this.#requireOpen(); return this.#vault.headSeq() }
  createRunLedger(): VaultRunLedger { this.#requireOpen(); return new VaultRunLedger(this.#vault) }
  async close(): Promise<void> { if (this.#closed) return; this.#closed = true; this.#vault.close() }

  subscribe(listener: (event: { rev: number; txId: string; class: 'A' | 'B'; kind: string }) => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #notify(rev: number, txId: string, cls: 'A' | 'B', kind: string): void {
    for (const listener of [...this.#listeners]) {
      try { listener({ rev, txId, class: cls, kind }) } catch { /* listeners are isolated like the legacy kernel */ }
    }
  }

  async syncExternal(options: Record<string, unknown> = {}): Promise<{ imported: string[]; deleted: string[]; repaired: string[]; issues: Array<{ path: string; issue: string }>; skipped: string[]; busy?: boolean; rev: number }> {
    this.#requireOpen()
    if (options.mode !== undefined && options.mode !== 'fast' && options.mode !== 'hash') throw new LegacyError('PLAN_INVALID', { reason: 'sync-mode-invalid' })
    try {
      const requested = Array.isArray(options.paths) ? options.paths.filter((path): path is string => typeof path === 'string') : null
      const maxItems = typeof options.maxItems === 'number' ? Math.max(0, Math.trunc(options.maxItems)) : null
      const selected = requested === null ? null : maxItems === null ? requested : requested.slice(0, maxItems)
      const skipped = requested === null || maxItems === null ? [] : requested.slice(maxItems)
      const waitMs = typeof options.waitMs === 'number' ? options.waitMs : undefined
      const skipIfBusy = typeof options.skipIfBusy === 'boolean' ? options.skipIfBusy : undefined
      const mode = options.mode === 'fast' || options.mode === 'hash' ? options.mode : undefined
      const before = this.#vault.headSeq()
      const report = await this.#vault.reconcile({
        ...(selected === null ? {} : { paths: selected }),
        ...(waitMs === undefined ? {} : { waitMs }),
        ...(skipIfBusy === undefined ? {} : { skipIfBusy }),
        ...(mode === undefined ? {} : { mode }),
      })
      const after = this.#vault.headSeq()
      const imported: string[] = []
      const deleted: string[] = []
      if (after > before) {
        const commits = this.#vault.db.listCommits(Math.max(1, after - before)).filter((commit) => commit.seq > before).reverse()
        for (const commit of commits) {
          this.#notify(this.#vault.db.getCommitGlobalRev(commit.seq), commit.id, 'A', commit.intent)
          for (const change of commit.changes) {
            if (change.op === 'put') imported.push(change.path)
            else if (change.op === 'delete') deleted.push(change.path)
            else if (change.op === 'move') { deleted.push(change.from); imported.push(change.to) }
          }
        }
      }
      return { imported, deleted, repaired: report.repaired, issues: report.issues, skipped, rev: this.#vault.db.revision() }
    } catch (error) {
      if ((error as { code?: unknown })?.code === 'HOME_BUSY') return { imported: [], deleted: [], repaired: [], issues: [], skipped: [], busy: true, rev: this.#vault.db.revision() }
      const legacy = toLegacyError(error)
      if (legacy.code === 'HOME_BUSY') return { imported: [], deleted: [], repaired: [], issues: [], skipped: [], busy: true, rev: this.#vault.db.revision() }
      throw legacy
    }
  }

  async state(plan: LegacyStatePlan): Promise<LegacyStateReceipt> {
    this.#requireOpen()
    const receipt = await applyLegacyState(this.#vault, plan)
    if (!receipt.deduped) this.#notify(receipt.rev, receipt.txId, 'B', receipt.kind)
    return receipt
  }

  registerPlanHandler(handler: unknown): void {
    if (typeof handler === 'object' && handler !== null) {
      const shape = handler as { kind?: unknown; validate?: unknown }
      if (typeof shape.kind === 'string' && typeof shape.validate === 'function') {
        this.#legacyHandlers.set(shape.kind, shape.validate as (plan: LegacyPlan, ctx: unknown, phase: string) => void)
      }
    }
  }
  #legacyValidate(plan: LegacyPlan, phase: 'plan' | 'apply' = 'plan'): boolean {
    const validate = this.#legacyHandlers.get(plan.kind)
    if (validate === undefined) return false
    this.#vault.read((snapshot) => validate(plan, { reader: new VaultHomeReader(this.#vault, snapshot), now: this.#now(), evidence: this.evidence, phase }, phase))
    return true
  }
  #checkProposalCas(plan: LegacyPlan, record?: ProposalRecord): void {
    this.#vault.read((snapshot) => {
      const reader = new VaultHomeReader(this.#vault, snapshot)
      for (const op of plan.ops) {
        if (op.expectedBefore === undefined) continue
        const current = reader.getPath(op.path)?.contentHash ?? null
        if (current !== op.expectedBefore) throw new LegacyError('STALE', { path: op.path, expected: op.expectedBefore, actual: current })
      }
      if (record !== undefined && record.changes.some((change) => change.op === 'setAttrs')) {
        const current = this.#vault.headSeq()
        if (current !== record.base) throw new LegacyError('STALE', { path: 'attrs', expected: record.base, actual: current })
      }
    })
  }

  validatePlan(plan: LegacyPlan, phase: 'plan' | 'apply' = 'plan'): { ok: boolean; issues: Array<{ code: string; params?: Record<string, unknown>; message?: string }> } {
    try {
      this.#checkLegacyShape(plan)
      const handled = this.#legacyValidate(plan, phase)
      const changeSet = this.#convert(plan)
      const transientBlobs = new Map<string, Uint8Array>()
      for (const item of txPlanBlobs(plan)) {
        const actual = this.#vault.io.hash(item.bytes)
        if (actual !== item.blob) throw new LegacyError('CONTENT_HASH_MISMATCH', { expected: item.blob, actual })
        transientBlobs.set(item.blob, item.bytes)
      }
      const actor = toE2Actor(plan.actor)
      const origin = toE2Origin(plan.meta?.origin, plan.actor)
      this.#authorizeLegacy(plan, changeSet, actor, origin, this.#policy(), handled, transientBlobs)
      return { ok: true, issues: [] }
    } catch (error) {
      const legacy = error instanceof LegacyError ? error : error instanceof E2Error ? toLegacyError(error) : null
      if (legacy === null) return { ok: false, issues: [{ code: 'PLAN_INVALID', params: { reason: 'validation-failed' } }] }
      const params = (legacy as unknown as { params?: Record<string, unknown> }).params
      return { ok: false, issues: [{ code: legacy.code, ...(params === undefined ? {} : { params }) }] }
    }
  }

  read<T>(fn: (reader: VaultHomeReader) => T): T {
    this.#requireOpen()
    try { return this.#vault.read((snapshot) => fn(new VaultHomeReader(this.#vault, snapshot))) }
    catch (error) { throw toLegacyError(error) }
  }

  #guard(plan: LegacyPlan): void {
    if (plan.policy.requiresApproval === true || plan.policy.pendingOnly === true) {
      throw new LegacyError('APPROVAL_REQUIRED', { kind: plan.kind, requiresApproval: plan.policy.requiresApproval === true })
    }
  }

  #checkLegacyShape(plan: LegacyPlan): void {
    const writeKinds = new Set(['skill.create', 'skill.update', 'skill.patch', 'skill.writeFile', 'skill.removeFile', 'skill.pin', 'skill.unpin', 'skill.archive', 'skill.restoreFromArchive', 'skill.restructure', 'skill.extract', 'skill.consolidate', 'memory.write'])
    if (!writeKinds.has(plan.kind)) {
      if (this.#legacyHandlers.has(plan.kind)) return
      throw new LegacyError('PLAN_INVALID', { reason: 'kind-not-writable', kind: plan.kind })
    }
    if (!Array.isArray(plan.ops) || plan.ops.length === 0) throw new LegacyError('PLAN_INVALID', { reason: 'ops-empty', kind: plan.kind })
    if ((plan.kind === 'skill.pin' || plan.kind === 'skill.unpin') && plan.ops.some((op) => !/^markers\/[^/]+\/\.pinned$/.test(op.path))) {
      throw new LegacyError('PLAN_INVALID', { reason: 'pin-marker-path', kind: plan.kind })
    }
    const origin = plan.meta?.origin ?? (plan.actor.type === 'user' ? 'user' : plan.actor.type === 'system' ? 'system' : undefined)
    const allowed = plan.actor.type === 'session' || plan.actor.type === 'agent' ? ['foreground', 'subagent', 'background_review']
      : plan.actor.type === 'user' ? ['foreground', 'command', 'user']
        : plan.actor.type === 'system' ? ['system'] : []
    if (typeof origin !== 'string' || !allowed.includes(origin)) {
      throw new LegacyError('PLAN_INVALID', { reason: typeof origin === 'string' ? 'origin-actor-mismatch' : 'origin-invalid', ...(typeof origin === 'string' ? { origin, actorType: plan.actor.type } : {}) })
    }
    if (plan.kind === 'skill.extract') {
      if (plan.policy.pendingOnly !== true) throw new LegacyError('PLAN_INVALID', { reason: 'extract-pending-only-required' })
      if (!Array.isArray(plan.policy.reasons) || !plan.policy.reasons.includes('extract-two-step')) throw new LegacyError('PLAN_INVALID', { reason: 'extract-policy-reasons' })
      const extract = (plan.meta as { extract?: { source?: unknown; target?: { name?: unknown } } } | undefined)?.extract
      if (typeof extract?.source !== 'string' || typeof extract.target?.name !== 'string') throw new LegacyError('PLAN_INVALID', { reason: 'extract-meta-missing' })
    } else if (plan.policy.pendingOnly === true) {
      throw new LegacyError('PLAN_INVALID', { reason: 'pending-only-not-allowed', kind: plan.kind })
    }
    if (['skill.pin', 'skill.unpin', 'skill.restoreFromArchive'].includes(plan.kind) && plan.policy.requiresApproval === true) {
      throw new LegacyError('PLAN_INVALID', { reason: 'approval-not-allowed', kind: plan.kind })
    }
  }

  #legacyProtection(plan: LegacyPlan): NonNullable<Parameters<typeof authorizeChange>[2]['protection']> {
    const raw = plan.meta?.origin ?? (plan.actor.type === 'user' ? 'user' : plan.actor.type === 'system' ? 'system' : undefined)
    const foreground = raw === 'foreground' || raw === 'command' || raw === 'user'
    const backgroundReview = raw === 'background_review'
    const archive = (plan.meta as { archive?: { allowBundled?: unknown } } | undefined)?.archive
    const consolidate = (plan.meta as { consolidate?: { allowBundled?: unknown } } | undefined)?.consolidate
    const allowBundled = (plan.kind === 'skill.archive' && archive?.allowBundled === true)
      || (plan.kind === 'skill.consolidate' && consolidate?.allowBundled === true)
    const extract = plan.kind === 'skill.extract' ? (plan.meta as { extract?: { source?: unknown; target?: { name?: unknown } } } | undefined)?.extract : undefined
    return {
      foreground, backgroundReview, actorType: plan.actor.type,
      ...(allowBundled ? { allowBundled: true } : {}),
      ...(typeof extract?.target?.name === 'string' ? { extractTargetSkill: extract.target.name } : {}),
    }
  }

  #authorizeLegacy(plan: LegacyPlan, changeSet: ChangeSet, actor: E2Actor, origin: Origin, policy: PolicyConfig, skipSkillDocumentValidation = false, transientBlobs?: ReadonlyMap<string, Uint8Array>): void {
    const authorize = (options: Parameters<typeof authorizeChange>[2]): void => {
      try { authorizeChange(this.#vault, changeSet, transientBlobs === undefined ? options : { ...options, transientBlobs }, policy) }
      catch (error) {
        if (error instanceof E2Error && error.code === 'READ_REQUIRED') {
          const blob = (error as unknown as { params?: { blob?: unknown } }).params?.blob
          const path = typeof blob === 'string' ? this.#vault.snapshot(changeSet.base).manifest.entries.find((entry) => entry.blob === blob)?.path : undefined
          const resource = path === undefined ? null : legacyEvidenceResource(path)
          if (resource !== null) throw new LegacyError('READ_REQUIRED', { resource, action: plan.kind })
        }
        throw error
      }
    }
    if (plan.kind !== 'skill.extract') {
      const operations = (plan.meta as { operations?: unknown } | undefined)?.operations
      const addOnlyMemory = plan.kind === 'memory.write' && Array.isArray(operations)
        && operations.length > 0
        && operations.every((op) => typeof op === 'object' && op !== null && (op as { action?: unknown }).action === 'add')
      authorize({ actor, origin, allowArchivedReuse: true, protection: this.#legacyProtection(plan), ...(skipSkillDocumentValidation ? { skipSkillDocumentValidation: true, skipEvidence: true } : {}), ...(addOnlyMemory ? { skipEvidence: true } : {}) })
      return
    }
    if (plan.policy.pendingOnly !== true) throw new LegacyError('PLAN_INVALID', { reason: 'extract-pending-only-required' })
    if (!Array.isArray(plan.policy.reasons) || !plan.policy.reasons.includes('extract-two-step')) throw new LegacyError('PLAN_INVALID', { reason: 'extract-policy-reasons' })
    if (actor.kind === 'model') {
      const draft = (plan.meta as { extract?: { source?: unknown; target?: { name?: unknown } } } | undefined)?.extract
      const source = typeof draft?.source === 'string' ? draft.source : null
      const target = typeof draft?.target?.name === 'string' ? draft.target.name : null
      const targetEntry = target === null ? undefined : this.#vault.snapshot(changeSet.base).manifest.entries.find((item) => item.path === `skills/${target}/SKILL.md`)
      if (targetEntry !== undefined && targetEntry.attrs?.managed !== true) throw new LegacyError('PROTECTED', { skillId: target, reason: 'not-managed', action: 'extractTarget' })
      if (source !== null) {
        const entry = this.#vault.snapshot(changeSet.base).manifest.entries.find((item) => item.path === `skills/${source}/SKILL.md`)
        const evidence = this.evidence.get(plan.actor, `skill:${source}`)
        if (entry === undefined || evidence === null || evidence.hash !== entry.blob) throw new LegacyError('READ_REQUIRED', { resource: `skill:${source}`, action: 'extract' })
      }
    }
    authorize({ actor, origin, skipEvidence: true, allowArchivedReuse: true, protection: this.#legacyProtection(plan), ...(skipSkillDocumentValidation ? { skipSkillDocumentValidation: true } : {}) })
  }

  #convert(plan: LegacyPlan): ChangeSet {
    this.#requireOpen()
    this.#checkLegacyShape(plan)
    const head = this.#vault.headSeq()
    const legacyHead = this.revision()
    if (plan.baseRevision !== legacyHead) throw new LegacyError('STALE', { base: plan.baseRevision, head: legacyHead })
    const entries = this.#vault.snapshot(head).manifest.entries
    if (plan.kind === 'skill.create') {
      const createOp = plan.ops.find((op) => op.op === 'write' && /^skills\/[^/]+\/SKILL\.md$/.test(op.path))
      if (createOp !== undefined) {
        const id = createOp.path.split('/')[1]!
        const existing = entries.find((entry) => entry.kind === 'skill-doc' && entry.path.toLowerCase() === createOp.path.toLowerCase())
        if (existing !== undefined) throw new LegacyError('SKILL_ALREADY_EXISTS', { skillId: id, conflict: existing.path.split('/')[1]! })
      }
    }
    const converted = convertLegacyPlan(plan as LegacyConvertiblePlan, entries)
    if ('error' in converted) {
      throw new LegacyError('PLAN_INVALID', { reason: converted.error, ...(converted.path === undefined ? {} : { path: converted.path }) })
    }
    if (converted.stale.length > 0) {
      const first = converted.stale[0]!
      throw new LegacyError('STALE', { path: first.path, expected: first.expected, actual: first.actual })
    }
    return { base: head, intent: plan.kind, changes: [...converted.changes], summary: plan.summary ?? plan.title, reason: plan.rationale }
  }

  #receipt(plan: LegacyPlan, commit: { id: string; seq: number; parentSeq?: number | null }): LegacyReceipt {
    // The receipt's baseRevision is the global CAS token, but the prior manifest is addressed by the content parent sequence.
    const contentParent = commit.parentSeq ?? Math.max(0, commit.seq - 1)
    const events = plan.events.length > 0
      ? plan.events.map((event) => ({ type: event.type, payload: event.payload }))
      : memoryEventsFor(this.#vault, contentParent, plan.ops.map((op) => ({ op: op.op === 'write' ? 'put' : 'delete', path: op.path, ...(op.op === 'write' ? { blob: op.content?.hash } : {}) })))
        .map((event) => ({ type: 'memory.changed', payload: event.payload }))
    return {
      txId: commit.id,
      rev: this.#vault.db.getCommitGlobalRev(commit.seq),
      contentRev: commit.seq,
      baseRevision: plan.baseRevision,
      class: 'A',
      kind: plan.kind,
      files: plan.ops.map((op) => ({
        path: op.path,
        op: op.op,
        pathKind: op.pathKind ?? legacyPathKind(op.path),
        beforeHash: (op as { expectedBefore?: string | null }).expectedBefore ?? null,
        afterHash: op.op === 'write' ? op.content?.hash ?? null : null,
        mode: op.mode ?? op.content?.mode ?? 0o644,
      })),
      events,
      warnings: [],
      materialized: 'done',
    }
  }

  async apply(plan: LegacyPlan, opts: { runId?: string } = {}): Promise<LegacyReceipt> {
    try {
      this.#guard(plan)
      if (this.#legacyHandlers.has(plan.kind)) this.#legacyValidate(plan)
      const changeSet = this.#convert(plan)
      for (const item of txPlanBlobs(plan)) {
        const actual = this.#vault.putBlob(item.bytes, 'blob')
        if (actual !== item.blob) throw new LegacyError('CONTENT_HASH_MISMATCH', { expected: item.blob, actual })
      }
      const actor = toE2Actor(plan.actor)
      const origin = toE2Origin(plan.meta?.origin, plan.actor)
      const policy = this.#policy()
      this.#authorizeLegacy(plan, changeSet, actor, origin, policy, this.#legacyHandlers.has(plan.kind))
      const events = plan.events.length > 0
        ? legacyEventsToE2(plan.events)
        : plan.kind === 'memory.write'
          ? memoryEventsFor(this.#vault, changeSet.base, changeSet.changes)
          : skillEventsFor(this.#vault, changeSet.base, changeSet.changes)
      {
        const round = editRoundTxMeta(plan.meta?.editRound)
        const runId = opts.runId ?? round.runId
        mergeLegacyTxMeta(events, {
          ...(plan.kind === 'undo' && typeof plan.meta?.undoOf === 'string' ? { undoOf: plan.meta.undoOf } : {}),
          ...(runId === undefined ? {} : { runId }),
          ...(round.stored === undefined ? {} : { editRound: round.stored }),
        })
      }
      const result = await this.#vault.commit(changeSet, { actor, origin, events })
      this.#notify(this.#vault.db.getCommitGlobalRev(result.commit.seq), result.commit.id, 'A', plan.kind)
      return this.#receipt(plan, result.commit)
    } catch (error) { throw toLegacyError(error) }
  }

  async propose(plan: LegacyPlan): Promise<LegacyProposalView> {
    try {
      if (this.#legacyHandlers.has(plan.kind)) this.#legacyValidate(plan)
      const changeSet = this.#convert(plan)
      for (const item of txPlanBlobs(plan)) {
        const actual = this.#vault.putBlob(item.bytes, 'blob')
        if (actual !== item.blob) throw new LegacyError('CONTENT_HASH_MISMATCH', { expected: item.blob, actual })
      }
      const actor = toE2Actor(plan.actor)
      const origin = toE2Origin(plan.meta?.origin, plan.actor)
      const policyConfig = this.#policy()
      this.#authorizeLegacy(plan, changeSet, actor, origin, policyConfig, this.#legacyHandlers.has(plan.kind))
      const proposalMeta = plan.kind === 'memory.write'
        ? buildMemoryProposalMeta({ title: plan.title, rationale: plan.rationale, policy: plan.policy, events: plan.events, ...(plan.inputs === undefined ? {} : { inputs: plan.inputs }), ...(plan.meta === undefined ? {} : { meta: plan.meta }), ...(plan.summary === undefined ? {} : { summary: plan.summary }) })
        : buildProposalMeta({
          intent: plan.kind, title: plan.title, rationale: plan.rationale,
          policy: { requiresApproval: plan.policy.requiresApproval === true, ...(plan.policy.pendingOnly === true ? { pendingOnly: true } : {}), reasons: Array.isArray(plan.policy.reasons) ? plan.policy.reasons : [] },
          events: plan.events,
          ...(plan.inputs === undefined ? {} : { inputs: plan.inputs }),
          ...(plan.meta === undefined ? {} : { meta: plan.meta }), ...(plan.summary === undefined ? {} : { summary: plan.summary }),
        })
      const proposal = await this.#vault.stageProposal(changeSet, {
        actor, origin,
        policy: { proposalMeta },
        ttlMs: policyConfig.proposalTtlMs > 0 ? policyConfig.proposalTtlMs : null,
      })
      return proposalViewFor(this.#vault, proposal)
    } catch (error) { throw toLegacyError(error, { entity: 'proposal' }) }
  }

  async decide(proposalId: string, action: 'approve' | 'reject' | 'cancel', actor: LegacyActor, opts: { now?: number; operatorSessionVerified?: boolean } = {}): Promise<LegacyProposalView> {
    try {
      const record = this.#vault.getProposal(proposalId)
      if (record === null) throw new E2Error('NOT_FOUND', { proposalId })
      const e2Actor = toE2Actor(actor)
      const meta = proposalMetaOf(record)
      const autoExtract = action === 'approve' && record.intent === 'skill.extract' && meta !== null && meta.policy.requiresApproval === false
        && meta.policy.pendingOnly === true && meta.policy.reasons.includes('extract-two-step')
        && e2ActorKey(e2Actor) === e2ActorKey(toE2Actor(fromE2Actor(record.actor)))
      const verifiedOperatorSession = opts.operatorSessionVerified === true && actor.type === 'session' && record.intent === 'merge'
      if (actor.type !== 'user' && actor.type !== 'system' && !verifiedOperatorSession && !autoExtract) throw new LegacyError('PROTECTED', { reason: 'human-approval-only' })
      const appliedState = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'cancelled'
      if (record.state === appliedState) return proposalViewFor(this.#vault, record)
      if (record.state !== 'pending') {
        if (action === 'approve') {
          if (record.state === 'superseded') throw new LegacyError('PROPOSAL_STALE', { proposalId, code: record.decidedReason ?? 'STALE' })
          if (record.state === 'expired' || (record.state === 'rejected' && record.decidedReason === 'ttl_expired')) throw new LegacyError('PROPOSAL_EXPIRED', { proposalId })
        }
        throw new LegacyError('PROPOSAL_NOT_PENDING', { proposalId, status: proposalViewFor(this.#vault, record).status })
      }
      if (action === 'approve') {
        let validationError: unknown
        try {
          const approved = await this.#vault.approveProposalAtomic(proposalId, {
            decidedBy: e2Actor,
            events: this.#proposalEvents(record),
            allowRebase: true,
            validate: (checked) => {
              const changeSet = {
                base: checked.base, intent: checked.intent, changes: checked.changes, summary: checked.summary,
                ...(checked.reason === undefined ? {} : { reason: checked.reason }),
              }
              const plan = proposalPlanView(this.#vault, record)
              if (plan !== null) {
                try {
                  this.#checkLegacyShape(plan)
                  if (this.#legacyHandlers.has(record.intent)) this.#legacyValidate(plan, 'apply')
                  this.#checkProposalCas(plan, record)
                } catch (error) { validationError = error; throw error }
              }
              authorizeChange(this.#vault, changeSet, { actor: checked.actor, origin: checked.origin, skipEvidence: true, skipJobDeny: true, isJobOutput: true, allowArchivedReuse: true, ...(plan === null ? {} : { protection: this.#legacyProtection(plan) }) }, this.#policy())
            },
          })
          this.#notify(this.#vault.db.getCommitGlobalRev(approved.commit.seq), approved.commit.id, 'A', record.intent)
        } catch (error) {
          const updated = this.#vault.getProposal(proposalId)
          if (updated?.state === 'superseded') {
            const failed = validationError as { code?: unknown; params?: Record<string, unknown> } | undefined
            if (typeof failed?.code === 'string') {
              const params = failed.params ?? {}
              if (record.intent === 'skill.extract' && failed.code === 'STALE') throw new LegacyError('PROPOSAL_STALE', { proposalId, reason: 'support-changed' })
              throw new LegacyError('PROPOSAL_STALE', { proposalId, code: failed.code, ...params })
            }
            throw new LegacyError('PROPOSAL_STALE', { proposalId, ...(record.intent === 'skill.extract' ? { reason: 'support-changed' } : { code: updated.decidedReason ?? 'STALE' }) })
          }
          if (updated?.state === 'expired') throw new LegacyError('PROPOSAL_EXPIRED', { proposalId })
          throw error
        }
      } else {
        await this.#vault.setProposalOutcome(proposalId, appliedState, e2Actor)
      }
      const updated = this.#vault.getProposal(proposalId)
      if (updated === null) throw new E2Error('NOT_FOUND', { proposalId })
      return proposalViewFor(this.#vault, updated)
    } catch (error) { throw toLegacyError(error, { entity: 'proposal' }) }
  }

  #policy(): PolicyConfig { return policyConfigFromLegacyConfig(this.#config) }

  #proposalEvents(record: ProposalRecord): Array<{ kind: string; payload: Record<string, unknown> }> {
    const meta = proposalMetaOf(record) ?? (record.intent === 'memory.write' ? memoryProposalMetaOf(record) : null)
    const events = meta?.events !== undefined && meta.events.length > 0
      ? legacyEventsToE2(meta.events)
      : record.intent === 'memory.write' ? memoryEventsFor(this.#vault, record.base, record.changes) : skillEventsFor(this.#vault, record.base, record.changes)
    const merge = (meta?.meta as { merge?: { runId?: unknown } } | undefined)?.merge
    const planMeta = meta?.meta as Record<string, unknown> | undefined
    const round = editRoundTxMeta(planMeta?.editRound)
    const mergeRunId = typeof merge?.runId === 'string' && merge.runId !== '' ? merge.runId : undefined
    const runId = mergeRunId ?? round.runId
    const appliedVia = record.intent === 'skill.extract' ? 'extract' : typeof planMeta?.restagedFrom === 'string' && planMeta.restagedFrom !== '' ? 'restage' : 'approval'
    const stored = round.stored === undefined ? undefined : { ...round.stored, appliedVia }
    mergeLegacyTxMeta(events, {
      ...(runId === undefined ? {} : { runId }),
      ...(stored === undefined ? {} : { editRound: stored }),
    })
    return events
  }


}
