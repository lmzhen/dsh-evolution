/** Legacy HomeKernel.run surface over the E2 Vault runs table (build-time façade). */
import { EvolutionError as LegacyError } from '../shared/errors.ts'
import type { RunRecord } from '../shared/model.ts'
import type { Vault } from '../vault/vault.ts'
import { VaultRunService, type VaultRunView } from '../vault/run-service.ts'

export type LegacyRunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted'

export interface LegacyRunRecord {
  readonly runId: string
  readonly kind: string
  readonly key: string
  readonly ownerInstance: string
  readonly ownerPid: number
  readonly status: LegacyRunStatus
  readonly leaseExpiresAt: number
  readonly stageDir: string | null
  readonly result: Record<string, unknown> | null
  readonly createdAt: number
  readonly updatedAt: number
}

export interface LegacyRunClaimInput {
  readonly kind: string
  readonly key: string
  readonly owner: { readonly instanceId: string; readonly pid: number }
  readonly ttlMs: number
  readonly stage?: boolean
}

export interface LegacyRunFinishResult {
  readonly runId: string
  readonly status: Exclude<LegacyRunStatus, 'running'>
  readonly txId: string
  readonly rev: number
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function statusOf(value: string): LegacyRunStatus {
  if (value === 'completed') return 'succeeded'
  if (value === 'aborted') return 'interrupted'
  if (value === 'running' || value === 'succeeded' || value === 'failed' || value === 'cancelled' || value === 'interrupted') return value
  return 'failed'
}

export function mapVaultRun(record: RunRecord): LegacyRunRecord {
  const input = plain(record.input) ? record.input : {}
  const key = typeof input.runKey === 'string' ? input.runKey : typeof input.key === 'string' ? input.key : ''
  const ownerInstance = typeof input.ownerInstance === 'string' ? input.ownerInstance : record.actor.id ?? 'system'
  const ownerPid = typeof input.ownerPid === 'number' ? input.ownerPid : 0
  return {
    runId: record.id, kind: record.kind, key, ownerInstance, ownerPid,
    status: statusOf(record.status), leaseExpiresAt: record.timeoutAt ?? 0,
    stageDir: typeof input.stageDir === 'string' ? input.stageDir : null,
    result: plain(record.result) ? record.result : null,
    createdAt: record.createdAt, updatedAt: record.finishedAt ?? record.createdAt,
  }
}

export function listLegacyRuns(vault: Vault, query: { kind?: string; key?: string; status?: string; limit?: number } = {}): LegacyRunRecord[] {
  const rows = vault.db.listRuns(1_000_000).map(mapVaultRun)
  return rows
    .filter((row) => query.kind === undefined || row.kind === query.kind)
    .filter((row) => query.key === undefined || row.key === query.key)
    .filter((row) => query.status === undefined || row.status === query.status)
    .sort((a, b) => b.createdAt - a.createdAt || b.runId.localeCompare(a.runId))
    .slice(0, Math.max(1, Math.min(500, query.limit ?? 100)))
}

export function getLegacyRun(vault: Vault, runId: string): LegacyRunRecord | null {
  const record = vault.db.getRun(runId)
  return record === null ? null : mapVaultRun(record)
}

function fromView(vault: Vault, view: VaultRunView): LegacyRunRecord | null {
  return getLegacyRun(vault, view.runId)
}

export class LegacyVaultRun {
  readonly #vault: Vault
  readonly #runs: VaultRunService

  constructor(vault: Vault) {
    this.#vault = vault
    this.#runs = new VaultRunService(vault)
  }

  async claim(input: LegacyRunClaimInput): Promise<{ claimed: boolean; busy?: boolean; runId?: string; stageDir?: string; activeRun?: LegacyRunRecord }> {
    const result = await this.#runs.claim({ kind: input.kind, key: input.key, ttlMs: input.ttlMs, actor: { kind: 'system' } })
    if (result.claimed && result.runId !== undefined) {
      await this.#vault.withHomeLock(async () => {
        this.#vault.db.updateRun(result.runId!, { input: { runKey: input.key, ownerInstance: input.owner.instanceId, ownerPid: input.owner.pid } })
      })
      const activeRun = getLegacyRun(this.#vault, result.runId)
      return { claimed: true, runId: result.runId, ...(activeRun === null ? {} : { activeRun }) }
    }
    const activeRun = result.activeRun === undefined ? null : fromView(this.#vault, result.activeRun)
    return { claimed: false, busy: true, ...(activeRun === null ? {} : { activeRun }) }
  }

  async finish(runId: string, _owner: { instanceId: string; pid: number }, status: Exclude<LegacyRunStatus, 'running'>, result?: Record<string, unknown>): Promise<LegacyRunFinishResult> {
    if (!['succeeded', 'failed', 'cancelled', 'interrupted'].includes(status)) throw new LegacyError('PLAN_INVALID', { reason: 'run-status', status })
    const current = getLegacyRun(this.#vault, runId)
    if (current === null) throw new LegacyError('RUN_NOT_FOUND', { runId })
    if (current.ownerInstance !== _owner.instanceId || current.ownerPid !== _owner.pid) throw new LegacyError('RUN_NOT_OWNER', { runId, owner: _owner })
    if (current.status !== 'running') throw new LegacyError('RUN_NOT_ACTIVE', { runId, status: current.status })
    await this.#runs.finish(runId, status, result)
    return { runId, status, txId: runId, rev: this.#vault.headSeq() }
  }

  async heartbeat(runId: string, _owner: { instanceId: string; pid: number }, ttlMs: number): Promise<boolean> {
    return this.#runs.heartbeat(runId, ttlMs)
  }

  async takeoverExpired(now?: number): Promise<LegacyRunRecord[]> {
    const expired = await this.#runs.takeoverExpired(now)
    return expired.map((view) => fromView(this.#vault, view)).filter((row): row is LegacyRunRecord => row !== null)
  }

  get(runId: string): LegacyRunRecord | null { return getLegacyRun(this.#vault, runId) }
  list(query: { kind?: string; key?: string; status?: string; limit?: number } = {}): LegacyRunRecord[] { return listLegacyRuns(this.#vault, query) }
}
