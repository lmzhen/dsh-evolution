/**
 * The approve/resume shared execution body (M1-06).
 *
 * Both commands take an approved/fuse row through the SAME staging CAS and the
 * SAME round-2 run shell; only the command name, parent-run rule and port set
 * differ. Keeping the body here means a change to the stage transition or the
 * outcome record cannot drift between the two entry points.
 */
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { MergeDecision, MergeRow } from './contracts.ts'
import { pairLedger } from './domain/pair-ledger.ts'
import { presentStage, type StageEntry } from './domain/stage-aggregate.ts'
import { legacyViewOf } from './domain/row-v4.ts'
import type { ScanRound2Outcome } from './scan-run.ts'
import { recordRound2Outcome } from './round2-outcome.ts'
import { attachRunToRow } from './domain/row-run.ts'
import { withMergeRun, type MergeRegistryPort, type WithMergeRunResult } from './run-shell.ts'

type Fence = { run<T>(body: () => Promise<T>): Promise<T> }

export interface StageApprovedRowOptions {
  readonly io: EvolutionIoLike
  readonly home: string
  readonly fence?: Fence
  readonly row: MergeRow
  readonly decision: MergeDecision
  readonly stage: (row: MergeRow, decision: MergeDecision) => Promise<{ readonly ok: true; readonly entry: StageEntry } | { readonly ok: false; readonly message: string }>
  readonly command: string
  readonly failure: (code: string, message: string, next: string, runId?: string) => WithMergeRunResult
}

/** Run the one stage → transition('staged') → present CAS. */
export async function stageApprovedRow(options: StageApprovedRowOptions): Promise<{ readonly ok: true; readonly row: MergeRow } | { readonly ok: false; readonly result: WithMergeRunResult }> {
  const staged = await options.stage(options.row, options.decision)
  if (!staged.ok) return { ok: false, result: options.failure('stage-failed', staged.message, '检查暂存目录后重试；不影响已记录的决策', options.row.runId) }
  const fused = await pairLedger(options.io, options.home, options.fence).transact(tx => {
    const current = tx.rows().find(item => item.id === options.row.id)
    if (current === undefined) return null
    const moved = tx.transition(options.row.id, { type: 'staged', stagingRef: staged.entry.ref, stagingExpiresAt: staged.entry.expiresAt }, current.version)
    return moved.ok && moved.row !== null ? legacyViewOf(moved.row) : null
  })
  if (fused === null) return { ok: false, result: options.failure('row-changed', '行在暂存完成前被并发修改：' + options.row.id, '运行 /evolution merge status ' + options.row.id + ' 后重试', options.row.runId) }
  await presentStage(options.io, options.home, staged.entry)
  return { ok: true, row: fused }
}

export interface ExecuteRound2Options {
  readonly io: EvolutionIoLike
  readonly home: string
  readonly fence?: Fence
  readonly registry: MergeRegistryPort
  readonly command: 'approve' | 'resume'
  readonly approval: { readonly platformWrite: boolean; readonly mergeApproval: boolean }
  readonly row: MergeRow
  readonly decision: MergeDecision
  readonly parentRunId: string
  readonly now: () => number
  readonly detached?: boolean
  readonly queueBefore: { verify: number; pending: number; fuse: number; skipped: number }
  readonly round2: (signal: AbortSignal, runId: string) => Promise<ScanRound2Outcome>
  readonly isOwnerActive?: (runId: string) => boolean | Promise<boolean>
}

/** One round-2 run shell shared by approve and resume. */
export async function executeRound2Run(options: ExecuteRound2Options): Promise<WithMergeRunResult> {
  const row = options.row
  return await withMergeRun({
    io: options.io,
    home: options.home,
    registry: options.registry,
    ...(options.fence === undefined ? {} : { fence: options.fence }),
    command: options.command,
    approval: options.approval,
    pairKey: row.pairKey,
    ...(row.stagingRef === undefined ? {} : { stagingRef: row.stagingRef }),
    parentRunId: options.parentRunId,
    now: options.now,
    ...(options.detached === true ? { detached: true } : {}),
    async body(ctx) {
      await attachRunToRow(options.io, options.home, row.id, ctx.runId, options.isOwnerActive, options.fence)
      await ctx.stage('author', { done: 0, total: 1 })
      let outcome: ScanRound2Outcome
      try {
        outcome = await options.round2(ctx.signal, ctx.runId)
      } catch (error) {
        outcome = { kind: 'failed', failure: { stage: 'author', code: 'merge-failed', message: error instanceof Error ? error.message : String(error), retryable: true, retryFrom: 'agent2' } }
      }
      const record = await recordRound2Outcome(options.io, options.home, options.now, row, outcome, true, options.fence)
      const totals: { merged: number; kept: number; pending: number; failed: number } = record.merged
        ? { merged: 1, kept: 0, pending: 0, failed: 0 }
        : { merged: 0, kept: 0, pending: 0, failed: 1 }
      return {
        scope: { candidatePairs: 1, queueBefore: options.queueBefore },
        notes: [],
        stopReason: record.merged ? 'completed' : 'failed',
        pairs: [record.pair],
        totals,
        ...(record.finalize === undefined ? {} : { finalize: record.finalize }),
      }
    },
  })
}
