/**
 * approve command: one pending row is atomically taken to fuse, then a new run executes
 * round2 with the persisted decision. A second approve loses at approvePending (not-pending).
 */
import { errorText, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { MergeDecision, MergeRow } from './contracts.ts'
import { approvePending } from './pending-actions.ts'
import type { StageEntry } from './domain/stage-aggregate.ts'
import { queueOf } from './domain/state.ts'
import { loadMergeState } from './state.ts'
import type { MergeRegistryPort, WithMergeRunResult } from './run-shell.ts'
import type { ScanRound2Outcome } from './scan-run.ts'
import { failure } from './domain/errors.ts'
import { executeRound2Run, stageApprovedRow } from './round2-execute.ts'

export interface ApprovePorts {
  stage?(row: MergeRow, decision: MergeDecision): Promise<{ readonly ok: true; readonly entry: StageEntry } | { readonly ok: false; readonly message: string }>
  round2(row: MergeRow, decision: MergeDecision, signal: AbortSignal, runId: string): Promise<ScanRound2Outcome>
}

export interface RunApproveCommandOptions {
  readonly io: EvolutionIoLike
  readonly fence?: { run<T>(body: () => Promise<T>): Promise<T> }
  readonly home: string
  readonly registry: MergeRegistryPort
  readonly ports: ApprovePorts
  readonly rowId: string
  readonly platformWrite: boolean
  readonly parentRunId?: string
  readonly detached?: boolean
  readonly pairTimeoutMinutes?: number
  readonly now: () => number
  /** The invocation carried no agent at all (E-305), as opposed to an agent with no parent run. */
  readonly agentless?: boolean
  readonly isOwnerActive?: (runId: string) => boolean | Promise<boolean>
  /**
   * SYS-G8-PRECHECK: the caller's one full-state snapshot. The approve body uses
   * it instead of loading the ledger a third time; the CAS in approvePending
   * still re-reads and version-checks inside its transaction.
   */
  readonly stateRows?: readonly MergeRow[]
}

export async function runApproveCommand(options: RunApproveCommandOptions): Promise<WithMergeRunResult> {
  let stateRows: readonly MergeRow[]
  if (options.stateRows !== undefined) {
    stateRows = options.stateRows
  } else {
    const loaded = await loadMergeState(options.io, options.home)
    if (!loaded.ok) return failure('approve', 'state-unavailable', '合并状态不可读，不能批准：' + (loaded.note ?? 'merge-state-needs-repair'), '先运行 /evolution merge doctor 修复状态后重试')
    stateRows = loaded.state.rows
  }
  const before = stateRows.find(item => item.id === options.rowId)
  if (before === undefined) return failure('approve', 'row-not-found', '找不到待批准行 ' + options.rowId, '运行 /evolution merge pending 查看当前待批准行')
  if (before.state !== 'pending') return failure('approve', 'row-not-pending', '该行当前状态是 ' + before.state + '，不能批准', '运行 /evolution merge status ' + before.id + ' 查看行状态', before.runId)
  // M1-04: refuse a decision-less row BEFORE the CAS to approved; the old order
  // approved it first and left it stuck there.
  if (before.decision === undefined) return failure('approve', 'row-invalid', '该待批准行没有持久化决策', '重新 pair 该技能对后再次批准', before.runId)
  const queueBefore = { verify: 0, pending: 0, fuse: 0, skipped: 0 }
  for (const item of stateRows) queueBefore[queueOf(item.state)] += 1
  if (options.agentless === true) return failure('approve', 'e-305', errorText('e-305-this-invocation-carries-no', { a1: 'approve' }), '在 GUI 或 CLI 的会话里运行 /evolution merge approve ' + before.id)
  const parentRunId = options.parentRunId ?? before.runId
  if (parentRunId === undefined) return failure('approve', 'merge-parent-required', '缺 parent run id（E-305 提示：该行可能由无会话调用创建，或父 run 已丢失）', '在 agent 会话中执行 /evolution merge approve ' + before.id, before.runId)
  const taken = await approvePending(options.io, options.home, options.now, options.rowId, options.fence)
  if (!taken.ok) return failure('approve', 'approve-' + taken.reason, taken.message, '重试；若行状态已变化，运行 /evolution merge status ' + options.rowId, before.runId)
  let row = taken.row
  const decision = row.decision
  if (decision === undefined) return failure('approve', 'row-invalid', '该待批准行没有持久化决策', '重新 pair 该技能对后再次批准', row.runId)
  if (options.ports.stage !== undefined) {
    const staged = await stageApprovedRow({
      io: options.io, home: options.home, ...(options.fence === undefined ? {} : { fence: options.fence }),
      row, decision, stage: options.ports.stage, command: 'approve',
      failure: (code, message, next, runId) => failure('approve', code, message, next, runId),
    })
    if (!staged.ok) return staged.result
    row = staged.row
  }
  return await executeRound2Run({
    io: options.io,
    home: options.home,
    ...(options.fence === undefined ? {} : { fence: options.fence }),
    registry: options.registry,
    command: 'approve',
    approval: { platformWrite: options.platformWrite, mergeApproval: true },
    row,
    decision,
    parentRunId,
    now: options.now,
    ...(options.detached === true ? { detached: true } : {}),
    queueBefore,
    round2: (signal, runId) => options.ports.round2(row, decision, signal, runId),
    ...(options.isOwnerActive === undefined ? {} : { isOwnerActive: options.isOwnerActive }),
  })
}
