import type { ApprovalDecisionData, MergeDecisionResult, MutationAck, UndoData, WriteAck } from '../../shared/contract.ts'
import { defineCommand, isRecoverable, type CommandDef, type CommandOutcome } from '../core/commands.ts'
import { normalizeCuratorRun, CURATOR_SKIP_KEYS } from './curator.ts'

const all = (): 'all-data' => 'all-data'
const no = (): null => null

/** maintenance.run/facts: real route returns HTTP ok + data.ok=false for RUN_EXPIRED; skip/cancel/cooldown never report success or invalidate. */
export function maintenanceRunDef(mode: 'run' | 'facts'): CommandDef<{ readonly mode?: 'run' | 'facts' }, MutationAck> {
  return defineCommand({
    id: 'maintenance.' + mode,
    busyKey: () => mode,
    run: (api) => api.command('maintenance.run', mode === 'facts' ? { mode: 'facts' } : { mode: 'run' }),
    invalidate: all,
    failureInvalidate: (f) => isRecoverable(f.code) ? 'all-data' : null,
    outcome: (data): CommandOutcome => {
      const skipped = typeof data.skipped === 'string' ? data.skipped : undefined
      if (skipped === 'cancelled') return { status: 'neutral', noticeTone: 'info', noticeKey: '本次检查已取消。', invalidate: null }
      if (skipped === 'cooldown' || skipped === 'already-running') return { status: 'failed', code: 'RUN_SKIPPED', noticeTone: 'error', noticeKey: skipped === 'cooldown' ? '上次检查刚结束，稍等片刻再试。' : '已有检查在运行，请等它结束。', invalidate: null }
      if (data.ok === false) {
        const code = typeof data.code === 'string' ? data.code : undefined
        return { status: 'failed', ...(code === undefined ? {} : { code }), noticeTone: 'error', noticeKey: code === 'RUN_EXPIRED' ? '这次检查超时了，请稍后重试。' : '这次检查没有完成，请稍后重试。', invalidate: null }
      }
      return { status: 'ok', noticeTone: 'ok', noticeKey: mode === 'facts' ? '已重新检查当前事实。' : '已生成新的维护报告。', invalidate: mode === 'facts' ? ['maintenance', 'health', 'overview'] : 'all-data' }
    },
  })
}
export const maintenanceRun = maintenanceRunDef('run')
export const maintenanceFacts = maintenanceRunDef('facts')

export const curatorRunDef: CommandDef<{ readonly mode?: string }, MutationAck> = defineCommand({
  id: 'curator.run',
  run: (api, params) => api.command('curator.run', params),
  invalidate: all,
  failureInvalidate: all,
  outcome: (data): CommandOutcome => {
    const r = normalizeCuratorRun(data)
    if (r.skipped !== undefined) {
      const key: string = (CURATOR_SKIP_KEYS as Record<string, string>)[r.skipped] ?? '本次整理没有执行，请稍后再试。'
      return { status: 'neutral', noticeTone: 'info', noticeKey: key, invalidate: null }
    }
    if (r.failed.length > 0) return { status: 'partial', noticeTone: 'error', noticeKey: '本次整理部分完成，有技能没有处理成功；详情见结果。', invalidate: 'all-data' }
    if (r.llm?.status === 'skipped') return { status: 'ok', noticeTone: 'info', noticeKey: '已跳过模型步骤（白名单）', invalidate: 'all-data' }
    return { status: 'ok', noticeTone: 'ok', noticeKey: '本次整理已完成。', invalidate: 'all-data' }
  },
})

export const mergeDecisionDef: CommandDef<{ readonly rowId: string; readonly verb: 'approve' | 'reject'; readonly sessionId?: string }, MergeDecisionResult> = defineCommand({
  id: 'merge.decision',
  run: (api, params) => api.command('merge.decision', params),
  invalidate: all,
  failureInvalidate: all,
  outcome: (data): CommandOutcome => {
    if (data.ok === false) return { status: 'failed', ...(data.code === undefined ? {} : { code: data.code }), noticeTone: 'error', invalidate: 'all-data' }
    return { status: 'ok', invalidate: 'all-data' }
  },
})

const simple = <P, R>(id: string, run: (api: Parameters<CommandDef<P, R>['run']>[0], params: P) => Promise<Awaited<ReturnType<CommandDef<P, R>['run']>>>, failureAll = true): CommandDef<P, R> => defineCommand({
  id, run, invalidate: all, ...(failureAll ? { failureInvalidate: all } : {}),
})

export const approvalApprove = simple<{ id: string }, ApprovalDecisionData>('approval.approve', (api, p) => api.command('approval.approve', p))
export const approvalReject = simple<{ id: string }, ApprovalDecisionData>('approval.reject', (api, p) => api.command('approval.reject', p))
export const approvalCancel = simple<{ id: string }, ApprovalDecisionData>('approval.cancel', (api, p) => api.command('approval.cancel', p))
export const approvalRestage = simple<{ id: string }, WriteAck>('approval.restage', (api, p) => api.command('approval.restage', p))
export const historyUndo = simple<{ name: string; v?: number; unitId?: string }, UndoData>('history.undo', (api, p) => api.command('history.undo', p))
export const skillsPin = simple<{ name: string }, WriteAck>('skills.pin', (api, p) => api.command('skills.pin', p))
export const skillsUnpin = simple<{ name: string }, WriteAck>('skills.unpin', (api, p) => api.command('skills.unpin', p))
export const skillsArchive = simple<{ name: string; summary?: string; absorbedInto?: string }, WriteAck>('skills.archive', (api, p) => api.command('skills.archive', p))
export const skillsRestore = simple<{ name: string }, WriteAck>('skills.restore', (api, p) => api.command('skills.restore', p))
export const curatorPause = simple<{ paused: boolean }, MutationAck>('curator.pause', (api, p) => api.command('curator.pause', p))
export const curatorSuppress = simple<{ name: string; reason?: string }, MutationAck>('curator.suppress', (api, p) => api.command('curator.suppress', p))
export const curatorUnsuppress = simple<{ name: string }, MutationAck>('curator.unsuppress', (api, p) => api.command('curator.unsuppress', p))
export const maintenanceCancel = defineCommand<{ runId?: string }, MutationAck>({ id: 'maintenance.cancel', run: (api, p) => api.command('maintenance.cancel', p), invalidate: all, failureInvalidate: all, outcome: (d) => d.ok === false ? { status: 'failed', noticeTone: 'error', invalidate: null } : { status: 'ok', invalidate: 'all-data' } })
export const maintenanceHandoff = defineCommand<{ runId?: string }, MutationAck>({ id: 'maintenance.handoff', run: (api, p) => api.command('maintenance.handoff', p), invalidate: all, failureInvalidate: all })
export { no }
