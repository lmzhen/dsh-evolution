import type { Origin } from '../shared/model.ts'
import { EvolutionError } from '../shared/error.ts'
import type { JobName, JobRun, RunStatus, RunStore } from '../jobs/types.ts'
import type { Vault } from './vault.ts'

const JOB_NAMES = new Set<JobName>(['review.deep', 'merge.author', 'curator.nominate'])
const RUN_STATUSES = new Set<RunStatus>(['running', 'completed', 'failed', 'aborted'])

function fromRecord(record: import('../shared/model.ts').RunRecord): JobRun | null {
  if (!JOB_NAMES.has(record.kind as JobName)) return null
  if (!RUN_STATUSES.has(record.status as RunStatus)) return null
  if (record.origin === undefined || record.sessionId === undefined || record.timeoutAt === undefined) return null
  if (record.trigger !== 'session-command') return null
  return {
    id: record.id, kind: record.kind as JobName, status: record.status as RunStatus,
    actor: record.actor, origin: record.origin as Origin, trigger: 'session-command',
    sessionId: record.sessionId,
    ...(record.childSessionId === undefined ? {} : { childSessionId: record.childSessionId }),
    input: record.input,
    ...(record.result === undefined ? {} : { result: record.result }),
    ...(record.proposalIds === undefined ? {} : { proposalIds: record.proposalIds }),
    createdAt: record.createdAt, timeoutAt: record.timeoutAt,
    ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
    ...(record.error === undefined ? {} : { error: record.error as NonNullable<JobRun['error']> }),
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

  update(id: string, patch: Partial<JobRun>): void {
    const current = this.get(id)
    if (current === null) throw new EvolutionError('NOT_FOUND', { runId: id })
    this.vault.db.updateRun(id, toRecord({ ...current, ...patch }))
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
