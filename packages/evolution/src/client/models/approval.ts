import type { ApprovalRow } from '../../shared/contract.ts'
import type { Translate } from '../i18n/index.ts'

export type ApprovalControl = 'approve' | 'reject' | 'cancel' | 'restage' | 'preview'
export type ApprovalKind = 'skill' | 'memory' | 'merge' | 'other'
export interface ApprovalPresentation { readonly stale: boolean; readonly expired: boolean; readonly notApplicable: boolean; readonly controls: readonly ApprovalControl[] }
export interface ApprovalOverride { readonly stale?: boolean; readonly expired?: boolean }
export interface ApprovalCardModel {
  readonly raw: ApprovalRow
  readonly kind: ApprovalKind
  readonly kindLabelKey: string
  readonly title: string
  readonly visibleSummary: string | undefined
  readonly techText: string
  readonly stale: boolean
  readonly expired: boolean
  readonly notApplicable: boolean
  readonly controls: readonly ApprovalControl[]
}
export function approvalPresentation(row: ApprovalRow, override: ApprovalOverride = {}): ApprovalPresentation {
  const expired = override.expired === true || row.expired === true
  const stale = !expired && (override.stale === true || row.status === 'stale')
  const actions = row.actions ?? []
  if (stale) return { stale: true, expired: false, notApplicable: false, controls: ['restage', 'preview'] }
  if (expired) {
    const controls: ApprovalControl[] = []
    if (actions.includes('reject')) controls.push('reject')
    if (actions.includes('cancel')) controls.push('cancel')
    return { stale: false, expired: true, notApplicable: row.applicable === false, controls }
  }
  const controls: ApprovalControl[] = []
  if (row.applicable === true && actions.includes('approve')) controls.push('approve')
  if (actions.includes('reject')) controls.push('reject')
  if (actions.includes('cancel')) controls.push('cancel')
  controls.push('preview')
  return { stale: false, expired: false, notApplicable: row.applicable === false, controls }
}

