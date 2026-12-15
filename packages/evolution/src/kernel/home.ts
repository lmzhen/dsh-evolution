import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isInternalName, type HomePaths } from '../shared/paths.ts'
import { openHomeDb, type HomeDb } from './db.ts'
import { EvolutionError, isEvolutionError, type Warning, warning } from '../shared/errors.ts'
import { newInstanceId } from './ids.ts'
import { HomeLock, LockContentionError, LockReleaseError, isInsideHomeLock, type LockPort, type LockWaitOptions } from './lock.ts'
import { claimHomeSlot, releaseHomeSlot } from './registry.ts'
import { HomeReader } from './read.ts'
import { isReservedPlanKind, validatePlanShape, type Actor, type ProposalView, type TxPlan, type TxReceipt } from './plan.ts'
import { RunService } from './runs.ts'
import { runSync, type SyncOptions, type SyncReport } from './sync.ts'
import { applyCore, assertNoTouchedDirty, healDirty } from './engine.ts'
import { decideProposal, expireProposalsTx, proposeTx, type DecideOptions } from './proposals.ts'
import { backupTo, gcHome, rebuildMaterialized, type BackupReport, type RebuildReport } from './maintenance.ts'
import { applyState, type StatePlan, type StateReceipt } from './state.ts'
import type { GcReport, RetentionPolicy } from './retention.ts'
import { currentRevision, setRevision, touchedPaths, type KernelRuntime } from './store.ts'

export type { SyncOptions, SyncReport } from './sync.ts'
export type { GcReport, RetentionPolicy } from './retention.ts'
export type { BackupReport, RebuildReport } from './maintenance.ts'

export type PlanPhase = 'plan' | 'apply'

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
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new EvolutionError('PLAN_INVALID', { reason: 'evidence-hash', resource })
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

export interface HomeOptions {
  paths: HomePaths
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

/** EvolutionHome facade: lifecycle, reads, lock orchestration; logic lives in engine/proposals/maintenance. */
export class HomeKernel {
  readonly paths: HomePaths
  readonly evidence: ReadLedger
  readonly instanceId: string
  readonly run: RunService
  readonly #lock: HomeLock
  readonly #now: () => number
  readonly #fault: ((point: string, info?: Record<string, unknown>) => void) | undefined
  readonly #handlers = new Map<string, PlanHandler>()
  readonly #listeners = new Set<(e: { rev: number; txId: string; class: 'A' | 'B'; kind: string }) => void>()
  #db: HomeDb | null = null
  #reader: HomeReader | null = null
  #open = false
  #token: string
  #warnings: Warning[] = []

  constructor(opts: HomeOptions) {
    this.paths = opts.paths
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
  }

  get isOpen(): boolean {
    return this.#open
  }

