import type { CuratorViewData, MutationAck } from '../../shared/contract.ts'
import type { Translate } from '../i18n/index.ts'
import { countsOfSummary, type CuratorLlmReport } from '../../shared/curator-summary.ts'

export interface CuratorRunResult {
  readonly skipped?: string
  readonly stale: readonly string[]
  readonly archived: readonly string[]
  readonly pending: readonly string[]
  readonly consolidated: readonly string[]
  readonly failed: readonly string[]
  readonly message?: string
  readonly runId?: string
  readonly llm?: CuratorLlmReport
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
  readonly llm?: CuratorLlmReport
  readonly reportDegraded?: true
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
  const llm = rec(record.llm)
  return { ...(skipped === undefined ? {} : { skipped }), stale: namesOf(record.stale), archived: namesOf(record.archived), pending: namesOf(record.pending), consolidated, failed, ...(message === undefined ? {} : { message }), ...(runId === undefined ? {} : { runId }), ...(Object.keys(llm).length === 0 ? {} : { llm: llm as unknown as CuratorLlmReport }) }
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
    ...(typeof data.llm === 'object' && data.llm !== null ? { llm: data.llm } : {}),
    ...(data.reportDegraded === true ? { reportDegraded: true as const } : {}),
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
  const counts = countsOfSummary(summary)
  if (counts !== null) {
    return t('过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}', { stale: counts.stale, archived: counts.archived, pending: counts.pending, consolidated: counts.consolidated, failed: counts.failed })
  }
  return summary
}
/** Localized skip sentences keyed by op×reason (COPY-DECK §6); missing/unknown op/reason falls back to the generic sentence. */
export const CURATOR_SKIP_LLM_TEXTS = {
  'nominate:not-allowed': '自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。',
  'nominate:empty-list': '自动整理已跳过模型挑选：模型白名单为空。请先把模型加入白名单或关闭白名单模式后重试。',
  'nominate:config-invalid': '自动整理已跳过模型挑选：模型白名单配置无效。请打开会话回顾设置修复后再试。',
  'nominate:read-error': '自动整理已跳过模型挑选：无法读取模型白名单配置。请检查配置后重试。',
  'nominate:route-unreadable': '自动整理已跳过模型挑选：无法读取负责挑选的模型配置。请检查配置文件中整理使用的模型设置（不在设置页）后重试。',
  'condense:not-allowed': '已跳过技能改写：负责改写的模型（{route}）不在白名单；技能内容未改动，未写回。可把该模型加入白名单或关闭白名单模式后重试。',
  'condense:empty-list': '已跳过技能改写：模型白名单为空；技能内容未改动，未写回。请先把模型加入白名单或关闭白名单模式后重试。',
  'condense:config-invalid': '已跳过技能改写：模型白名单配置无效；技能内容未改动，未写回。请打开会话回顾设置修复后再试。',
  'condense:read-error': '已跳过技能改写：无法读取模型白名单配置；技能内容未改动，未写回。请检查配置后重试。',
  'condense:route-unreadable': '已跳过技能改写：无法读取负责改写的模型配置；技能内容未改动，未写回。请检查配置文件中整理使用的模型设置（不在设置页）后重试。',
} as const
/** One-line skip text for the workbench: localized sentence + deterministic rule counts; never leaks domain Chinese message. */
export function curatorLlmLine(t: Translate, llm: CuratorLlmReport | undefined, lastSummary: string | undefined): string | undefined {
  if (llm?.status !== 'skipped') return undefined
  const key = `${llm.op ?? ''}:${llm.reason ?? ''}`
  const template = (CURATOR_SKIP_LLM_TEXTS as Record<string, string>)[key]
  const sentence = template === undefined ? t('模型步骤已跳过（白名单限制）') : t(template, { route: llm.route ?? 'unknown' })
  const counts = countsOfSummary(lastSummary)
  return counts === null ? sentence : `${sentence} · ${plainCuratorSummary(t, lastSummary)}`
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
