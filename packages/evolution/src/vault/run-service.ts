/**
 * Vault-backed explicit run service for domain operations (curator/review/maintain/merge).
 * Runs are rows in the same `runs` table as Jobs; single-flight is (kind, key) among running rows,
 * timeout is the row's timeout_at, and lifecycle is recorded as run.started/run.finished events.
 */
import { EvolutionError } from '../shared/error.ts'
import type { Actor, RunRecord } from '../shared/model.ts'
import type { Vault } from './vault.ts'

export type VaultRunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted'
const TERMINAL: readonly string[] = ['succeeded', 'failed', 'cancelled', 'interrupted']

export interface VaultRunView {
  readonly runId: string
  readonly kind: string
  readonly key: string
  readonly status: VaultRunStatus
  readonly result: Record<string, unknown> | null
  readonly createdAt: number
  readonly updatedAt: number
  readonly timeoutAt: number | null
}

export interface VaultRunClaimInput {
  readonly kind: string
  readonly key: string
  readonly ttlMs: number
  readonly actor?: Actor
  readonly owner?: VaultRunOwner
}

export interface VaultRunOwner {
  readonly instanceId: string
  readonly pid: number
}

export interface VaultRunClaimResult {
  readonly claimed: boolean
  readonly busy?: boolean
  readonly runId?: string
  readonly activeRun?: VaultRunView
}

export interface VaultRunFinishResult {
  readonly runId: string
  readonly status: Exclude<VaultRunStatus, 'running'>
  readonly eventSeq: number
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function keyOf(record: RunRecord): string {
  return plain(record.input) && typeof record.input.runKey === 'string' ? record.input.runKey : ''
}

function ownerMatches(record: RunRecord, owner: VaultRunOwner): boolean {
  const input = plain(record.input) ? record.input : {}
  return input.ownerInstance === owner.instanceId && input.ownerPid === owner.pid
}

function toView(record: RunRecord): VaultRunView {
  return {
    runId: record.id,
    kind: record.kind,
    key: keyOf(record),
    status: record.status as VaultRunStatus,
    result: plain(record.result) ? record.result : null,
    createdAt: record.createdAt,
    updatedAt: record.finishedAt ?? record.createdAt,
    timeoutAt: record.timeoutAt ?? null,
  }
}

function eventSummary(runId: string, kind: string, status: string, result: Record<string, unknown> | null): Record<string, unknown> {
  const payload: Record<string, unknown> = { runId, kind, status }
  if (result !== null) {
    for (const key of ['txId', 'proposalId', 'reportId', 'error', 'command', 'progress', 'parentRunId']) {
      if (result[key] !== undefined) payload[key] = result[key]
    }
  }
  return payload
}

export class VaultRunService {
  readonly vault: Vault

  constructor(vault: Vault) {
    this.vault = vault
  }

  #validateClaim(input: VaultRunClaimInput): void {
    if (typeof input.kind !== 'string' || input.kind.length === 0 || input.kind.length > 80) throw new EvolutionError('INVALID_INPUT', { reason: 'run-kind' })
    if (typeof input.key !== 'string' || input.key.length === 0 || input.key.length > 256) throw new EvolutionError('INVALID_INPUT', { reason: 'run-key' })
    if (!Number.isFinite(input.ttlMs) || input.ttlMs <= 0) throw new EvolutionError('INVALID_INPUT', { reason: 'run-ttl' })
  }

