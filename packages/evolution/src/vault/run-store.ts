import type { Origin } from '../shared/model.ts'
import { EvolutionError } from '../shared/error.ts'
import type { JobName, JobRun, RunStatus, RunStore } from '../jobs/types.ts'
import type { Vault } from './vault.ts'

const JOB_NAMES = new Set<JobName>(['review.deep', 'merge.author', 'curator.nominate'])
const RUN_STATUSES = new Set<RunStatus>(['running', 'completed', 'failed', 'aborted'])

function fromRecord(record: import('../shared/model.ts').RunRecord): JobRun | null {
  if (!JOB_NAMES.has(record.kind as JobName)) return null
  // A Job row reaped by VaultRunService (takeoverExpired/claim marks it `interrupted`) is still a terminal Job run:
  // expose it as failed JOB_INTERRUPTED instead of making the row invisible to wait/list/get.
  const interrupted = record.status === 'interrupted'
  if (!interrupted && !RUN_STATUSES.has(record.status as RunStatus)) return null
  if (record.origin === undefined || record.sessionId === undefined || record.timeoutAt === undefined) return null
  if (record.trigger !== 'session-command') return null
  const error: JobRun['error'] = interrupted
    ? { code: 'JOB_INTERRUPTED', params: { kind: record.kind, reason: 'lease-expired' } }
    : record.error === undefined ? undefined : record.error as NonNullable<JobRun['error']>
  return {
    id: record.id, kind: record.kind as JobName, status: interrupted ? 'failed' : record.status as RunStatus,
    actor: record.actor, origin: record.origin as Origin, trigger: 'session-command',
    sessionId: record.sessionId,
    ...(record.childSessionId === undefined ? {} : { childSessionId: record.childSessionId }),
    input: record.input,
    ...(record.result === undefined ? {} : { result: record.result }),
    ...(record.proposalIds === undefined ? {} : { proposalIds: record.proposalIds }),
    createdAt: record.createdAt, timeoutAt: record.timeoutAt,
    ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
    ...(error === undefined ? {} : { error }),
  }
}

function toRecord(run: JobRun): import('../shared/model.ts').RunRecord {
  return {
    id: run.id, kind: run.kind, status: run.status, actor: run.actor, origin: run.origin,
    sessionId: run.sessionId, timeoutAt: run.timeoutAt, trigger: run.trigger,
    ...(run.childSessionId === undefined ? {} : { childSessionId: run.childSessionId }),
    input: run.input,
    ...(run.result === undefined ? {} : { result: run.result }),
    ...(run.proposalIds === undefined ? {} : { proposalIds: run.proposalIds }),
    createdAt: run.createdAt,
    ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
    ...(run.error === undefined ? {} : { error: run.error }),
  }
}

/** Vault-backed RunStore for live Jobs; other Run kinds in the same table are ignored. */
export class VaultRunStore implements RunStore {
  readonly vault: Vault

  constructor(vault: Vault) { this.vault = vault }

  insert(run: JobRun): void { this.vault.db.insertRun(toRecord(run)) }

  /**
   * Guarded lifecycle update: only a still-running row can be patched, and the read-check-write is one IMMEDIATE transaction.
   * A row already made terminal elsewhere (finish/reaper) is never rewritten (returns false); SQLite's write lock serializes
   * this against other connections' claim/finish/takeoverExpired transactions, so a late Job finish cannot overwrite `interrupted`.
   */
  update(id: string, patch: Partial<JobRun>): boolean {
    return this.vault.db.runTransaction(() => {
      const record = this.vault.db.getRun(id)
      if (record === null) return false
      const current = fromRecord(record)
      if (current === null || current.status !== 'running') return false
      this.vault.db.updateRun(id, toRecord({ ...current, ...patch }))
      return true
    })
  }

  /**
   * Renew the lease with one conditional UPDATE: it never rewrites status/result from a stale row snapshot, and SQLite's
   * write lock serializes it against another connection's finish/takeoverExpired (a terminal row no longer matches).
   */
  heartbeat(id: string, ttlMs: number): boolean {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new EvolutionError('INVALID_INPUT', { reason: 'run-ttl' })
    const result = this.vault.db.db.prepare("UPDATE runs SET timeout_at = ? WHERE id = ? AND status = 'running'").run(this.vault.io.now() + Math.floor(ttlMs), id)
    return result.changes > 0
  }

  get(id: string): JobRun | null {
    const record = this.vault.db.getRun(id)
    return record === null ? null : fromRecord(record)
  }

  list(limit = 100): JobRun[] {
    return this.vault.db.listRuns(limit).map(fromRecord).filter((run): run is JobRun => run !== null)
  }

  findRunningByChildSession(childSessionId: string): JobRun | null {
    const record = this.vault.db.findRunningRunByChildSession(childSessionId)
    return record === null ? null : fromRecord(record)
  }
}
