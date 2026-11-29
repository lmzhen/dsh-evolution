/**
 * Merge domain: run/final-state/report in ONE transaction. No runs.json, no
 * separate report file/digest write, no per-run file locks.
 */

import { randomUUID } from 'node:crypto'
import {
  StoreConflictError,
  StoreFailure,
  type BlobRef,
  type CommitId,
  type DomainCodec,
  type StoreKernel,
  type Tx,
} from '../../kernel/index.ts'

export type MergeRunKind = 'scan' | 'pair' | 'resume'
export type MergeRunState = 'running' | 'succeeded' | 'failed' | 'cancelled'
export type MergeStage = 'screening' | 'decide' | 'author' | 'staging' | 'verify' | 'commit'
export type MergeQueueState = 'pending' | 'merge' | 'keep' | 'failed'

export interface MergeProgress {
  readonly done: number
  readonly total: number
}

export interface MergeRunRecord {
  readonly schemaVersion: 1
  readonly id: string
  readonly kind: MergeRunKind
  readonly state: MergeRunState
  readonly stage: MergeStage
  readonly progress: MergeProgress
  readonly startedAt: string
  readonly endedAt?: string
  readonly stopReason?: string
  readonly resultRef?: string
}

export interface MergeTotals {
  readonly merged: number
  readonly kept: number
  readonly pending: number
  readonly failed: number
}

export interface MergeReportRecord {
  readonly schemaVersion: 1
  readonly runId: string
  readonly createdAt: string
  readonly totals: MergeTotals
  readonly body: BlobRef
}

export interface MergeQueueEntry {
  readonly schemaVersion: 1
  readonly id: string
  readonly pairKey: string
  readonly names: readonly [string, string]
  readonly state: MergeQueueState
  readonly attempts: number
  readonly updatedAt: string
  readonly lastError?: string
}

const RUN_PREFIX = 'run/'
const REPORT_PREFIX = 'report/'
const QUEUE_PREFIX = 'queue/'

const runCodec: DomainCodec<MergeRunRecord> = {
  id: 'merge',
  version: 1,
  encode: value => value,
  decode: raw => raw as MergeRunRecord,
}

const reportCodec: DomainCodec<MergeReportRecord> = {
  id: 'merge',
  version: 1,
  encode: value => value,
  decode: raw => raw as MergeReportRecord,
  referencedBlobs: value => (value.body === undefined ? [] : [value.body]),
}

const queueCodec: DomainCodec<MergeQueueEntry> = {
  id: 'merge',
  version: 1,
  encode: value => value,
  decode: raw => raw as MergeQueueEntry,
}

function runKey(id: string): string { return `${RUN_PREFIX}${id}` }
function reportKey(id: string): string { return `${REPORT_PREFIX}${id}` }
function queueKey(id: string): string { return `${QUEUE_PREFIX}${id}` }

function requireRunId(id: string): string {
  if (typeof id !== 'string' || id.length === 0 || id.includes('/') || id.includes('\\')) {
    throw new StoreFailure('store-invalid-value', 'user', `invalid merge run id: ${id}`)
  }
  return id
}

function requireProgress(progress: MergeProgress): MergeProgress {
  if (!Number.isSafeInteger(progress.done) || !Number.isSafeInteger(progress.total) || progress.done < 0 || progress.total < 0) {
    throw new StoreFailure('store-invalid-value', 'user', 'merge progress must be non-negative integers')
  }
  return progress
}

function requireTotals(totals: MergeTotals): MergeTotals {
  for (const value of Object.values(totals)) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new StoreFailure('store-invalid-value', 'user', 'merge totals must be non-negative integers')
    }
  }
  return totals
}

export interface MergeWriteOptions {
  readonly opId: string
  readonly expectedHead?: CommitId
}

export interface FinishRunInput {
  readonly state: 'succeeded' | 'failed' | 'cancelled'
  readonly stopReason?: string
  readonly totals?: MergeTotals
  readonly body?: unknown
  readonly stage?: MergeStage
}

export interface ImportRunInput {
  readonly id: string
  readonly kind: MergeRunKind
  readonly state: MergeRunState
  readonly stage: MergeStage
  readonly progress?: MergeProgress
  readonly startedAt: string
  readonly endedAt?: string
  readonly stopReason?: string
  readonly totals?: MergeTotals
  readonly body?: unknown
}

export interface ImportQueueInput {
  readonly id: string
  readonly pairKey: string
  readonly names: readonly [string, string]
  readonly state: MergeQueueState
  readonly attempts: number
  readonly updatedAt: string
  readonly lastError?: string
}

export class MergeService {
  private readonly kernel: StoreKernel
  private readonly now: () => number
  private readonly newId: () => string

  constructor(kernel: StoreKernel, options: { readonly now?: () => number; readonly newId?: () => string } = {}) {
    this.kernel = kernel
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
    kernel.registerCodec(runCodec)
    kernel.registerCodec(reportCodec)
    kernel.registerCodec(queueCodec)
  }