  get warnings(): Warning[] {
    return [...this.#warnings]
  }

  registerPlanHandler(handler: PlanHandler): void {
    if (!handler || typeof handler.kind !== 'string' || typeof handler.validate !== 'function') throw new EvolutionError('PLAN_INVALID', { reason: 'handler-shape' })
    if (isReservedPlanKind(handler.kind)) throw new EvolutionError('PLAN_INVALID', { reason: 'reserved-kind', kind: handler.kind })
    this.#handlers.set(handler.kind, handler)
  }

  #rt(): KernelRuntime {
    return {
      paths: this.paths,
      db: this.#requireDb().db,
      reader: this.#requireReader(),
      now: this.#now,
      ...(this.#fault ? { fault: this.#fault } : {}),
      handlers: this.#handlers,
      evidence: this.evidence,
      notify: (rev, txId, cls, kind) => this.#notify(rev, txId, cls, kind),
    }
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
        const db = openHomeDb(this.paths.dbFile)
        this.#db = db
        this.#reader = new HomeReader(db.db)
        this.#open = true
        try {
          this.#checkMigrationState(db)
          db.db.prepare("INSERT INTO meta(key,value) VALUES('instance',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(this.instanceId)
          this.#reconcileRevision()
          healDirty(this.#rt())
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
      if (existsSync(stagingDb) && existsSync(activate)) return new EvolutionError('MIGRATION_REQUIRED', { reason: 'staging-activate-present', staging: stagingDb })
      if (existsSync(stagingDb) || existsSync(activate)) return new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'staging-incomplete' })
      if (this.#hasLegacyData()) return new EvolutionError('HOME_NOT_MIGRATED', { homeDir: this.paths.homeDir, hint: 'run migrate home' })
    }
    return null
  }

  #hasLegacyData(): boolean {
    const entriesOf = (dir: string): string[] => {
      try {
        return readdirSync(dir).filter((n) => n !== 'home.lock' && n !== 'home.db' && !n.startsWith('home.db-'))
      } catch {
        return []
      }
    }
    if (entriesOf(this.paths.skillsRoot).length > 0) return true
    if (entriesOf(this.paths.memoryRoot).some((n) => !isInternalName(n))) return true
    if (entriesOf(this.paths.legacyRoot).length > 0) return true
    for (const name of ['merge-state.json', 'runs.json', 'activity.json', 'events.json', 'review-state.json', 'curator-state.json']) {
      if (existsSync(join(this.paths.homeDir, name))) return true
    }
    for (const dir of ['state', 'runs', 'merge', 'approval', 'reports', 'feedback', 'curator', 'skills', 'memories']) {
      if (entriesOf(join(this.paths.homeDir, dir)).length > 0) return true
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
    const db = this.#requireDb().db
    const max = Number((db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM tx').get() as { rev?: number } | undefined)?.rev ?? 0)
    if (currentRevision(db) !== max) setRevision(db, max)
  }

  #requireDb(): HomeDb {
    if (!this.#open || !this.#db || !this.#reader) throw new EvolutionError('HOME_CLOSED', {})
    return this.#db
  }

  #requireReader(): HomeReader {
    if (!this.#open || !this.#reader) throw new EvolutionError('HOME_CLOSED', {})
    return this.#reader
  }

  async #requireOpen(): Promise<void> {
    if (!this.#open || !this.#db || !this.#reader) throw new EvolutionError('HOME_CLOSED', {})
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

  /** Synchronous read-only snapshot; never takes HomeLock. */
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
        // ignore
      }
      throw e
    }
  }

  /** Read-only precheck; no lock/sync/write and not authoritative (24 E1). */
  validatePlan(plan: TxPlan, phase: PlanPhase = 'plan'): { ok: boolean; issues: Array<{ code: string; params?: Record<string, unknown>; message?: string }> } {
    try {
      const normalized = validatePlanShape(plan)
      const handler = this.#handlers.get(normalized.kind)
      if (!handler) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: normalized.kind })
      handler.validate(normalized, { reader: this.#requireReader(), now: this.#now(), evidence: this.evidence, phase }, phase)
      return { ok: true, issues: [] }
    } catch (e) {
      if (isEvolutionError(e)) return { ok: false, issues: [{ code: e.code, params: e.params, message: e.message }] }
      return { ok: false, issues: [{ code: 'HOME_LOCK_FAILED', message: e instanceof Error ? e.message : String(e) }] }
    }
  }

  /** Auto apply: requiresApproval=false, pendingOnly!=true, registered non-reserved kind. */
  async apply(plan: TxPlan, opts: { runId?: string } = {}): Promise<TxReceipt> {
    const normalized = validatePlanShape(plan)
    if (normalized.policy.requiresApproval || normalized.policy.pendingOnly) {
      throw new EvolutionError('APPROVAL_REQUIRED', { kind: normalized.kind, requiresApproval: normalized.policy.requiresApproval })
    }
    if (!this.#handlers.has(normalized.kind)) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: normalized.kind })
    await this.#requireOpen()
    let captured: TxReceipt | undefined
    try {
      return await this.#lock.run(async () => {
        const rt = this.#rt()
        healDirty(rt)
        const touched = touchedPaths(normalized)
        assertNoTouchedDirty(rt, touched)
        const sync = runSync(rt, { paths: touched, mode: 'hash', fromPlan: true })
        for (const p of touched) if (sync.issues.some((i) => i.path === p)) throw new EvolutionError('EXTERNAL_UNRESOLVED', { path: p })
        const r = applyCore(rt, normalized, { phase: 'plan', proposalId: null, runId: opts.runId ?? null })
        captured = r
        return r
      })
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
    if (isReservedPlanKind(normalized.kind)) throw new EvolutionError('PLAN_INVALID', { reason: 'reserved-kind', kind: normalized.kind })
    if (!this.#handlers.has(normalized.kind)) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: normalized.kind })
    await this.#requireOpen()
    let captured: ProposalView | undefined
    try {
      return await this.#lock.run(async () => {
        const rt = this.#rt()
        healDirty(rt)
        const touched = touchedPaths(normalized)
        assertNoTouchedDirty(rt, touched)
        const sync = runSync(rt, { paths: touched, mode: 'hash', fromPlan: true })
        for (const p of touched) if (sync.issues.some((i) => i.path === p)) throw new EvolutionError('EXTERNAL_UNRESOLVED', { path: p })
        const v = proposeTx(rt, normalized)
        captured = v
        return v
      })
    } catch (e) {
      if (e instanceof LockReleaseError && captured) {
        this.#warnings.push(warning('LOCK_RELEASE_FAILED', e.params))
        return captured
      }
      throw e
    }
  }

  async decide(proposalId: string, action: 'approve' | 'reject' | 'cancel', actor: Actor, opts: DecideOptions = {}): Promise<ProposalView> {
    await this.#requireOpen()
    let captured: ProposalView | undefined
    try {
      return await this.#lock.run(async () => {
        const rt = this.#rt()
        healDirty(rt)
        const v = decideProposal(rt, proposalId, action, actor, opts)
        captured = v
        return v
      })
    } catch (e) {
      if (e instanceof LockReleaseError && captured) {
        this.#warnings.push(warning('LOCK_RELEASE_FAILED', e.params))
        return captured
      }
      throw e
    }
  }

