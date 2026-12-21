import type { ApprovalRow, HistorySkillRow, OverviewData } from '../../shared/contract.ts'
import { formatDateTime, timeAgoText } from '../core/format.ts'
import type { Translate } from '../i18n/index.ts'
import { pendingApprovalCount } from '../core/landing.ts'

export interface RecentSkill { readonly name: string; readonly lastAt: number | null; readonly description: string }
export interface AttentionItem { readonly key: 'pending' | 'merge' | 'review' | 'health'; readonly count: number; readonly label: string }
export interface OverviewAttention {
  readonly status: 'quiet' | 'attention' | 'unavailable'
  readonly items: readonly AttentionItem[]
  readonly unavailableKeys: readonly string[]
}
export interface OverviewModel {
  readonly firstRun: boolean
  readonly steady: boolean
  readonly counts: {
    readonly skills: number | undefined
    readonly memory: number | null | undefined
    readonly pending: number | undefined
    readonly merge: number | null | undefined
    readonly review: number | null | undefined
    readonly health: number | null | undefined
  }
  readonly attention: OverviewAttention
  readonly recent: readonly RecentSkill[]
  readonly staleCount: number
  readonly expiredCount: number
}

export function sortRecent(skills: readonly HistorySkillRow[]): RecentSkill[] {
  return [...skills].sort((a, b) => (b.lastAt ?? -1) - (a.lastAt ?? -1)).slice(0, 3).map((s) => ({ name: s.name, lastAt: s.lastAt, description: s.description }))
}
export function recentTime(t: Translate, at: number | null): string {
  return at === null ? '—' : timeAgoText(t, at)
}
export function overviewAttention(overview: OverviewData): OverviewAttention {
  const counts = [
    ['pending', overview.pendingApprovals] as const,
    ['merge', overview.mergePending] as const,
    ['review', overview.reviewFindings] as const,
    ['health', overview.healthWarn] as const,
  ]
  const unavailable = counts.filter(([, n]) => n === null || n === undefined).map(([k]) => k)
  if (unavailable.length > 0) return { status: 'unavailable', items: [], unavailableKeys: unavailable }
  const titles: Record<string, string> = { pending: '待我确认', merge: '合并待批', review: '复核发现', health: '健康提醒' }
  const items = counts.filter(([, n]) => (n ?? 0) > 0).map(([key, n]) => ({ key, count: n as number, label: titles[key]! }))
  return { status: items.length === 0 ? 'quiet' : 'attention', items, unavailableKeys: [] }
}
export function buildOverviewModel(input: {
  readonly overview: OverviewData | undefined
  readonly skills: readonly HistorySkillRow[] | undefined
  readonly approvals: readonly ApprovalRow[] | undefined
}): OverviewModel | undefined {
  const o = input.overview
  if (o === undefined) return undefined
  const skills = input.skills ?? []
  const firstRun = o.skills === 0 && o.memoryEntries === 0 && o.pendingApprovals === 0 && o.mergePending === 0 && o.reviewFindings === 0 && o.healthWarn === 0 && skills.length === 0
  const attention = overviewAttention(o)
  const approvals = input.approvals ?? []
  return {
    firstRun,
    steady: attention.status === 'quiet',
    counts: { skills: o.skills, memory: o.memoryEntries, pending: o.pendingApprovals, merge: o.mergePending, review: o.reviewFindings, health: o.healthWarn },
    attention,
    recent: sortRecent(skills),
    staleCount: approvals.filter((r) => r.status === 'stale').length,
    expiredCount: approvals.filter((r) => r.status === 'pending' && r.expired === true).length,
  }
}
export function footnoteText(t: Translate, model: OverviewModel): string {
  if (model.steady) return t('没有需要处理的事时，这里只留一句安静确认；只有真需要你拍板或留意的事才占用第一行。')
  if (model.attention.status === 'unavailable') return t('有些处理项暂时读不到；这里只显示能读到的内容，原始读数见技术详情。')
  if (model.staleCount > 0 || model.expiredCount > 0) {
    return t('这里只列出最近改动的技能；待我确认、合并待批、复核发现和健康提醒只在需要你处理时才占用第一行。待我确认里另有 {stale} 条需要重新暂存、{expired} 条已过期；这里只统计等你直接决定的未过期条目。', { stale: model.staleCount, expired: model.expiredCount })
  }
  return t('这里只列出最近改动的技能；待我确认、合并待批、复核发现和健康提醒只在需要你处理时才占用第一行。')
}
export { formatDateTime, pendingApprovalCount }
