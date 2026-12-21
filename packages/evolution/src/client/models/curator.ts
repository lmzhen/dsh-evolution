import type { CuratorViewData, MutationAck } from '../../shared/contract.ts'
import type { Translate } from '../i18n/index.ts'

export interface CuratorRunResult {
  readonly skipped?: string
  readonly stale: readonly string[]
  readonly archived: readonly string[]
  readonly pending: readonly string[]
  readonly consolidated: readonly string[]
  readonly failed: readonly string[]
  readonly message?: string
  readonly runId?: string
}
export interface CuratorPlanItemView { readonly name: string; readonly kind: string }
export interface CuratorLifecycleView { readonly name: string; readonly state: string }
export interface CuratorRunSummaryView { readonly runId: string; readonly status?: string; readonly at?: number; readonly result?: string }
export interface CuratorView {
  readonly paused?: boolean
  readonly lastRunAt?: number
  readonly runCount?: number
  readonly lastSummary?: string
  readonly runs: readonly CuratorRunSummaryView[]
  readonly plan: readonly CuratorPlanItemView[]
  readonly suppressed: readonly { readonly name: string }[]
  readonly lifecycle: readonly CuratorLifecycleView[]
  readonly runId?: string
  readonly reportRunId?: string
  readonly reportArtifactId?: string
}
const rec = (v: unknown): Record<string, unknown> => typeof v === 'object' && v !== null ? v as Record<string, unknown> : {}
const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const str = (v: unknown): string | undefined => typeof v === 'string' && v !== '' ? v : undefined
const namesOf = (raw: unknown): string[] => arr(raw).map((item) => str(item)).filter((x): x is string => x !== undefined)
const first = (r: Record<string, unknown>, keys: readonly string[]): string | undefined => { for (const k of keys) { const s = str(r[k]); if (s !== undefined) return s } return undefined }

export function normalizeCuratorRun(data: MutationAck): CuratorRunResult {
  const record = rec(data)
  const consolidated = arr(record.consolidated).map((item) => {
    if (typeof item === 'string') return item
    const e = rec(item); const from = str(e.from); const into = str(e.into)
    return from === undefined && into === undefined ? undefined : (from ?? '?') + ' → ' + (into ?? '?')
  }).filter((x): x is string => x !== undefined)
  const failed = arr(record.failed).map((item) => {
    if (typeof item === 'string') return item
    const e = rec(item); const name = first(e, ['name', 'skill', 'skillId'])
    if (name === undefined) return undefined
    const reason = str(e.reason)
    return reason === undefined ? name : name + ' (' + reason + ')'
  }).filter((x): x is string => x !== undefined)
  const skipped = str(record.skipped); const message = str(record.message); const runId = str(record.runId)
  return { ...(skipped === undefined ? {} : { skipped }), stale: namesOf(record.stale), archived: namesOf(record.archived), pending: namesOf(record.pending), consolidated, failed, ...(message === undefined ? {} : { message }), ...(runId === undefined ? {} : { runId }) }
}

export function normalizeCurator(data: CuratorViewData): CuratorView {
  const status = data.status
  return {
    paused: status.paused,
    ...(status.lastRunAt === null ? {} : { lastRunAt: status.lastRunAt }),
    runCount: status.runCount,
    ...(status.lastSummary === null ? {} : { lastSummary: status.lastSummary }),
    runs: status.runs.map((run) => ({ runId: run.runId, status: run.status, at: run.at })),
    plan: (status.plan ?? []).map((item) => ({ name: item.name, kind: item.kind })),
    suppressed: data.suppressed.names.map((name) => ({ name })),
    lifecycle: (status.lifecycle ?? []).map((item) => ({ name: item.name, state: item.state })),
    ...(status.reportRunId === undefined ? {} : { reportRunId: status.reportRunId }),
    ...(status.reportArtifactId === undefined ? {} : { reportArtifactId: status.reportArtifactId }),
  }
}

export const CURATOR_SKIP_KEYS = {
  'already-running': '已有整理在运行，请等它结束。',
  paused: '自动整理已暂停。',
  interval: '整理间隔还没到，稍后会自动开始。',
  'active-session': '当前对话还在进行，等空闲后会自动整理。',
  'first-run-deferred': '首次整理稍后开始，无需操作。',
} as const

export function plainCuratorSummary(t: Translate, summary: string | undefined): string {
  if (summary === undefined || summary === '') return '—'
  if (summary === 'first-run-deferred') return t('首次整理稍后开始，无需操作')
  if (/^run:/.test(summary)) {
    const num = (name: string): number => { const m = new RegExp(name + ':([0-9]+)').exec(summary); return m === null ? 0 : Number(m[1]) }
    return t('过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}', { stale: num('stale'), archived: num('archived'), pending: num('pending'), consolidated: num('consolidated'), failed: num('failed') })
  }
  return summary
}
export function plainCuratorResultReason(t: Translate, reason: string): string {
  const idle = /^idle (\d+)d >= (\d+)d$/.exec(reason)
  if (idle !== null) return t('闲置超过整理间隔')
  if (/^nominated\b/.test(reason)) return t('被提名为合并候选')
  const cons = /^consolidate into\s+(.+)$/.exec(reason)
  if (cons !== null) return t('准备并入 ') + cons[1]!.trim()
  if (/^PLAN_INVALID\b/.test(reason)) return t('整理计划已失效')
  return t('暂时没有更多说明；原始原因见技术详情。')
}
