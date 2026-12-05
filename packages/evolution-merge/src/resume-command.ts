/**
 * resume command: verify rows re-enter round1; fuse rows re-enter round2 with the persisted
 * decision. pending/skipped rows are not resumable.
 */
import { errorText, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { loadMergeState } from './state.ts'
import { runScanCommand } from './scan-command.ts'
import type { MergeRegistryPort, WithMergeRunResult } from './run-shell.ts'
import type { ScanPorts, ScanRound2Outcome } from './scan-run.ts'
import type { MergeDecision, MergeRow } from './contracts.ts'
import type { SkillCard } from './skill-card.ts'
import { withDecisionRevisions } from './revision.ts'
import { queueOf } from './domain/state.ts'
import { failure } from './domain/errors.ts'
import { executeRound2Run, stageApprovedRow } from './round2-execute.ts'

export interface RunResumeCommandOptions {
  readonly io: EvolutionIoLike
  readonly fence?: { run<T>(body: () => Promise<T>): Promise<T> }
  readonly home: string
  readonly registry: MergeRegistryPort
  readonly ports: ScanPorts
  /** Per-run ports for the verify branch (staging needs the new runId). */
  readonly makePorts?: (runId: string) => ScanPorts
  /** Optional new-child authoring port (approve-after-pending path). */
  readonly round2WithRun?: (row: MergeRow, decision: MergeDecision, signal: AbortSignal, runId: string) => Promise<ScanRound2Outcome>
  readonly rowId: string
  readonly platformWrite: boolean
  readonly approval: boolean
  /** Current cards, used to re-anchor the persisted decision at resume time. */
  readonly cards?: readonly SkillCard[]
  readonly parentRunId?: string
  readonly detached?: boolean
  readonly pairTimeoutMinutes?: number
  readonly timeoutMinutes?: number
  readonly now: () => number
  readonly isOwnerActive?: (runId: string) => boolean | Promise<boolean>
  /** The invocation carried no agent at all (E-305), as opposed to an agent with no parent run. */
  readonly agentless?: boolean
}

export async function runResumeCommand(options: RunResumeCommandOptions): Promise<WithMergeRunResult> {
  const loaded = await loadMergeState(options.io, options.home)
  if (!loaded.ok) return failure('resume', 'state-unavailable', '合并状态不可读，不能恢复：' + (loaded.note ?? 'merge-state-needs-repair'), '先运行 /evolution merge doctor 修复状态后重试')
  let row = loaded.state.rows.find(item => item.id === options.rowId)
  const queueBefore = { verify: 0, pending: 0, fuse: 0, skipped: 0 }
  for (const item of loaded.state.rows) queueBefore[queueOf(item.state)] += 1
  if (row === undefined) return failure('resume', 'row-not-found', '找不到可恢复行 ' + options.rowId, '运行 /evolution merge candidates 查看可恢复行')
  const selected = row
  if (selected.state === 'verify') {
    if (row.runId !== undefined && (await options.isOwnerActive?.(row.runId)) === true) {
      return failure('resume', 'run-owns-row', '该 verify 行仍由运行中的 run 持有：' + row.runId, '等待该 run 结束，或运行 /evolution merge cancel ' + row.runId, row.runId)
    }
    return await runScanCommand({
      io: options.io, home: options.home, registry: options.registry, ...(options.fence === undefined ? {} : { fence: options.fence }),
      approval: options.approval, platformWrite: options.platformWrite, now: options.now,
      ...(options.detached === true ? { detached: true } : {}),
      ...(options.makePorts === undefined
        ? { ports: { ...options.ports, screening: () => Promise.resolve([{ a: selected.a, b: selected.b }]) } }
        : {
          makePorts: (runId) => {
            const makePorts = options.makePorts
            if (makePorts === undefined) throw new Error('resume makePorts disappeared')
            return { ...makePorts(runId), screening: () => Promise.resolve([{ a: selected.a, b: selected.b }]) }
          },
        }),
      ...(options.timeoutMinutes === undefined ? {} : { timeoutMinutes: options.timeoutMinutes }),
      ...(options.isOwnerActive === undefined ? {} : { isOwnerActive: options.isOwnerActive }),
    })
  }
  if (row.state !== 'fuse' && row.state !== 'approved') return failure('resume', 'row-not-resumable', '该行状态是 ' + row.state + '，不可恢复', '只有 approved/fuse 行可恢复；运行 /evolution merge status 查看队列', row.runId)
  if (row.runId !== undefined && (await options.isOwnerActive?.(row.runId)) === true) {
    return failure('resume', 'run-owns-row', '该 fuse 行仍由运行中的 run 持有：' + row.runId, '等待该 run 结束，或运行 /evolution merge cancel ' + row.runId, row.runId)
  }
  if (options.agentless === true) return failure('resume', 'e-305', errorText('e-305-this-invocation-carries-no', { a1: 'resume' }), '在 GUI 或 CLI 的会话里运行 /evolution merge resume --retry ' + row.id)
  const parentRunId = options.parentRunId ?? row.runId
  if (parentRunId === undefined) return failure('resume', 'merge-parent-required', '缺 parent run id（E-305 提示：该行可能由无会话调用创建，或父 run 已丢失）', '在 agent 会话中执行 /evolution merge resume --retry ' + row.id, row.runId)
  const decision = selected.decision
  if (decision === undefined) return failure('resume', 'row-invalid', '该 fuse 行没有持久化决策', '重新 pair 该技能对后再次恢复', row.runId)
  // A resumed decision must carry the revisions the commit will CAS against.
  // Legacy rows without them are refused rather than committing unanchored.
  const anchored = options.cards === undefined ? decision : withDecisionRevisions(decision, options.cards, selected.a, selected.b)
  if (anchored.targetRevisionRef === undefined || anchored.sourceRevisionRef === undefined) {
    return failure('resume', 'revisions-missing', '该行的决策没有目标/源 revision 锚，不能安全恢复', '重新 pair 该技能对后再恢复', row.runId)
  }
  const stagePort = options.ports.stage?.bind(options.ports)
  if (selected.state === 'approved' && stagePort !== undefined) {
    const staged = await stageApprovedRow({
      io: options.io, home: options.home, ...(options.fence === undefined ? {} : { fence: options.fence }),
      row: selected, decision: anchored, stage: (stage, progress) => stagePort(stage, progress), command: 'resume',
      failure: (code, message, next, runId) => failure('resume', code, message, next, runId),
    })
    if (!staged.ok) return staged.result
    row = staged.row
  }
  return await executeRound2Run({
    io: options.io, home: options.home, ...(options.fence === undefined ? {} : { fence: options.fence }),
    registry: options.registry,
    command: 'resume',
    approval: { platformWrite: options.platformWrite, mergeApproval: options.approval },
    row,
    decision: anchored,
    parentRunId,
    now: options.now,
    ...(options.detached === true ? { detached: true } : {}),
    queueBefore,
    round2: (signal, runId) => options.round2WithRun === undefined
      ? options.ports.round2(row, decision, signal)
      : options.round2WithRun(row, decision, signal, runId),
    ...(options.isOwnerActive === undefined ? {} : { isOwnerActive: options.isOwnerActive }),
  })
}