export interface SkillPlanRaw { readonly action: string; readonly name: string }
export const SYSTEM_SKILL_ACTIONS: ReadonlySet<string> = new Set(['archive', 'restore', 'undo', 'delete', 'remove', 'extract', 'consolidate', 'restructure', 'pin', 'unpin'])
export function parseSkillPlanTitle(raw: string): SkillPlanRaw | undefined {
  const m = /^([a-zA-Z_.-]+)\s+(.+)$/.exec(raw.trim())
  if (m === null) return undefined
  return { action: m[1]!.toLowerCase(), name: m[2]!.trim() }
}
export function isMachineSkillSummary(summary: string, rawTitle: string, parsed: SkillPlanRaw | undefined): boolean {
  const s = summary.trim()
  if (s === '' || s === rawTitle) return true
  if (parsed !== undefined && /^(patch|update|create|write|pin|unpin|archive|restore|extract|consolidate|restructure|remove|delete)\b/i.test(s) && s.includes(parsed.name)) return true
  if (/^(merged\s+.+\s+into\s+.+|merge\s+into\s+.+|restore\s+|archive\s+|delete\s+)/i.test(s)) return true
  return false
}
export function firstClause(summary: string): string {
  const s = summary.trim()
  const m = /^([^，。；;,\n]+)/.exec(s)
  return (m?.[1] ?? s).replace(/[，。；;,\n]+$/u, '').trim()
}
export function skillFallbackTitle(parsed: SkillPlanRaw | undefined, rawTitle: string, t: Translate): string {
  const name = parsed?.name ?? rawTitle
  const action = parsed?.action ?? ''
  if (action.startsWith('archive')) return t('归档技能 {name}', { name })
  if (action.startsWith('restore')) return t('恢复技能 {name}', { name })
  if (action.startsWith('pin')) return t('固定技能 {name}', { name })
  if (action.startsWith('unpin')) return t('取消固定 {name}', { name })
  if (action.startsWith('create')) return t('创建技能 {name}', { name })
  if (action.startsWith('remove') || action.startsWith('delete')) return t('删除技能 {name}', { name })
  if (action.startsWith('extract')) return t('提取技能 {name}', { name })
  if (action.startsWith('consolidate')) return t('整合技能 {name}', { name })
  if (action.startsWith('restructure')) return t('重组技能 {name}', { name })
  if (action.startsWith('write')) return t('写入技能 {name}', { name })
  if (name === '') return t('更新技能')
  return t('修改技能 {name}', { name })
}
export function approvalKindOf(kind: string): ApprovalKind {
  if (kind.startsWith('skill.') || ['restore', 'archive', 'extract', 'consolidate', 'delete', 'merge-skill'].includes(kind)) return 'skill'
  if (kind.startsWith('memory.')) return 'memory'
  if (kind.startsWith('merge')) return 'merge'
  return 'other'
}
export function extractMergeSources(text: string, target: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/「([^」]+)」/g)) { const name = m[1]!.trim(); if (name !== '' && name !== target && !out.includes(name)) out.push(name) }
  return out
}
export interface MergeApprovalRaw { readonly sources: readonly string[]; readonly target: string; readonly humanSummary?: string }
export function parseApprovalMergeRow(row: ApprovalRow): MergeApprovalRaw | undefined {
  const rawTitle = row.title.trim(); const summary = row.summary.trim()
  if (!/merge/i.test(rawTitle + ' ' + summary)) return undefined
  const target = /^merge\s+into\s+(.+)$/i.exec(rawTitle)?.[1]?.trim()
    ?? /^merged\s+.+\s+into\s+(.+)$/i.exec(rawTitle)?.[1]?.trim()
    ?? ''
  const machine = /^(merged\s+.+\s+into\s+.+|merge\s+(pair command|author job)|merge\s+into\s+.+)$/i.test(summary)
  const humanSummary = summary !== '' && !machine ? summary : undefined
  const humanSources = humanSummary === undefined ? [] : extractMergeSources(humanSummary, target)
  let sources: string[] = [...humanSources]
  if (sources.length === 0 && target !== '') {
    const m = /^merged\s+(.+?)\s+into\s+/i.exec(rawTitle)
    if (m !== null) sources = m[1]!.split(/\s*(?:\+|＋|、|,)\s*/).filter((x) => x !== '' && x !== target)
  }
  if (target === '' && sources.length === 0) return undefined
  return humanSummary === undefined ? { sources, target } : { sources, target, humanSummary }
}
export function approvalCardModel(row: ApprovalRow, t: Translate, override: ApprovalOverride = {}): ApprovalCardModel {
  const presentation = approvalPresentation(row, override)
  const kind = approvalKindOf(row.kind)
  const rawTitle = row.title.trim(); const rawSummary = row.summary.trim()
  if (kind === 'skill') {
    const parsed = parseSkillPlanTitle(rawTitle)
    const systemAction = parsed !== undefined && SYSTEM_SKILL_ACTIONS.has(parsed.action)
    const humanSummary = !systemAction && rawSummary !== '' && !isMachineSkillSummary(rawSummary, rawTitle, parsed)
    const title = humanSummary ? (firstClause(rawSummary) || rawSummary) : skillFallbackTitle(parsed, rawTitle, t)
    const rawFields = [t('计划原文：{title}', { title: rawTitle }), rawSummary !== '' && rawSummary !== rawTitle ? t('摘要原文：{summary}', { summary: rawSummary }) : ''].filter((p) => p !== '')
    const techText = humanSummary ? rawSummary : rawFields.join('\n')
    return { raw: row, kind, kindLabelKey: '技能', title, visibleSummary: undefined, techText, ...presentation }
  }
  if (kind === 'memory') {
    const target = /user/i.test(rawTitle) ? 'user' : 'memory'
    const ops = row.operationCount
    const title = target === 'user' ? t('更新用户画像') : t('更新长期记忆')
    const visibleSummary = target === 'user' ? t('新增或替换 {n} 条用户画像；修改后模型会在后续对话里带上。', { n: ops }) : t('新增或替换 {n} 条长期记忆；修改后模型会在后续对话里带上。', { n: ops })
    const rawFields = [t('计划原文：{title}', { title: rawTitle }), rawSummary !== '' && rawSummary !== rawTitle ? t('摘要原文：{summary}', { summary: rawSummary }) : ''].filter((p) => p !== '')
    return { raw: row, kind, kindLabelKey: '记忆', title, visibleSummary, techText: rawFields.join('\n'), ...presentation }
  }
  if (kind === 'merge') {
    const parsed = parseApprovalMergeRow(row)
    const sources = parsed?.sources.join(' + ') ?? ''
    const target = parsed?.target ?? ''
    const human = parsed?.humanSummary
    const title = human !== undefined && sources !== ''
      ? t('合并「{sources}」到 {target}', { sources, target })
      : target !== '' ? (sources !== '' ? t('合并「{sources}」到 {target}', { sources, target }) : t('合并到 {target}', { target })) : t('合并技能')
    const visibleSummary = human ?? (target !== '' ? t('保留 {target}，把来源并入其中；旧名字归档后仍可恢复。', { target }) : t('保留目标技能，把来源并入其中；旧名字归档后仍可恢复。'))
    const rawFields = [t('计划原文：{title}', { title: rawTitle }), rawSummary !== '' ? t('摘要原文：{summary}', { summary: rawSummary }) : ''].filter((p) => p !== '')
    return { raw: row, kind, kindLabelKey: '合并', title, visibleSummary, techText: rawFields.join('\n'), ...presentation }
  }
  const undo = /^undo\b/i.test(rawTitle) || /^undo\b/i.test(rawSummary)
  const machineOther = /^(restore|archive|consolidate|extract|merge|skill\.|memory\.|history\.|undo)\b/i.test(rawTitle)
  const title = undo ? t('撤销上一次写入') : (rawTitle === '' || machineOther ? t('更新能力设置') : rawTitle)
  const rawFields = [t('计划原文：{title}', { title: rawTitle }), rawSummary !== '' && rawSummary !== rawTitle ? t('摘要原文：{summary}', { summary: rawSummary }) : ''].filter((p) => p !== '')
  return { raw: row, kind, kindLabelKey: '其他', title, visibleSummary: undefined, techText: rawFields.join('\n'), ...presentation }
}