  async startRun(input: { readonly kind: MergeRunKind; readonly stage?: MergeStage }, options: MergeWriteOptions): Promise<MergeRunRecord> {
    const id = this.newId()
    requireRunId(id)
    const startedAt = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'startRun'), tx => {
      const record: MergeRunRecord = {
        schemaVersion: 1,
        id,
        kind: input.kind,
        state: 'running',
        stage: input.stage ?? 'screening',
        progress: { done: 0, total: 0 },
        startedAt,
      }
      tx.put(runCodec, runKey(id), record)
      return record
    })
  }

  /**
   * Import one historical run and optional report in a single commit. Existing
   * ids are returned unchanged, so re-running a migration is idempotent.
   */
  async importRun(input: ImportRunInput, options: MergeWriteOptions): Promise<MergeRunRecord> {
    requireRunId(input.id)
    const progress = requireProgress(input.progress ?? { done: 0, total: 0 })
    return await this.kernel.transact(this.spec(options, 'importRun'), tx => {
      const existing = tx.get(runCodec, runKey(input.id))
      if (existing !== undefined) return existing
      let resultRef: string | undefined
      if (input.body !== undefined || input.totals !== undefined) {
        const totals = requireTotals(input.totals ?? { merged: 0, kept: 0, pending: 0, failed: 0 })
        const body = tx.blob(new TextEncoder().encode(JSON.stringify(input.body ?? { totals })))
        const report: MergeReportRecord = {
          schemaVersion: 1,
          runId: input.id,
          createdAt: input.endedAt ?? input.startedAt,
          totals,
          body,
        }
        tx.put(reportCodec, reportKey(input.id), report)
        resultRef = reportKey(input.id)
      }
      const record: MergeRunRecord = {
        schemaVersion: 1,
        id: input.id,
        kind: input.kind,
        state: input.state,
        stage: input.stage,
        progress,
        startedAt: input.startedAt,
        ...(input.endedAt === undefined ? {} : { endedAt: input.endedAt }),
        ...(input.stopReason === undefined ? {} : { stopReason: input.stopReason }),
        ...(resultRef === undefined ? {} : { resultRef }),
      }
      tx.put(runCodec, runKey(input.id), record)
      return record
    })
  }

  async progress(id: string, progress: MergeProgress, stage: MergeStage, options: MergeWriteOptions): Promise<MergeRunRecord> {
    requireRunId(id)
    requireProgress(progress)
    return await this.kernel.transact(this.spec(options, 'progress'), tx => {
      const current = this.requireRunning(tx, id)
      const next: MergeRunRecord = { ...current, progress, stage }
      tx.put(runCodec, runKey(id), next)
      return next
    })
  }

  async finish(id: string, input: FinishRunInput, options: MergeWriteOptions): Promise<MergeRunRecord> {
    requireRunId(id)
    const endedAt = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'finish'), tx => {
      const current = this.requireRunning(tx, id)
      let resultRef: string | undefined
      if (input.body !== undefined || input.totals !== undefined) {
        const totals = requireTotals(input.totals ?? { merged: 0, kept: 0, pending: 0, failed: 0 })
        const body = tx.blob(new TextEncoder().encode(JSON.stringify(input.body ?? { totals })))
        const report: MergeReportRecord = {
          schemaVersion: 1,
          runId: id,
          createdAt: endedAt,
          totals,
          body,
        }
        tx.put(reportCodec, reportKey(id), report)
        resultRef = reportKey(id)
      }
      const next: MergeRunRecord = {
        ...current,
        state: input.state,
        stage: input.stage ?? current.stage,
        endedAt,
        ...(input.stopReason === undefined ? {} : { stopReason: input.stopReason }),
        ...(resultRef === undefined ? {} : { resultRef }),
      }
      tx.put(runCodec, runKey(id), next)
      return next
    })
  }

  async cancel(id: string, reason: string, options: MergeWriteOptions): Promise<MergeRunRecord> {
    return await this.finish(id, { state: 'cancelled', stopReason: reason }, options)
  }

  async get(id: string): Promise<MergeRunRecord | undefined> {
    requireRunId(id)
    return (await this.kernel.snapshot()).query(runCodec, runKey(id))
  }

  /** Mark every non-terminal run as failed after recovery. */
  async interruptRunning(options: { readonly opId?: string } = {}): Promise<number> {
    const snapshot = await this.kernel.snapshot()
    const running = snapshot.keys(runCodec)
      .map(key => snapshot.query(runCodec, key))
      .filter((run): run is MergeRunRecord => run !== undefined && run.state === 'running')
    if (running.length === 0) return 0
    const endedAt = this.timestamp()
    return await this.kernel.transact(this.spec({ opId: options.opId ?? `converge:merge:interrupt-running:${this.newId()}` }, 'interruptRunning'), tx => {
      let count = 0
      for (const run of running) {
        tx.put(runCodec, runKey(run.id), {
          ...run,
          state: 'failed',
          endedAt,
          stopReason: 'interrupted during converge',
        })
        count += 1
      }
      return count
    })
  }

  async latest(): Promise<MergeRunRecord | undefined> {
    const records = await this.list()
    return records[0]
  }

  async list(): Promise<readonly MergeRunRecord[]> {
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(runCodec)
      .filter(key => key.startsWith(RUN_PREFIX))
      .map(key => snapshot.query(runCodec, key))
      .filter((record): record is MergeRunRecord => record !== undefined)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
  }

  async report(id: string): Promise<MergeReportRecord | undefined> {
    requireRunId(id)
    return (await this.kernel.snapshot()).query(reportCodec, reportKey(id))
  }

  async enqueue(input: {
    readonly id?: string
    readonly pairKey: string
    readonly names: readonly [string, string]
  }, options: MergeWriteOptions): Promise<MergeQueueEntry> {
    const id = input.id ?? this.newId()
    requireRunId(id)
    const pairKey = input.pairKey.trim()
    if (pairKey.length === 0) throw new StoreFailure('store-invalid-value', 'user', 'pairKey is required')
    if (!Array.isArray(input.names) || input.names.length !== 2 || input.names.some(name => typeof name !== 'string' || name.length === 0)) {
      throw new StoreFailure('store-invalid-value', 'user', 'names must contain two non-empty skill names')
    }
    const updatedAt = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'enqueue'), tx => {
      if (tx.get(queueCodec, queueKey(id)) !== undefined) throw new StoreConflictError(`merge queue entry already exists: ${id}`)
      const entry: MergeQueueEntry = {
        schemaVersion: 1,
        id,
        pairKey,
        names: [input.names[0], input.names[1]],
        state: 'pending',
        attempts: 0,
        updatedAt,
      }
      tx.put(queueCodec, queueKey(id), entry)
      return entry
    })
  }

  async importQueueEntry(input: ImportQueueInput, options: MergeWriteOptions): Promise<MergeQueueEntry> {
    requireRunId(input.id)
    return await this.kernel.transact(this.spec(options, 'importQueueEntry'), tx => {
      const existing = tx.get(queueCodec, queueKey(input.id))
      if (existing !== undefined) return existing
      const entry: MergeQueueEntry = {
        schemaVersion: 1,
        id: input.id,
        pairKey: input.pairKey,
        names: [input.names[0], input.names[1]],
        state: input.state,
        attempts: input.attempts,
        updatedAt: input.updatedAt,
        ...(input.lastError === undefined ? {} : { lastError: input.lastError }),
      }
      tx.put(queueCodec, queueKey(input.id), entry)
      return entry
    })
  }

  async queue(state?: MergeQueueState): Promise<readonly MergeQueueEntry[]> {
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(queueCodec)
      .filter(key => key.startsWith(QUEUE_PREFIX))
      .map(key => snapshot.query(queueCodec, key))
      .filter((entry): entry is MergeQueueEntry => entry !== undefined)
      .filter(entry => state === undefined || entry.state === state)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id))
  }

  async decide(id: string, state: Exclude<MergeQueueState, 'pending'>, options: MergeWriteOptions): Promise<MergeQueueEntry> {
    requireRunId(id)
    const updatedAt = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'decide'), tx => {
      const current = tx.get(queueCodec, queueKey(id))
      if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `merge queue entry not found: ${id}`)
      if (current.state === 'merge' || current.state === 'keep') {
        throw new StoreFailure('store-conflict', 'user', `merge queue entry ${id} is already ${current.state}`)
      }
      const next: MergeQueueEntry = { ...current, state, updatedAt }
      tx.put(queueCodec, queueKey(id), next)
      return next
    })
  }

  async failQueueEntry(id: string, error: string, options: MergeWriteOptions): Promise<MergeQueueEntry> {
    requireRunId(id)
    const updatedAt = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'failQueueEntry'), tx => {
      const current = tx.get(queueCodec, queueKey(id))
      if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `merge queue entry not found: ${id}`)
      if (current.state === 'merge' || current.state === 'keep') {
        throw new StoreFailure('store-conflict', 'user', `merge queue entry ${id} is already ${current.state}`)
      }
      const next: MergeQueueEntry = { ...current, state: 'failed', attempts: current.attempts + 1, lastError: error, updatedAt }
      tx.put(queueCodec, queueKey(id), next)
      return next
    })
  }

  async readReportBody(id: string): Promise<unknown> {
    const report = await this.report(id)
    if (report === undefined) throw new StoreFailure('store-invalid-value', 'user', `merge report not found: ${id}`)
    const bytes = await this.kernel.readBlob(report.body)
    return JSON.parse(new TextDecoder().decode(bytes))
  }

  private spec(options: MergeWriteOptions, action: string) {
    return {
      reads: ['merge'] as const,
      writes: ['merge'] as const,
      opId: options.opId,
      idempotencyKey: `merge.${action}:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }
  }

  private requireRunning(tx: Tx, id: string): MergeRunRecord {
    const current = tx.get(runCodec, runKey(id))
    if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `merge run not found: ${id}`)
    if (current.state !== 'running') {
      throw new StoreFailure('store-conflict', 'user', `merge run ${id} is already ${current.state}`)
    }
    return current
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString()
  }
}