  #expiredLocked(at: number): VaultRunView[] {
    const views: VaultRunView[] = []
    this.vault.db.runTransaction(() => {
      // Select and reap inside one IMMEDIATE write transaction. The guarded UPDATE re-checks status and expiry, so a row that
      // finished or renewed after any earlier read is never overwritten; only actually reaped rows get a view and run.finished.
      const candidates = this.vault.db.listRuns(1_000_000)
        .filter((record) => record.status === 'running' && record.timeoutAt !== undefined && record.timeoutAt < at)
      for (const record of candidates) {
        const next = this.vault.db.interruptRunIfExpired(record.id, at)
        if (next === null) continue
        this.vault.db.appendEvent('run.finished', { kind: 'system' }, eventSummary(next.id, next.kind, 'interrupted', null))
        views.push(toView(next))
      }
    })
    return views
  }

  async claim(input: VaultRunClaimInput): Promise<VaultRunClaimResult> {
    this.#validateClaim(input)
    return this.vault.withHomeLock(async () => {
      const now = this.vault.io.now()
      this.#expiredLocked(now)
      const active = this.vault.db.listRuns(1_000_000)
        .find((record) => record.kind === input.kind && record.status === 'running' && keyOf(record) === input.key)
      if (active !== undefined) return { claimed: false, busy: true, activeRun: toView(active) }
      const runId = `run_${this.vault.io.randomId().replaceAll('-', '').slice(0, 16)}`
      const actor = input.actor ?? { kind: 'system' }
      const record: RunRecord = {
        id: runId, kind: input.kind, status: 'running', actor, origin: 'system',
        timeoutAt: now + Math.floor(input.ttlMs),
        input: { runKey: input.key, ...(input.owner === undefined ? {} : { ownerInstance: input.owner.instanceId, ownerPid: input.owner.pid }) },
        createdAt: now,
      }
      this.vault.db.runTransaction(() => {
        this.vault.db.insertRun(record)
        this.vault.db.appendEvent('run.started', actor, { runId, kind: input.kind, key: input.key })
      })
      return { claimed: true, runId, activeRun: toView(record) }
    })
  }

  async heartbeat(runId: string, ttlMs: number, owner?: VaultRunOwner): Promise<boolean> {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new EvolutionError('INVALID_INPUT', { reason: 'run-ttl' })
    return this.vault.withHomeLock(async () => {
      const record = this.vault.db.getRun(runId)
      if (record === null || record.status !== 'running') return false
      if (owner !== undefined && !ownerMatches(record, owner)) throw new EvolutionError('RUN_NOT_OWNER', { runId })
      this.vault.db.updateRun(runId, { timeoutAt: this.vault.io.now() + Math.floor(ttlMs) })
      return true
    })
  }

  async finish(runId: string, status: Exclude<VaultRunStatus, 'running'>, result?: Record<string, unknown>, owner?: VaultRunOwner): Promise<VaultRunFinishResult> {
    if (!TERMINAL.includes(status)) throw new EvolutionError('INVALID_INPUT', { reason: 'run-status', status })
    return this.vault.withHomeLock(async () => {
      const record = this.vault.db.getRun(runId)
      if (record === null) throw new EvolutionError('NOT_FOUND', { runId })
      if (record.status !== 'running') throw new EvolutionError('INVALID_STATE', { runId, status: record.status })
      if (owner !== undefined && !ownerMatches(record, owner)) throw new EvolutionError('RUN_NOT_OWNER', { runId })
      const now = this.vault.io.now()
      let seq = 0
      this.vault.db.runTransaction(() => {
        const next = this.vault.db.updateRun(runId, { status, finishedAt: now, ...(result === undefined ? {} : { result }) })
        seq = this.vault.db.appendEvent('run.finished', { kind: 'system' }, eventSummary(runId, next.kind, status, result ?? null))
      })
      return { runId, status, eventSeq: seq }
    })
  }

  async takeoverExpired(now?: number): Promise<VaultRunView[]> {
    return this.vault.withHomeLock(async () => this.#expiredLocked(now ?? this.vault.io.now()))
  }

  get(runId: string): VaultRunView | null {
    const record = this.vault.db.getRun(runId)
    return record === null ? null : toView(record)
  }

  list(query: { readonly kind?: string; readonly key?: string; readonly status?: VaultRunStatus; readonly limit?: number } = {}): VaultRunView[] {
    const limit = Math.max(1, Math.min(5000, query.limit ?? 100))
    return this.vault.db.listRuns(1_000_000)
      .filter((record) => query.kind === undefined || record.kind === query.kind)
      .filter((record) => query.key === undefined || keyOf(record) === query.key)
      .filter((record) => query.status === undefined || record.status === query.status)
      .slice(0, limit)
      .map(toView)
  }
}
