import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isInternalName, parseLogicalPath, type HomePaths as HomePathsType } from './paths.ts'
import { openHomeDb, quickCheck, type HomeDb } from './db.ts'
import { EvolutionError, isEvolutionError, type Warning, warning } from './errors.ts'
import { newInstanceId, newProposalId, newTxId } from './ids.ts'
import { LIMITS } from './limits.ts'
import { HomeLock, LockContentionError, LockReleaseError, isInsideHomeLock, type LockPort } from './lock.ts'
import { claimHomeSlot, releaseHomeSlot } from './registry.ts'
import {
  atomicWriteFile,
  diskPathFor,
  materializeDirtyRow,
  readDiskState,
  type DirtyRow,
  type MaterializeOutcome,
} from './materialize.ts'
import {
  HomeReader,
  mapPathRow,
  type ContentRecord,
  type PathRecord,
} from './read.ts'
import {
  isBuiltinEditKind,
  isReservedPlanKind,
  serializePlan,
  validatePlanShape,
  type Actor,
  type EventDraft,
  type FileChange,
  type ProposalView,
  type RunStatus,
  type TxPlan,
  type TxReceipt,
} from './plan.ts'
import { prepareContent, isValidHash } from './content.ts'
import { RunService } from './runs.ts'
import { runSync, type SyncOptions, type SyncReport } from './sync.ts'
import {
  buildRestorePlan as buildRestorePlanPure,
  buildUndoPlan as buildUndoPlanPure,
  historyFor,
  validateBuiltinRestorePlan,
  validateBuiltinUndoPlan,
  versionsFor,
} from './undo.ts'

export type PlanPhase = 'plan' | 'apply'
export interface ValidationContext {
  reader: HomeReader
  now: number
  evidence: ReadEvidenceView
  phase: PlanPhase
}
export type PlanValidator = (plan: TxPlan, ctx: ValidationContext, phase: PlanPhase) => void
export interface PlanHandler {
  kind: string
  validate: PlanValidator
}

export interface ReadEvidence {
  resource: string
  hash: string
  paths: string[]
  source: string
  at: number
}
export interface ReadEvidenceView {
  get(actor: Actor, resource: string): ReadEvidence | null
  list(actor: Actor): ReadEvidence[]
}
export interface ReadLedger extends ReadEvidenceView {
  record(actor: Actor, resource: string, hash: string, paths: string[], source: string, at?: number): void
  clear(actor: Actor): void
}

/** In-memory read evidence (never persisted; 10 §6.4). */
export class InMemoryReadLedger implements ReadLedger {
  #byActor = new Map<string, Map<string, ReadEvidence>>()