  /** Commit-aware wrapper for non-apply lock users (R22): committed result survives a release failure with a warning. */
  async #locked<T>(fn: () => Promise<T>, opts: LockWaitOptions = {}): Promise<T> {
    try {
      return await this.#lock.run(fn, opts)
    } catch (e) {
      if (e instanceof LockReleaseError) {
        const result = (e as LockReleaseError & { result?: T }).result
        if (result !== undefined) {
          this.#warnings.push(warning('LOCK_RELEASE_FAILED', e.params))
          return result
        }
      }
      throw e
    }
  }

  async expireProposals(cutoffMs: number, actor: Actor = { type: 'system' }): Promise<{ expired: string[] }> {
    await this.#requireOpen()
    return this.#locked(async () => expireProposalsTx(this.#rt(), cutoffMs, actor))
  }

  async heal(): Promise<HealReport> {
    await this.#requireOpen()
    return this.#locked(async () => healDirty(this.#rt()))
  }

  async syncExternal(opts: SyncOptions = {}): Promise<SyncReport> {
    await this.#requireOpen()
    const waitMs = opts.waitMs ?? 15000
    const exec = () => this.#locked(async () => {
      const rt = this.#rt()
      healDirty(rt)
      return runSync(rt, opts)
    }, { waitMs })
    if (!opts.skipIfBusy) return exec()
    try {
      return await exec()
    } catch (e) {
      if ((e instanceof EvolutionError && e.code === 'HOME_BUSY') || e instanceof LockContentionError) {
        return { imported: [], deleted: [], repaired: [], issues: [], skipped: [], busy: true, rev: this.revision() }
      }
      throw e
    }
  }

  async rebuildMaterialized(opts: { mode?: 'missing' | 'force'; paths?: string[]; pruneUnknown?: boolean } = {}): Promise<RebuildReport> {
    await this.#requireOpen()
    return this.#locked(async () => rebuildMaterialized(this.#rt(), opts))
  }

  async backupTo(file: string): Promise<BackupReport> {
    await this.#requireOpen()
    return this.#locked(async () => backupTo(this.#rt(), file))
  }

  async gc(policy: RetentionPolicy = {}): Promise<GcReport> {
    await this.#requireOpen()
    return this.#locked(async () => gcHome(this.#rt(), policy))
  }

  /** Public B-tx state write (meta/usage/artifact/events; no ops/dirty); DCR-G1b-02. */
  async state(plan: StatePlan): Promise<StateReceipt> {
    await this.#requireOpen()
    return this.#locked(async () => applyState(this.#rt(), plan))
  }

  /** Latest content A rev (provider/search cache key; B writes do not advance it). */
  contentRevision(): number {
    return this.#requireReader().contentRevision()
  }
}