  #key(actor: Actor): string {
    return `${actor.type}:${actor.id ?? ''}`
  }

  record(actor: Actor, resource: string, hash: string, paths: string[], source: string, at: number = Date.now()): void {
    if (!isValidHash(hash)) throw new EvolutionError('PLAN_INVALID', { reason: 'evidence-hash', resource })
    if (!Array.isArray(paths) || paths.length === 0) throw new EvolutionError('PLAN_INVALID', { reason: 'evidence-paths', resource })
    const key = this.#key(actor)
    let map = this.#byActor.get(key)
    if (!map) {
      map = new Map()
      this.#byActor.set(key, map)
    }
    map.set(resource, { resource, hash, paths: [...paths], source, at })
  }

  get(actor: Actor, resource: string): ReadEvidence | null {
    return this.#byActor.get(this.#key(actor))?.get(resource) ?? null
  }

  list(actor: Actor): ReadEvidence[] {
    return [...(this.#byActor.get(this.#key(actor))?.values() ?? [])]
  }

  clear(actor: Actor): void {
    this.#byActor.delete(this.#key(actor))
  }
}

export interface HomeOptions {
  paths: HomePathsType
  lock: LockPort
  now?: () => number
  instanceId?: string
  defaultLockWaitMs?: number
  fault?: (point: string, info?: Record<string, unknown>) => void
}

export interface HealReport {
  resolved: number
  conflicts: string[]
  failed: string[]
  pendingPaths: string[]
  rev: number
}
export interface RebuildReport {
  written: number
  unchanged: number
  conflicts: string[]
  unknown: string[]
  failed: string[]
  rev: number
}
export interface BackupReport {
  file: string
  bytes: number
  rev: number
  quickCheck: boolean
}
export type { SyncOptions, SyncReport } from './sync.ts'

export interface UndoBuildResult {
  kind: 'noop' | 'plan'
  reason?: string
  plan?: TxPlan
}

const PLAN_KINDS_RESERVED = new Set(['undo', 'restore'])

function currentRevision(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM meta WHERE key='revision'").get() as { value?: string } | undefined
  if (row?.value !== undefined) {
    const n = Number(row.value)
    if (Number.isFinite(n) && n >= 0) return Math.floor(n)
  }
  const max = db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM tx').get() as { rev?: number } | undefined
  return Number(max?.rev ?? 0)
}

function setRevision(db: DatabaseSync, rev: number): void {
  db.prepare("INSERT INTO meta(key,value) VALUES('revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(rev))
}

function readPathInTx(db: DatabaseSync, path: string): PathRecord | null {
  const row = db.prepare('SELECT * FROM path WHERE path = ?').get(path) as Record<string, unknown> | undefined
  return row ? mapPathRow(row) : null
}

function readContentInTx(db: DatabaseSync, hash: string): ContentRecord | null {
  const row = db.prepare('SELECT * FROM content WHERE hash = ?').get(hash) as Record<string, unknown> | undefined
  if (!row) return null
  return {
    hash: String(row.hash),
    kind: String(row.kind),
    text: typeof row.text === 'string' ? row.text : null,
    bytes: row.bytes ? (row.bytes as Uint8Array) : null,
    size: Number(row.size ?? 0),
    createdAt: Number(row.created_at ?? 0),
  }
}

function insertContentInTx(db: DatabaseSync, hash: string, kind: string, text: string | null, bytes: Uint8Array | null, size: number, at: number): void {
  const existing = readContentInTx(db, hash)
  if (existing) {
    if (existing.size !== size) throw new EvolutionError('CONTENT_HASH_MISMATCH', { hash, reason: 'size-mismatch' })
    return
  }
  db.prepare('INSERT INTO content(hash, kind, text, bytes, size, created_at) VALUES(?,?,?,?,?,?)').run(
    hash,
    kind,
    text,
    bytes ? Buffer.from(bytes) : null,
    size,
    at,
  )
}

function insertEventInTx(db: DatabaseSync, txId: string, actor: Actor, at: number, e: EventDraft): void {
  db.prepare('INSERT INTO event(tx_id, type, actor_type, actor_id, at, payload_json) VALUES(?,?,?,?,?,?)').run(
    txId,
    e.type,
    actor.type,
    actor.id ?? null,
    at,
    JSON.stringify(e.payload ?? {}),
  )
}

function dirtyRowInTx(db: DatabaseSync, path: string): DirtyRow | null {
  const r = db.prepare('SELECT * FROM dirty WHERE path = ?').get(path) as Record<string, unknown> | undefined
  if (!r) return null
  return {
    path: String(r.path),
    beforeHash: (r.before_hash as string | null) ?? null,
    afterHash: (r.after_hash as string | null) ?? null,
    op: r.op as 'write' | 'delete',
    mode: typeof r.mode === 'number' ? r.mode : null,
    txId: String(r.tx_id),
    createdAt: Number(r.created_at ?? 0),
  }
}

function listDirtyInTx(db: DatabaseSync, txId?: string): DirtyRow[] {
  const rows = txId
    ? (db.prepare('SELECT * FROM dirty WHERE tx_id = ? ORDER BY path').all(txId) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM dirty ORDER BY path').all() as Array<Record<string, unknown>>)
  return rows.map((r) => ({
    path: String(r.path),
    beforeHash: (r.before_hash as string | null) ?? null,
    afterHash: (r.after_hash as string | null) ?? null,
    op: r.op as 'write' | 'delete',
    mode: typeof r.mode === 'number' ? r.mode : null,
    txId: String(r.tx_id),
    createdAt: Number(r.created_at ?? 0),
  }))
}

/**
 * EvolutionHome kernel facade. Single writer per home; DB authoritative; files are materialized.
 * G1a scope: schema/tx/apply/propose/decide/heal/rebuild/backup/runs + external sync + undo/restore.
 */
export class HomeKernel {
  readonly paths: HomePathsType
  readonly evidence: ReadLedger
  readonly instanceId: string
  readonly run: RunService
  readonly #lock: HomeLock
  readonly #now: () => number
  readonly #fault?: (point: string, info?: Record<string, unknown>) => void
  readonly #handlers = new Map<string, PlanHandler>()
  readonly #listeners = new Set<(e: { rev: number; txId: string; class: 'A' | 'B'; kind: string }) => void>()
  #db: HomeDb | null = null
  #reader: HomeReader | null = null
  #open = false
  #token: string
  #warnings: Warning[] = []

  constructor(opts: HomeOptions) {
    this.paths = opaqueHomePaths(opts.paths)
    this.#lock = new HomeLock(opts.lock, this.paths.lockAnchor, { defaultWaitMs: opts.defaultLockWaitMs ?? 15000 })
    this.#now = opts.now ?? (() => Date.now())
    this.instanceId = opts.instanceId ?? newInstanceId()
    this.#fault = opts.fault
    this.evidence = new InMemoryReadLedger()
    this.#token = newInstanceId()
    this.run = new RunService({
      lock: this.#lock,
      now: () => this.#now(),
      notify: (rev, txId, cls, kind) => this.#notify(rev, txId, cls, kind),
      paths: { stageRoot: this.paths.stageRoot },
      getDb: () => this.#requireDb().db,
      getReader: () => this.#requireReader(),
    })
    this.registerBuiltinHandlers()
  }

  get isOpen(): boolean {
    return this.#open
  }

  get warnings(): Warning[] {
    return [...this.#warnings]
  }

  registerPlanHandler(handler: PlanHandler): void {
    if (!handler || typeof handler.kind !== 'string' || typeof handler.validate !== 'function') {
      throw new EvolutionError('PLAN_INVALID', { reason: 'handler-shape' })
    }
    if (isReservedPlanKind(handler.kind)) {
      throw new EvolutionError('PLAN_INVALID', { reason: 'reserved-kind', kind: handler.kind })
    }
    this.#handlers.set(handler.kind, handler)
  }

  async open(): Promise<void> {
    if (this.#open) return
    claimHomeSlot(this.paths.homeDir, this.#token)
    let opened = false
    try {
      mkdirSync(this.paths.homeDir, { recursive: true })
      await this.#lock.run(async () => {
        const guardError = this.#guardHomeBeforeOpen()
        if (guardError) throw guardError
        let db: HomeDb
        try {
          db = openHomeDb(this.paths.dbFile)
        } catch (e) {
          if (isEvolutionError(e) && e.code === 'HOME_DB_FOREIGN') {
            // A pre-existing foreign file is never reclaimed.
            throw e
          }
          throw e
        }
        this.#db = db
        this.#reader = new HomeReader(db.db)
        this.#open = true
        try {
          this.#checkMigrationState(db)
          db.db.prepare("INSERT INTO meta(key,value) VALUES('instance',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(this.instanceId)
          this.#reconcileRevision()
          await this.#healLocked()
        } catch (e) {
          this.#open = false
          try {
            db.close()
          } catch {
            // ignore
          }
          this.#db = null
          this.#reader = null
          throw e
        }
      })
      opened = true
    } catch (e) {
      if (!opened) releaseHomeSlot(this.paths.homeDir, this.#token)
      if (isEvolutionError(e) || e instanceof LockContentionError || e instanceof LockReleaseError) throw e
      throw new EvolutionError('HOME_LOCK_FAILED', { cause: e instanceof Error ? e.message : String(e) })
    }
  }

  async close(): Promise<void> {
    if (!this.#open) return
    await this.#lock.idle()
    try {
      this.#db?.close()
    } finally {
      this.#db = null
      this.#reader = null
      this.#open = false
      releaseHomeSlot(this.paths.homeDir, this.#token)
    }
  }

  #guardHomeBeforeOpen(): EvolutionError | null {
    const dbExists = existsSync(this.paths.dbFile)
    const stagingDb = join(this.paths.migrationRoot, 'home.db')
    const activate = join(this.paths.migrationRoot, 'ACTIVATE')
    if (!dbExists) {
      if (existsSync(stagingDb) && existsSync(activate)) {
        return new EvolutionError('MIGRATION_REQUIRED', { reason: 'staging-activate-present', staging: stagingDb })
      }
      if (existsSync(stagingDb) || existsSync(activate)) {
        return new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'staging-incomplete' })
      }
      if (this.#hasLegacyData()) {
        return new EvolutionError('HOME_NOT_MIGRATED', { homeDir: this.paths.homeDir, hint: 'run migrate home' })
      }
    }
    return null
  }

  #hasLegacyData(): boolean {
    const nonEmpty = (dir: string): boolean => {
      try {
        const entries = readdirSync(dir).filter((n) => n !== 'home.lock' && n !== 'home.db' && !n.startsWith('home.db-'))
        return entries.length > 0
      } catch {
        return false
      }
    }
    // Old roots (skills/memory) and sidecars under the evolution home count as legacy data.
    if (nonEmpty(this.paths.skillsRoot)) {
      // A default fresh root inside home with only empty dirs is allowed only when empty (handled above).
      const entries = readdirSync(this.paths.skillsRoot)
      if (entries.length > 0) return true
    }
    if (nonEmpty(this.paths.memoryRoot)) {
      const entries = readdirSync(this.paths.memoryRoot)
      if (entries.some((n) => !isInternalName(n))) return true
    }
    if (nonEmpty(this.paths.legacyRoot)) return true
    for (const name of ['merge-state.json', 'runs.json', 'activity.json', 'events.json', 'review-state.json', 'curator-state.json']) {
      if (existsSync(join(this.paths.homeDir, name))) return true
    }
    for (const dir of ['state', 'runs', 'merge', 'approval', 'reports', 'feedback', 'curator', 'skills', 'memories']) {
      if (nonEmpty(join(this.paths.homeDir, dir))) return true
    }
    return false
  }

  #checkMigrationState(db: HomeDb): void {
    const row = db.db.prepare("SELECT value FROM meta WHERE key='migration.state'").get() as { value?: string } | undefined
    const state = row?.value
    if (state !== undefined && state !== 'active') {
      if (state === 'ready') throw new EvolutionError('MIGRATION_REQUIRED', { reason: 'migration-ready', hint: 'migrate home --resume' })
      throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'unknown-migration-state', state })
    }
    if (state === 'active' && (existsSync(join(this.paths.migrationRoot, 'ACTIVATE')) || existsSync(join(this.paths.migrationRoot, 'home.db')))) {
      this.#warnings.push(warning('MIGRATION_RESIDUE', { reason: 'active-with-staging-or-activate' }))
    }
  }

  #reconcileRevision(): void {
    const db = this.#db!.db
    const max = Number((db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM tx').get() as { rev?: number } | undefined)?.rev ?? 0)
    const metaRev = currentRevision(db)
    if (metaRev !== max) setRevision(db, max)
  }

  #requireDb(): HomeDb {
    if (!this.#open || !this.#db || !this.#reader) throw new EvolutionError('HOME_CLOSED', {})
    return this.#db
  }

  #requireReader(): HomeReader {
    if (!this.#open || !this.#reader) throw new EvolutionError('HOME_CLOSED', {})
    return this.#reader
  }

  revision(): number {
    return this.#requireReader().revision()
  }

  subscribe(listener: (e: { rev: number; txId: string; class: 'A' | 'B'; kind: string }) => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #notify(rev: number, txId: string, cls: 'A' | 'B', kind: string): void {
    for (const l of this.#listeners) {
      queueMicrotask(() => {
        try {
          l({ rev, txId, class: cls, kind })
        } catch {
          // listener failures never affect committed state
        }
      })
    }
  }

  read<T>(fn: (r: HomeReader) => T): T {
    const db = this.#requireDb().db
    const reader = this.#requireReader()
    if (isInsideHomeLock()) throw new EvolutionError('READ_TX_ACTIVE', { reason: 'read-inside-write' })
    db.exec('BEGIN')
    try {
      const value = fn(reader)
      db.exec('COMMIT')
      return value
    } catch (e) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore rollback failure
      }
      throw e
    }
  }

  validatePlan(plan: TxPlan, phase: PlanPhase = 'plan'): { ok: boolean; issues: Array<{ code: string; params?: Record<string, unknown>; message?: string }> } {
    try {
      const reader = this.#requireReader()
      const normalized = validatePlanShape(plan)
      if (normalized.kind === 'undo' || normalized.kind === 'restore') {
        // builtin handlers validate derived operations against current state
      }
      const handler = this.#handlers.get(normalized.kind)
      if (!handler) throw new EvolutionError(isBuiltinEditKind(normalized.kind) ? 'PLAN_INVALID' : 'PLAN_HANDLER_MISSING', { kind: normalized.kind })
      handler.validate(normalized, { reader, now: this.#now(), evidence: this.evidence, phase }, phase)
      return { ok: true, issues: [] }
    } catch (e) {
      if (isEvolutionError(e)) return { ok: false, issues: [{ code: e.code, params: e.params, message: e.message }] }
      if (e instanceof LockContentionError) return { ok: false, issues: [{ code: 'HOME_BUSY', params: e.params }] }
      return { ok: false, issues: [{ code: 'HOME_LOCK_FAILED', message: e instanceof Error ? e.message : String(e) }] }
    }
  }

  /** Auto apply: requiresApproval=false, pendingOnly!=true, non-reserved kind (builtin undo/restore allowed). */
  async apply(plan: TxPlan, opts: { runId?: string } = {}): Promise<TxReceipt> {
    const normalized = validatePlanShape(plan)
    if (normalized.policy.requiresApproval || normalized.policy.pendingOnly) {
      throw new EvolutionError('APPROVAL_REQUIRED', { kind: normalized.kind, requiresApproval: normalized.policy.requiresApproval })
    }
    const handler = this.#handlers.get(normalized.kind)
    if (!handler && !PLAN_KINDS_RESERVED.has(normalized.kind)) {
      throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: normalized.kind })
    }
    if (normalized.kind === 'undo' || normalized.kind === 'restore') {
      if (!this.#handlers.has(normalized.kind)) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: normalized.kind })
    }
    await this.#requireOpen()
    let captured: TxReceipt | undefined
    try {
      const receipt = await this.#lock.run(async () => {
        await this.#healLocked()
        const touched = this.#touched(normalized)
        this.#assertNoTouchedDirty(touched)
        const sync = await this.#syncLocked({ paths: [...touched], mode: 'hash' })
        for (const p of touched) {
          if (sync.issues.some((i) => i.path === p)) throw new EvolutionError('EXTERNAL_UNRESOLVED', { path: p })
        }
        if (opts.runId !== undefined && !this.#runIsRunning(opts.runId)) {
          throw new EvolutionError('RUN_NOT_ACTIVE', { runId: opts.runId })
        }
        const r = this.#applyLocked(normalized, { phase: 'plan', proposalId: null, runId: opts.runId ?? null })
        captured = r
        return r
      })
      return receipt
    } catch (e) {
      if (e instanceof LockReleaseError && captured) {
        captured.warnings.push(warning('LOCK_RELEASE_FAILED', e.params))
        return captured
      }
      throw e
    }
  }

  async propose(plan: TxPlan): Promise<ProposalView> {
    const normalized = validatePlanShape(plan)
    if (normalized.kind !== 'undo' && normalized.kind !== 'restore') {
      if (isReservedPlanKind(normalized.kind)) throw new EvolutionError('PLAN_INVALID', { reason: 'reserved-kind', kind: normalized.kind })
      if (!this.#handlers.has(normalized.kind)) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: normalized.kind })
    } else if (!this.#handlers.has(normalized.kind)) {
      throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: normalized.kind })
    }
    await this.#requireOpen()
    let captured: ProposalView | undefined
    try {
      return await this.#lock.run(async () => {
        await this.#healLocked()
        const touched = this.#touched(normalized)
        this.#assertNoTouchedDirty(touched)
        const sync = await this.#syncLocked({ paths: [...touched], mode: 'hash' })
        for (const p of touched) if (sync.issues.some((i) => i.path === p)) throw new EvolutionError('EXTERNAL_UNRESOLVED', { path: p })
        const db = this.#requireDb().db
        const now = this.#now()
        let runId: string | null = null
        if (typeof normalized.meta?.runId === 'string') {
          runId = normalized.meta.runId
          const run = this.#requireReader().getRun(runId)
          if (!run) throw new EvolutionError('RUN_NOT_FOUND', { runId })
        }
        let proposalId = newProposalId(now)
        db.exec('BEGIN IMMEDIATE')
        try {
          const rev = currentRevision(db) + 1
          const txId = newTxId(now)
          db.prepare(
            'INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id, run_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
          ).run(txId, 'B', 'proposal.create', normalized.actor.type, normalized.actor.id ?? null, now, normalized.baseRevision, rev, null, null, null)
          const handler = this.#handlers.get(normalized.kind)!
          handler.validate(normalized, { reader: new HomeReader(db), now, evidence: this.evidence, phase: 'plan' }, 'plan')
          db.prepare(
            'INSERT INTO proposal(proposal_id, kind, plan_json, base_rev, applicable, report_artifact_id, run_id, status, created_by_type, created_by_id, created_at) VALUES(?,?,?,?,1,?,?,?,?,?,?)',
          ).run(proposalId, normalized.kind, serializePlan(normalized), normalized.baseRevision, null, runId, 'pending', normalized.actor.type, normalized.actor.id ?? null, now)
          insertEventInTx(db, txId, normalized.actor, now, { type: 'proposal.created', payload: { proposalId, kind: normalized.kind, applicable: true } })
          db.prepare('UPDATE tx SET proposal_id=? WHERE tx_id=?').run(proposalId, txId)
          db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify({ proposalId, kind: normalized.kind }), txId)
          setRevision(db, rev)
          db.exec('COMMIT')
          captured = this.#reader!.getProposal(proposalId)!
          this.#notify(rev, txId, 'B', 'proposal.create')
          return captured
        } catch (e) {
          try {
            db.exec('ROLLBACK')
          } catch {
            // ignore
          }
          throw e
        }
      })
    } catch (e) {
      if (e instanceof LockReleaseError && captured) {
        this.#warnings.push(warning('LOCK_RELEASE_FAILED', e.params))
        return captured
      }
      throw e
    }
  }

  async decide(
    proposalId: string,
    action: 'approve' | 'reject' | 'cancel',
    actor: Actor,
    opts: { ttlMs?: number; now?: number } = {},
  ): Promise<ProposalView> {
    await this.#requireOpen()
    let captured: ProposalView | undefined
    try {
      return await this.#lock.run(async () => {
        await this.#healLocked()
        const db = this.#requireDb().db
        const reader = this.#requireReader()
        const existing = reader.getProposal(proposalId)
        if (!existing) throw new EvolutionError('PROPOSAL_NOT_FOUND', { proposalId })
        const now = opts.now ?? this.#now()
        if (!existing.applicable) {
          if (action === 'approve') throw new EvolutionError('PLAN_NOT_APPLICABLE', { proposalId })
        }
        if (existing.status !== 'pending') {
          if (action === 'approve') {
            if (existing.status === 'applied') return existing
            if (existing.status === 'stale') throw new EvolutionError('PROPOSAL_STALE', { proposalId })
            if (existing.status === 'rejected') {
              throw new EvolutionError(existing.reason === 'ttl_expired' ? 'PROPOSAL_EXPIRED' : 'PROPOSAL_NOT_PENDING', { proposalId, status: existing.status })
            }
            throw new EvolutionError('PROPOSAL_NOT_PENDING', { proposalId, status: existing.status })
          }
          if (action === 'reject' && existing.status === 'rejected') return existing
          if (action === 'cancel' && existing.status === 'cancelled') return existing
          throw new EvolutionError('PROPOSAL_NOT_PENDING', { proposalId, status: existing.status })
        }
        if (action === 'reject' || action === 'cancel') {
          const view = this.#decideSimpleLocked(proposalId, action, actor, now)
          captured = view
          return view
        }
        // approve
        const ttl = opts.ttlMs ?? 0
        if (ttl > 0 && now - existing.createdAt > ttl) {
          this.#markProposalTerminal(proposalId, 'rejected', 'ttl_expired', actor, now, 'proposal.rejected')
          throw new EvolutionError('PROPOSAL_EXPIRED', { proposalId, ttlMs: ttl })
        }
        if (!existing.plan) throw new EvolutionError('PLAN_NOT_APPLICABLE', { proposalId })
        const plan = existing.plan
        if (isReservedPlanKind(plan.kind)) throw new EvolutionError('PLAN_INVALID', { reason: 'reserved-kind', kind: plan.kind })
        const handler = this.#handlers.get(plan.kind)
        if (!handler) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: plan.kind })
        const touched = this.#touched(plan)
        this.#assertNoTouchedDirty(touched)
        const sync = await this.#syncLocked({ paths: [...touched], mode: 'hash' })
        for (const p of touched) if (sync.issues.some((i) => i.path === p)) throw new EvolutionError('EXTERNAL_UNRESOLVED', { path: p })
        if (existing.runId) {
          const run = reader.getRun(existing.runId)
          if (!run) throw new EvolutionError('RUN_NOT_FOUND', { runId: existing.runId })
        }
        try {
          const receipt = this.#applyLocked(plan, { phase: 'apply', proposalId, runId: existing.runId, decideActor: actor, decideNow: now })
          captured = reader.getProposal(proposalId) ?? undefined
          if (captured) return captured
          // fallback: build from applied proposal row
          return {
            ...existing,
            status: 'applied',
            plan: null,
            appliedTx: receipt.txId,
            decidedBy: actor,
            decidedAt: now,
          }
        } catch (e) {
          if (isEvolutionError(e) && ['STALE', 'PROTECTED', 'THREAT_BLOCKED', 'BUDGET_EXCEEDED', 'READ_REQUIRED', 'PLAN_INVALID', 'CONTENT_MISSING'].includes(e.code)) {
            this.#markProposalTerminal(proposalId, 'stale', e.code, actor, now, 'proposal.stale')
            throw new EvolutionError('PROPOSAL_STALE', { proposalId, code: e.code, ...e.params })
          }
          throw e
        }
      })
    } catch (e) {
      if (e instanceof LockReleaseError && captured) {
        this.#warnings.push(warning('LOCK_RELEASE_FAILED', e.params))
        return captured
      }
      throw e
    }
  }

  #decideSimpleLocked(proposalId: string, action: 'reject' | 'cancel', actor: Actor, now: number): ProposalView {
    const db = this.#requireDb().db
    const status = action === 'reject' ? 'rejected' : 'cancelled'
    db.exec('BEGIN IMMEDIATE')
    try {
      const rev = currentRevision(db) + 1
      const txId = newTxId(now)
      db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
        txId, 'B', `proposal.${action}`, actor.type, actor.id ?? null, now, rev - 1, rev, JSON.stringify({ proposalId }), proposalId,
      )
      db.prepare("UPDATE proposal SET status=?, plan_json=NULL, decided_by_type=?, decided_by_id=?, decided_at=?, reason=COALESCE(reason, ?) WHERE proposal_id=?").run(
        status, actor.type, actor.id ?? null, now, action === 'reject' ? 'rejected' : 'cancelled', proposalId,
      )
      insertEventInTx(db, txId, actor, now, { type: action === 'reject' ? 'proposal.rejected' : 'proposal.cancelled', payload: { proposalId } })
      setRevision(db, rev)
      db.exec('COMMIT')
      this.#notify(rev, txId, 'B', `proposal.${action}`)
      return this.#requireReader().getProposal(proposalId)!
    } catch (e) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      throw e
    }
  }

  #markProposalTerminal(proposalId: string, status: 'stale' | 'rejected', reason: string, actor: Actor, now: number, eventType: EventDraft['type']): void {
    const db = this.#requireDb().db
    db.exec('BEGIN IMMEDIATE')
    try {
      const rev = currentRevision(db) + 1
      const txId = newTxId(now)
      db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
        txId, 'B', `proposal.${status}`, actor.type, actor.id ?? null, now, rev - 1, rev, JSON.stringify({ proposalId, reason }), proposalId,
      )
      db.prepare('UPDATE proposal SET status=?, plan_json=NULL, decided_by_type=?, decided_by_id=?, decided_at=?, reason=? WHERE proposal_id=?').run(
        status, actor.type, actor.id ?? null, now, reason, proposalId,
      )
      insertEventInTx(db, txId, actor, now, { type: eventType, payload: { proposalId, reason } })
      setRevision(db, rev)
      db.exec('COMMIT')
      this.#notify(rev, txId, 'B', `proposal.${status}`)
    } catch (e) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      throw e
    }
  }

  async expireProposals(cutoffMs: number, actor: Actor = { type: 'system' }): Promise<{ expired: string[] }> {
    await this.#requireOpen()
    return this.#lock.run(async () => {
      const db = this.#requireDb().db
      const now = this.#now()
      const rows = db.prepare("SELECT proposal_id FROM proposal WHERE status='pending' AND created_at < ? ORDER BY created_at").all(cutoffMs) as Array<{ proposal_id: string }>
      if (rows.length === 0) return { expired: [] }
      db.exec('BEGIN IMMEDIATE')
      try {
        const rev = currentRevision(db) + 1
        const txId = newTxId(now)
        db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
          txId, 'B', 'proposal.expire', actor.type, actor.id ?? null, now, rev - 1, rev, null, null,
        )
        for (const r of rows) {
          db.prepare("UPDATE proposal SET status='rejected', plan_json=NULL, decided_by_type=?, decided_by_id=?, decided_at=?, reason='ttl_expired' WHERE proposal_id=?").run(
            actor.type, actor.id ?? null, now, r.proposal_id,
          )
          insertEventInTx(db, txId, actor, now, { type: 'proposal.rejected', payload: { proposalId: r.proposal_id, reason: 'ttl_expired' } })
        }
        db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify({ expired: rows.map((r) => r.proposal_id) }), txId)
        setRevision(db, rev)
        db.exec('COMMIT')
        this.#notify(rev, txId, 'B', 'proposal.expire')
        return { expired: rows.map((r) => r.proposal_id) }
      } catch (e) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        throw e
      }
    })
  }

  /** Returns the stored plan + derived validation info; used by commands/UI to render approval. */
  async #requireOpen(): Promise<void> {
    if (!this.#open || !this.#db || !this.#reader) throw new EvolutionError('HOME_CLOSED', {})
  }

  #touched(plan: TxPlan): string[] {
    const set = new Set<string>()
    for (const op of plan.ops) set.add(op.path)
    for (const input of plan.inputs) for (const p of input.paths) set.add(p)
    return [...set]
  }

  #assertNoTouchedDirty(touched: string[]): void {
    const db = this.#requireDb().db
    const pending: string[] = []
    for (const p of touched) if (dirtyRowInTx(db, p)) pending.push(p)
    if (pending.length > 0) throw new EvolutionError('HOME_DIRTY_UNRESOLVED', { paths: pending })
  }

  #runIsRunning(runId: string): boolean {
    const run = this.#requireReader().getRun(runId)
    return !!run && run.status === 'running'
  }

  #readPath(relativePath: string): PathRecord | null {
    return this.#requireReader().getPath(relativePath)
  }

  /** Core A tx + finalize. Caller holds lock; plan shape already validated. */
  #applyLocked(
    plan: TxPlan,
    opts: { phase: PlanPhase; proposalId: string | null; runId: string | null; decideActor?: Actor; decideNow?: number },
  ): TxReceipt {
    const db = this.#requireDb().db
    const now = opts.decideNow ?? this.#now()
    const actor = opts.decideActor ?? plan.actor
    const handler = this.#handlers.get(plan.kind)
    if (!handler) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: plan.kind })
    const events: EventDraft[] = [...plan.events]
    if (opts.proposalId) {
      if (events.length >= LIMITS.maxEventsPerTx) throw new EvolutionError('EVENT_INVALID', { reason: 'too-many-events' })
      events.push({ type: 'proposal.applied', payload: { proposalId: opts.proposalId, txId: '' } })
    }
    let txId = ''
    let rev = 0
    const files: FileChange[] = []
    db.exec('BEGIN IMMEDIATE')
    try {
      const reader = new HomeReader(db)
      const baseRev = currentRevision(db)
      const ctx: ValidationContext = { reader, now, evidence: this.evidence, phase: opts.phase }
      // Generic CAS + path checks happen after handler validation so policy errors surface before STALE.
      handler.validate(plan, ctx, opts.phase)

      if (opts.proposalId) {
        const p = reader.getProposal(opts.proposalId)
        if (!p) throw new EvolutionError('PROPOSAL_NOT_FOUND', { proposalId: opts.proposalId })
        if (p.status !== 'pending') throw new EvolutionError('PROPOSAL_NOT_PENDING', { proposalId: opts.proposalId, status: p.status })
        if (!p.applicable || !p.plan) throw new EvolutionError('PLAN_NOT_APPLICABLE', { proposalId: opts.proposalId })
        if (opts.runId !== null) {
          const run = reader.getRun(opts.runId)
          if (!run) throw new EvolutionError('RUN_NOT_FOUND', { runId: opts.runId })
        }
      } else if (opts.runId !== null) {
        const run = reader.getRun(opts.runId)
        if (!run) throw new EvolutionError('RUN_NOT_FOUND', { runId: opts.runId })
        if (run.status !== 'running') throw new EvolutionError('RUN_NOT_ACTIVE', { runId: opts.runId, status: run.status })
      }

      rev = baseRev + 1
      txId = newTxId(now)
      db.prepare(
        'INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id, run_id, undo_of) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      ).run(
        txId, 'A', plan.kind, actor.type, actor.id ?? null, now, plan.baseRevision, rev, null,
        opts.proposalId, opts.runId, typeof plan.meta?.undoOf === 'string' ? plan.meta.undoOf : null,
      )
      if (opts.proposalId) {
        // tx.proposal_id references proposal; proposal exists already.
      }

      for (const op of plan.ops) {
        const current = readPathInTx(db, op.path)
        const currentHash = current && !current.deleted ? current.contentHash : null
        if (currentHash !== op.expectedBefore) {
          throw new EvolutionError('STALE', { path: op.path, expected: op.expectedBefore, actual: currentHash })
        }
        const beforeMode = current?.mode ?? null
        if (op.op === 'write') {
          const prepared = prepareContent({
            kind: op.content.kind,
            ...(op.content.text !== undefined ? { text: op.content.text } : {}),
            ...(op.content.bytesBase64 !== undefined ? { bytesBase64: op.content.bytesBase64 } : {}),
            hash: op.content.hash,
          })
          insertContentInTx(db, prepared.hash, prepared.kind, prepared.text, prepared.bytes, prepared.size, now)
          const mode = op.mode ?? current?.mode ?? 0o644
          if (current) {
            if (current.deleted) {
              db.prepare('UPDATE path SET kind=?, skill_id=?, content_hash=?, materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL, mode=?, deleted=0, updated_tx=?, updated_rev=? WHERE path=?').run(
                op.pathKind, op.skillId ?? null, prepared.hash, mode, txId, rev, op.path,
              )
            } else {
              db.prepare('UPDATE path SET kind=?, skill_id=?, content_hash=?, mode=?, deleted=0, updated_tx=?, updated_rev=? WHERE path=?').run(
                op.pathKind, op.skillId ?? null, prepared.hash, mode, txId, rev, op.path,
              )
            }
          } else {
            db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, materialized_hash, disk_size, disk_mtime_ms, mode, deleted, updated_tx, updated_rev) VALUES(?,?,?,?,NULL,NULL,NULL,?,0,?,?)').run(
              op.path, op.pathKind, op.skillId ?? null, prepared.hash, mode, txId, rev,
            )
          }
          db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash, before_mode, after_mode) VALUES(?,?,?,?,?,?,?,?)').run(
            txId, files.length + 1, 'write', op.path, currentHash, prepared.hash, beforeMode, mode,
          )
          db.prepare('INSERT INTO dirty(path, before_hash, after_hash, op, mode, tx_id, created_at) VALUES(?,?,?,?,?,?,?)').run(
            op.path, currentHash, prepared.hash, 'write', mode, txId, now,
          )
          files.push({ path: op.path, op: 'write', pathKind: op.pathKind, ...(op.skillId ? { skillId: op.skillId } : {}), beforeHash: currentHash, afterHash: prepared.hash, mode })
        } else {
          if (!current || current.deleted) throw new EvolutionError('STALE', { path: op.path, expected: op.expectedBefore, actual: null })
          db.prepare('UPDATE path SET content_hash=NULL, deleted=1, updated_tx=?, updated_rev=? WHERE path=?').run(txId, rev, op.path)
          db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash, before_mode, after_mode) VALUES(?,?,?,?,?,?,?,?)').run(
            txId, files.length + 1, 'delete', op.path, currentHash, null, beforeMode, null,
          )
          db.prepare('INSERT INTO dirty(path, before_hash, after_hash, op, mode, tx_id, created_at) VALUES(?,?,?,?,?,?,?)').run(
            op.path, currentHash, null, 'delete', null, txId, now,
          )
          files.push({ path: op.path, op: 'delete', pathKind: op.pathKind, ...(op.skillId ? { skillId: op.skillId } : {}), beforeHash: currentHash, afterHash: null, mode: current.mode })
        }
      }

      for (const [i, e] of events.entries()) {
        const payload = opts.proposalId && e.type === 'proposal.applied' ? { ...e.payload, txId } : e.payload
        insertEventInTx(db, txId, actor, now, { type: e.type, payload })
        void i
      }
      if (opts.proposalId) {
        db.prepare("UPDATE proposal SET status='applied', plan_json=NULL, applied_tx=?, decided_by_type=?, decided_by_id=?, decided_at=?, reason=NULL WHERE proposal_id=?").run(
          txId, actor.type, actor.id ?? null, now, opts.proposalId,
        )
      }
      const summary = {
        title: plan.title,
        summary: plan.summary ?? '',
        files: files.map((f) => ({ path: f.path, op: f.op, beforeHash: f.beforeHash, afterHash: f.afterHash })),
      }
      db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify(summary), txId)
      setRevision(db, rev)
      this.#fault?.('apply.before-commit', { txId, rev })
      db.exec('COMMIT')
    } catch (e) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      throw e
    }
    this.#notify(rev, txId, 'A', plan.kind)
    this.#fault?.('apply.after-commit', { txId, rev })
    const fin = this.#finalizeDirtyLocked(txId, actor)
    const result: TxReceipt = {
      txId,
      contentRev: rev,
      rev: fin.rev,
      baseRevision: plan.baseRevision,
      class: 'A',
      kind: plan.kind,
      files,
      events,
      warnings: fin.warnings,
      materialized: fin.materialized,
      ...(fin.finalizeTxId ? { finalizeTxId: fin.finalizeTxId } : {}),
    }
    return result
  }

  #contentReader(): (hash: string) => { text: string | null; bytes: Uint8Array | null } | null {
    const db = this.#requireDb().db
    return (hash: string) => {
      const c = readContentInTx(db, hash)
      return c ? { text: c.text, bytes: c.bytes } : null
    }
  }

  #finalizeDirtyLocked(txId: string, actor: Actor): { finalizeTxId?: string; rev: number; warnings: Warning[]; materialized: 'done' | 'partial' } {
    const db = this.#requireDb().db
    const dirty = listDirtyInTx(db, txId)
    const warnings: Warning[] = []
    if (dirty.length === 0) return { rev: currentRevision(db), warnings, materialized: 'done' }
    const ctx = { paths: this.paths, readContent: this.#contentReader() }
    const outcomes: MaterializeOutcome[] = []
    for (const row of dirty) {
      const o = materializeDirtyRow(ctx, row)
      outcomes.push(o)
      const w = warningForOutcome(o)
      if (w) warnings.push(w)
      this.#fault?.('materialize.after-row', { path: row.path, result: o.result })
    }
    const now = this.#now()
    let finalizeTxId: string | undefined
    let rev = currentRevision(db)
    db.exec('BEGIN IMMEDIATE')
    try {
      rev = currentRevision(db) + 1
      finalizeTxId = newTxId(now)
      db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
        finalizeTxId, 'B', 'materialize.finalize', actor.type, actor.id ?? null, now, rev - 1, rev, null,
      )
      const conflicts: Array<{ path: string; op: string; beforeHash: string | null; afterHash: string | null; diskHash: string | null }> = []
      for (const o of outcomes) {
        if (o.result === 'success') {
          if (o.op === 'write') {
            db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(
              o.diskHash, o.stat?.size ?? null, o.stat?.mtimeMs ?? null, o.path,
            )
          } else {
            db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)
          }
          db.prepare('DELETE FROM dirty WHERE path=? AND tx_id=?').run(o.path, txId)
        } else if (o.result === 'conflict') {
          db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)
          db.prepare('DELETE FROM dirty WHERE path=? AND tx_id=?').run(o.path, txId)
          conflicts.push({ path: o.path, op: o.op, beforeHash: dirty.find((d) => d.path === o.path)?.beforeHash ?? null, afterHash: dirty.find((d) => d.path === o.path)?.afterHash ?? null, diskHash: o.diskHash })
        }
        // failed: keep dirty
      }
      for (const c of conflicts) {
        insertEventInTx(db, finalizeTxId, actor, now, {
          type: 'conflict',
          payload: { source: 'materialize', path: c.path, op: c.op, beforeHash: c.beforeHash, afterHash: c.afterHash, diskHash: c.diskHash, txId },
        })
      }
      db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(
        JSON.stringify({ sourceTxId: txId, conflicts: conflicts.length, failed: outcomes.filter((o) => o.result === 'failed').length }),
        finalizeTxId,
      )
      setRevision(db, rev)
      this.#fault?.('finalize.before-commit', { finalizeTxId, txId })
      db.exec('COMMIT')
      this.#notify(rev, finalizeTxId, 'B', 'materialize.finalize')
    } catch {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      warnings.push(warning('MATERIALIZE_PENDING', { reason: 'finalize-failed', txId }))
      return { rev: currentRevision(db), warnings, materialized: 'partial' }
    }
    const failed = outcomes.some((o) => o.result === 'failed')
    return { finalizeTxId, rev, warnings, materialized: failed ? 'partial' : 'done' }
  }

  async heal(): Promise<HealReport> {
    await this.#requireOpen()
    return this.#lock.run(() => this.#healLocked())
  }

  async #healLocked(): Promise<HealReport> {
    const db = this.#requireDb().db
    const dirty = listDirtyInTx(db)
    if (dirty.length === 0) return { resolved: 0, conflicts: [], failed: [], pendingPaths: [], rev: currentRevision(db) }
    const ctx = { paths: this.paths, readContent: this.#contentReader() }
    const outcomes = dirty.map((row) => materializeDirtyRow(ctx, row))
    const now = this.#now()
    let rev = currentRevision(db)
    const conflicts: string[] = []
    const failed: string[] = []
    db.exec('BEGIN IMMEDIATE')
    try {
      rev = currentRevision(db) + 1
      const txId = newTxId(now)
      db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
        txId, 'B', 'materialize.heal', 'system', null, now, rev - 1, rev, null,
      )
      let resolved = 0
      for (const o of outcomes) {
        if (o.result === 'success') {
          if (o.op === 'write') {
            db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(o.diskHash, o.stat?.size ?? null, o.stat?.mtimeMs ?? null, o.path)
          } else {
            db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)
          }
          db.prepare('DELETE FROM dirty WHERE path=?').run(o.path)
          resolved++
        } else if (o.result === 'conflict') {
          db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)
          db.prepare('DELETE FROM dirty WHERE path=?').run(o.path)
          conflicts.push(o.path)
          const row = dirty.find((d) => d.path === o.path)
          insertEventInTx(db, txId, { type: 'system' }, now, {
            type: 'conflict',
            payload: { source: 'materialize', path: o.path, op: o.op, beforeHash: row?.beforeHash ?? null, afterHash: row?.afterHash ?? null, diskHash: o.diskHash, txId: row?.txId ?? null },
          })
        } else {
          failed.push(o.path)
        }
      }
      db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify({ resolved, conflicts, failed }), txId)
      setRevision(db, rev)
      db.exec('COMMIT')
      this.#notify(rev, txId, 'B', 'materialize.heal')
    } catch {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      return { resolved: 0, conflicts: [], failed: dirty.map((d) => d.path), pendingPaths: dirty.map((d) => d.path), rev: currentRevision(db) }
    }
    const pendingPaths = listDirtyInTx(db).map((d) => d.path)
    return { resolved: dirty.length - conflicts.length - failed.length, conflicts, failed, pendingPaths, rev }
  }

  async syncExternal(opts: SyncOptions = {}): Promise<SyncReport> {
    await this.#requireOpen()
    const waitMs = opts.waitMs ?? 15000
    const run = () => this.#lock.run(async () => {
      await this.#healLocked()
      return this.#syncLocked(opts)
    }, { waitMs })
    if (opts.skipIfBusy) {
      try {
        return await run()
      } catch (e) {
        if (e instanceof EvolutionError && e.code === 'HOME_BUSY') {
          return { imported: [], deleted: [], repaired: [], issues: [], skipped: [], busy: true, rev: this.revision() }
        }
        if (e instanceof LockContentionError) {
          return { imported: [], deleted: [], repaired: [], issues: [], skipped: [], busy: true, rev: this.revision() }
        }
        throw e
      }
    }
    return run()
  }

  #syncLocked(opts: SyncOptions): SyncReport {
    return runSync(this._internal(), opts)
  }

  /** internal accessors used by ExternalSync / undo helpers in the same module graph */
  _internal(): {
    paths: HomePathsType
    db: DatabaseSync
    reader: HomeReader
    now: () => number
    lock: HomeLock
    notify: (rev: number, txId: string, cls: 'A' | 'B', kind: string) => void
    heal: () => Promise<HealReport>
  } {
    const db = this.#requireDb().db
    return { paths: this.paths, db, reader: this.#requireReader(), now: this.#now, lock: this.#lock, notify: (r, t, c, k) => this.#notify(r, t, c, k), heal: () => this.#healLocked() }
  }

  async rebuildMaterialized(opts: { mode?: 'missing' | 'force'; paths?: string[]; pruneUnknown?: boolean } = {}): Promise<RebuildReport> {
    await this.#requireOpen()
    return this.#lock.run(async () => {
      await this.#healLocked()
      const db = this.#requireDb().db
      const reader = this.#requireReader()
      const mode = opts.mode ?? 'missing'
      const only = opts.paths ? new Set(opts.paths.map((p) => parseLogicalPathOrThrow(p))) : null
      const dirtyPaths = new Set(listDirtyInTx(db).map((d) => d.path))
      const live = reader.listPaths({ includeDeleted: true }).filter((p) => (only ? only.has(p.path) : true))
      const now = this.#now()
      const written: string[] = []
      const unchanged: string[] = []
      const conflicts: string[] = []
      const failed: string[] = []
      const unknown: string[] = []
      const repaired: Array<{ path: string; size: number | null; mtimeMs: number | null; hash: string }> = []
      for (const p of live) {
        if (dirtyPaths.has(p.path)) {
          failed.push(p.path)
          continue
        }
        if (p.deleted) {
          const target = diskPathFor(this.paths, p.path)
          if (existsSync(target)) conflicts.push(p.path)
          continue
        }
        const target = diskPathFor(this.paths, p.path)
        const disk = readDiskState(target)
        if (disk.type === 'dir' || disk.type === 'symlink' || disk.type === 'unreadable') {
          conflicts.push(p.path)
          continue
        }
        const content = reader.getContent(p.contentHash!)
        if (!content) {
          failed.push(p.path)
          continue
        }
        if (disk.type === 'file' && disk.hash === p.contentHash) {
          unchanged.push(p.path)
          if (p.materializedHash !== p.contentHash || p.diskSize !== disk.size || p.diskMtimeMs !== disk.mtimeMs) {
            repaired.push({ path: p.path, size: disk.size, mtimeMs: disk.mtimeMs, hash: p.contentHash! })
          }
          continue
        }
        if (mode === 'missing' && disk.type === 'file' && disk.hash !== p.contentHash) {
          if (p.materializedHash === disk.hash) {
            // Disk matches last known materialized state; rebuild missing only should not overwrite an un-synced external edit.
            conflicts.push(p.path)
            continue
          }
        }
        try {
          const bytes = content.text !== null ? new Uint8Array(Buffer.from(content.text, 'utf8')) : (content.bytes ?? new Uint8Array(0))
          atomicWriteFile(target, bytes, p.mode)
          const post = readDiskState(target)
          if (post.type === 'file' && post.hash === p.contentHash) {
            written.push(p.path)
            repaired.push({ path: p.path, size: post.size, mtimeMs: post.mtimeMs, hash: p.contentHash! })
          } else {
            failed.push(p.path)
          }
        } catch {
          failed.push(p.path)
        }
      }
      let rev = currentRevision(db)
      if (repaired.length > 0 || written.length > 0) {
        db.exec('BEGIN IMMEDIATE')
        try {
          rev = currentRevision(db) + 1
          const txId = newTxId(now)
          db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
            txId, 'B', 'materialize.rebuild', 'system', null, now, rev - 1, rev, JSON.stringify({ written: written.length, unchanged: unchanged.length, conflicts, failed }),
          )
          for (const r of repaired) {
            db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(r.hash, r.size, r.mtimeMs, r.path)
          }
          setRevision(db, rev)
          db.exec('COMMIT')
          this.#notify(rev, txId, 'B', 'materialize.rebuild')
        } catch (e) {
          try {
            db.exec('ROLLBACK')
          } catch {
            // ignore
          }
          throw e
        }
      }
      return { written: written.length, unchanged: unchanged.length, conflicts, unknown, failed, rev }
    })
  }

  async backupTo(file: string): Promise<BackupReport> {
    if (typeof file !== 'string' || file.length === 0) throw new EvolutionError('PLAN_INVALID', { reason: 'backup-path' })
    await this.#requireOpen()
    return this.#lock.run(async () => {
      const healed = await this.#healLocked()
      if (listDirtyInTx(this.#requireDb().db).length > 0) throw new EvolutionError('BACKUP_DIRTY', { pending: healed.pendingPaths })
      const db = this.#requireDb().db
      const target = join(dirname(file), `.${file.split(/[\\/]/).pop()}.evolution-tmp-${newTxId(this.#now())}`)
      mkdirSync(dirname(file), { recursive: true })
      try {
        try {
          db.prepare('VACUUM INTO ?').run(target)
        } catch {
          db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
        }
        const checkDb = openHomeDb(target)
        const qc = quickCheck(checkDb.db)
        checkDb.close()
        const size = statSync(target).size
        renameSync(target, file)
        return { file, bytes: size, rev: currentRevision(db), quickCheck: qc.ok }
      } catch (e) {
        try {
          unlinkSync(target)
        } catch {
          // ignore
        }
        if (isEvolutionError(e)) throw e
        throw new EvolutionError('HOME_DB_CORRUPT', { reason: 'backup-failed', cause: e instanceof Error ? e.message : String(e) })
      }
    })
  }

  buildUndoPlan(input: { txId?: string; runId?: string; actor: Actor; reason?: string }): UndoBuildResult {
    return this.read((reader) => buildUndoPlanPure({ reader, paths: this.paths }, input))
  }

  buildRestorePlan(input: { skillId: string; to?: number | string; unit?: string; actor: Actor; reason?: string }): UndoBuildResult {
    return this.read((reader) => buildRestorePlanPure({ reader, paths: this.paths }, input))
  }

  versions(input: { skillId: string; chain?: 'content' | 'support'; limit?: number }): Array<Record<string, unknown>> {
    return this.read((reader) => versionsFor({ reader, paths: this.paths }, input)) as unknown as Array<Record<string, unknown>>
  }

  history(q: { skillId?: string; path?: string; runId?: string; limit?: number; cursor?: string } = {}): { items: Array<Record<string, unknown>>; nextCursor: string | null } {
    return this.read((reader) => historyFor({ reader, paths: this.paths }, q)) as unknown as { items: Array<Record<string, unknown>>; nextCursor: string | null }
  }

  registerBuiltinHandlers(): void {
    this.#handlers.set('undo', { kind: 'undo', validate: validateBuiltinUndoPlan })
    this.#handlers.set('restore', { kind: 'restore', validate: validateBuiltinRestorePlan })
  }
}

// ---- run service methods are attached below as prototype methods in chunk 2 ----

function opaqueHomePaths(paths: HomePathsType): HomePathsType {
  return paths
}

function parseLogicalPathOrThrow(path: string): string {
  return parseLogicalPath(path).path
}

function warningForOutcome(o: MaterializeOutcome): Warning | null {
  if (o.result === 'conflict') return warning('MATERIALIZE_CONFLICT', { path: o.path, op: o.op, diskHash: o.diskHash })
  if (o.result === 'failed') return warning('MATERIALIZE_PENDING', { path: o.path, op: o.op, error: o.error })
  return null
}
