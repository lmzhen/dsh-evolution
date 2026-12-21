import type { HealthRowData, HealthRowsData, HistorySkillRow, MaintenanceHealthData, MaintenanceSignalData } from '../../shared/contract.ts'
import { AUTHORING_DESCRIPTION_BAR } from '../../shared/authoring-limits.ts'
import { graphemeCount } from '../core/text.ts'
import type { Translate } from '../i18n/index.ts'
import { plainScanReason, signalLabel, signalValueText } from './plain.ts'

export { AUTHORING_DESCRIPTION_BAR, graphemeCount, plainScanReason, signalLabel, signalValueText }
export const SIGNAL_IDS = ['dedup_group', 'prefix_cluster', 'usage_observed', 'stamp_density', 'description_chars', 'body_size', 'dup_heading', 'overlong_line', 'pointer_missing', 'citation_resolution', 'demand', 'narrow_name', 'quality_low'] as const
export const KEY_SIGNAL_IDS: readonly string[] = ['dedup_group', 'prefix_cluster', 'usage_observed', 'stamp_density', 'description_chars']
export const FOLDED_SIGNAL_IDS: readonly string[] = ['body_size', 'dup_heading', 'overlong_line', 'pointer_missing', 'citation_resolution', 'demand', 'narrow_name', 'quality_low']
export type SignalTone = 'ok' | 'warn' | 'neutral'
export interface SignalDisplay {
  readonly id: string
  readonly label: string
  readonly tone: SignalTone
  readonly result: string
  readonly value: string
  readonly note: string
}
export interface SignalContext {
  readonly descriptionChars?: Readonly<Record<string, number>>
  readonly descriptionRef?: number
  readonly skills?: readonly HistorySkillRow[]
}
const overNames = (s: MaintenanceSignalData): string[] => {
  const out: string[] = []
  for (const src of [s.detail ?? '', s.value]) {
    const m = /over in:\s*(.+)$/i.exec(src)
    const body = m !== null ? m[1]! : (/[a-z]/i.test(src) && !/^(none|unknown|unobserved|not-observed|observed)$/i.test(src) ? src : '')
    for (const part of body.split(/\s*[,|;]\s*/)) { const name = part.replace(/\s*\([^)]*\)\s*$/, '').trim(); if (name !== '' && !out.includes(name)) out.push(name) }
  }
  return out
}
const verdictResult = (verdict: string, t: Translate): { tone: SignalTone; result: string } => verdict === 'pass' ? { tone: 'ok', result: t('正常') } : verdict === 'over' ? { tone: 'warn', result: t('超出参考值') } : verdict === 'unknown' ? { tone: 'neutral', result: t('未知') } : { tone: 'neutral', result: t('未运行') }

export function signalDisplay(s: MaintenanceSignalData, t: Translate, ctx: SignalContext = {}): SignalDisplay {
  const base = verdictResult(s.verdict, t)
  const ref = ctx.descriptionRef ?? AUTHORING_DESCRIPTION_BAR
  const names = overNames(s)
  const label = signalLabel(s.id, t)
  if (s.id === 'usage_observed') {
    if (s.value === 'not-observed') return { id: s.id, label, tone: 'neutral', result: t('未知'), value: t('尚未观测'), note: t('使用窗口的状态暂时读不到') }
    if (s.value === 'unobserved') return { id: s.id, label, tone: base.tone, result: base.result, value: t('尚未观测'), note: t('还没有可用的使用窗口数据') }
    if (s.value === 'observed') return { id: s.id, label, tone: base.tone, result: base.result, value: t('已观测'), note: t('已有可用的使用窗口数据') }
    return { id: s.id, label, tone: base.tone, result: base.result, value: signalValueText(s.value, t), note: base.tone === 'ok' ? t('已有可用的使用窗口数据') : t('使用记录暂时不可用') }
  }
  if (s.id === 'stamp_density') {
    if (s.verdict === 'over') return { id: s.id, label, tone: 'warn', result: t('超出参考值'), value: s.value, note: names.length > 0 ? t('涉及：{names}；正文里日期/时间戳偏多，像日志', { names: names.join(t('、')) }) : t('正文里日期/时间戳偏多，像日志') }
    if (s.verdict === 'pass') return { id: s.id, label, tone: 'ok', result: t('正常'), value: s.value, note: t('正文里日期/时间戳不多，不像日志') }
    return { id: s.id, label, tone: base.tone, result: base.result, value: signalValueText(s.value, t), note: t('正文时间戳密度暂时读不到') }
  }
  if (s.id === 'dedup_group' || s.id === 'prefix_cluster') {
    if (s.verdict === 'pass') return { id: s.id, label, tone: 'ok', result: t('正常'), value: '—', note: s.id === 'dedup_group' ? t('没有发现重复组') : t('没有同前缀聚集') }
    if (s.verdict === 'over') return { id: s.id, label, tone: 'warn', result: t('超出参考值'), value: names.length > 0 ? t('涉及：{names}', { names: names.join(t('、')) }) : s.value, note: s.id === 'dedup_group' ? t('发现可能重复的技能组') : t('发现同前缀聚集的技能') }
    return { id: s.id, label, tone: base.tone, result: base.result, value: signalValueText(s.value, t), note: t('这项信号暂时读不到') }
  }
  if (s.id === 'description_chars') {
    if (s.verdict === 'over') {
      const affected = names.length > 0 ? names : (s.detail ?? '').replace(/^over in:\s*/i, '').split(/\s*,\s*/).filter((x) => x !== '')
      const chars = affected.map((name) => ({ name, chars: ctx.descriptionChars?.[name] }));
      const parts = chars.map((c) => c.chars === undefined ? c.name : t('{name}（{chars} 字，参考线 {ref} 字）', { name: c.name, chars: c.chars, ref }));
      const fallback = affected.length > 0 ? affected.join(t('、')) : t('部分技能')
      return { id: s.id, label, tone: 'warn', result: t('超出参考值'), value: s.value, note: t('{n} 个技能描述偏长：{names}', { n: affected.length > 0 ? affected.length : s.value, names: parts.length > 0 ? parts.join(t('；')) : fallback }) }
    }
    if (s.verdict === 'pass') return { id: s.id, label, tone: 'ok', result: t('正常'), value: s.value, note: t('没有技能描述偏长') }
    return { id: s.id, label, tone: base.tone, result: base.result, value: signalValueText(s.value, t), note: t('描述长度暂时无法判断') }
  }
  if (s.id === 'demand') {
    if (s.verdict === 'unknown') return { id: s.id, label, tone: 'neutral', result: t('未知'), value: s.value, note: t('暂时没有足够的使用数据，无法判断使用需求') }
    return { id: s.id, label, tone: base.tone, result: base.result, value: s.value, note: base.tone === 'ok' ? t('暂时没有足够的使用数据，无法判断使用需求') : t('使用需求暂时无法判断') }
  }
  if (s.verdict === 'pass') {
    const notes: Record<string, string> = { body_size: '正文体量在建议范围内', dup_heading: '没有重复标题', overlong_line: '没有过长行', pointer_missing: '附件指引齐全', citation_resolution: '引用都能解析', narrow_name: '名字长度合适', quality_low: '没有质量偏低' }
    return { id: s.id, label, tone: 'ok', result: t('正常'), value: s.value, note: t(notes[s.id] ?? '正常') }
  }
  if (s.verdict === 'over') return { id: s.id, label, tone: 'warn', result: t('超出参考值'), value: s.value, note: names.length > 0 ? t('涉及：{names}', { names: names.join(t('、')) }) : t('超出参考值') }
  if (s.value === 'not-assessed') return { id: s.id, label, tone: 'neutral', result: t('未知'), value: t('未评估'), note: t('这次没有评估这项信号') }
  return { id: s.id, label, tone: base.tone, result: base.result, value: signalValueText(s.value, t), note: t('这项信号暂时读不到') }
}
export interface SignalsModel {
  readonly all: readonly SignalDisplay[]
  readonly key: readonly SignalDisplay[]
  readonly folded: readonly SignalDisplay[]
  readonly normal: number
  readonly over: number
  readonly unknown: number
  readonly unreadable: number
  readonly notRun: number
  readonly unknownLabels: readonly string[]
}
export function deriveHealthSignals(library: readonly MaintenanceSignalData[] | undefined, t: Translate, ctx: SignalContext = {}): SignalsModel {
  const byId = new Map((library ?? []).map((s) => [s.id, s]))
  const all: SignalDisplay[] = SIGNAL_IDS.map((id) => {
    const found = byId.get(id)
    if (found === undefined) return { id, label: signalLabel(id, t), tone: 'neutral' as const, result: t('未运行'), value: '—', note: t('尚未运行') }
    return signalDisplay(found, t, ctx)
  })
  const normal = all.filter((s) => s.result === t('正常')).length
  const over = all.filter((s) => s.result === t('超出参考值')).length
  const unknown = all.filter((s) => s.result === t('未知')).length
  const unreadable = all.filter((s) => s.result === t('无法读取')).length
  const notRun = all.filter((s) => s.result === t('未运行')).length
  return { all, key: all.filter((s) => KEY_SIGNAL_IDS.includes(s.id)), folded: all.filter((s) => FOLDED_SIGNAL_IDS.includes(s.id)), normal, over, unknown, unreadable, notRun, unknownLabels: all.filter((s) => s.result === t('未知')).map((s) => s.label) }
}
export function signalSummary(sig: SignalsModel, t: Translate, mode: 'health' | 'maintenance', skills?: number, unreadable = 0): string {
  const labels = sig.unknownLabels.join(t('、'))
  const overPart = sig.over > 0 ? t(' · {n} 项超出参考值', { n: sig.over }) : ''
  if (mode === 'maintenance') {
    const unknown = sig.unknown > 0 ? t(' · {n} 未知（{labels}）', { n: sig.unknown, labels }) : ''
    return t('技能 {skills} · 13 项信号：{normal} 正常{over}{unknown} · 无法读取 {unreadable}', { skills: skills ?? 0, normal: sig.normal, over: overPart, unknown, unreadable })
  }
  const unknown = sig.unknown > 0 ? t(' · {n} 项未知（{labels}暂无数据）', { n: sig.unknown, labels }) : ''
  return t('13 项信号：{normal} 项正常{over}{unknown}', { normal: sig.normal, over: overPart, unknown })
}
const RULE_LABELS: Record<string, string> = { 'unreadable-skill': '技能无法读取', 'body-oversize-2x': '正文超过建议长度两倍', 'body-oversize': '正文超过建议长度', 'stamp-density': '正文时间戳密度偏高', 'body-without-support': '正文较长却没有附件', 'references-sprawl': '附件文件较多', 'scope-overloaded': '范围可能过宽', 'write-ghost': '多次修改但从未被读取' }
export function ruleLabel(rule: string, t: Translate): string { return t(RULE_LABELS[rule] ?? rule.replace(/[-_]+/g, ' ')) }
export interface HealthRowView {
  readonly name: string
  readonly verdict: HealthRowData['verdict']
  readonly verdictLabel: string
  readonly tone: SignalTone | 'danger'
  readonly dims: string
  readonly protectedBy: string | null
  readonly unreadable: boolean
  readonly warningPills: readonly { readonly text: string; readonly tone: 'warn' | 'neutral' }[]
  readonly note?: string
  readonly findingPills: readonly string[]
  readonly raw: HealthRowData
}
export interface HealthModel {
  readonly mode: 'ready' | 'empty' | 'unavailable'
  readonly headNote: string
  readonly rows: readonly HealthRowView[]
  readonly counts: { readonly all: number; readonly healthy: number; readonly attention: number; readonly unreadable: number }
  readonly signals: SignalsModel
  readonly library: readonly MaintenanceSignalData[]
  readonly ruleLines: readonly string[]
  readonly truncated: boolean
  readonly truncatedText: string | undefined
  readonly partialLines: readonly string[]
  readonly unreadableHint: string | undefined
  readonly healthComplete: boolean
  readonly emptySummary: string | undefined
  readonly emptyChecked: readonly SignalDisplay[]
  readonly emptyNotRun: number
  readonly readAt: number
  readonly scan: HealthRowsData['scan']
  readonly skills: readonly HistorySkillRow[]
  readonly descriptionChars: Readonly<Record<string, number>>
  readonly descriptionRef: number
}
const VERDICT_LABEL: Record<string, string> = { healthy: '正常', warn: '警告', error: '错误', unreadable: '无法读取', 'needs-restructure': '需要整理' }
const VERDICT_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'neutral'> = { healthy: 'ok', warn: 'warn', error: 'danger', unreadable: 'danger', 'needs-restructure': 'warn' }
export function buildHealthModel(input: {
  readonly rowsData: HealthRowsData
  readonly healthFacts: MaintenanceHealthData | undefined
  readonly skills: readonly HistorySkillRow[] | undefined
  readonly filter: 'all' | 'attention' | 'unreadable' | 'healthy'
  readonly query: string
  readonly readAt: number
  readonly t: Translate
}): HealthModel {
  const { rowsData, healthFacts, t } = input
  const scan = rowsData.scan
  const skills = input.skills ?? []
  const lib = healthFacts?.library ?? []
  const descriptionChars: Record<string, number> = {}
  for (const sk of skills) { if (descriptionChars[sk.name] === undefined && sk.description !== '') descriptionChars[sk.name] = graphemeCount(sk.description) }
  const descSignal = lib.find((s) => s.id === 'description_chars')
  const descNames = descSignal?.verdict === 'over' ? overNames(descSignal) : []
  const isUnreadable = (row: HealthRowData): boolean => row.verdict === 'unreadable' || scan.unreadable.includes(row.name)
  const rowsAll: HealthRowView[] = rowsData.rows.map((row) => {
    const unreadable = isUnreadable(row)
    const verdict = unreadable ? 'unreadable' : row.verdict
    const warningPills: { text: string; tone: 'warn' | 'neutral' }[] = []
    let note: string | undefined
    const descAffected = descNames.includes(row.name)
    if (descAffected) {
      const chars = descriptionChars[row.name]
      const ref = AUTHORING_DESCRIPTION_BAR
      warningPills.push({ text: chars === undefined ? t('描述偏长') : t('{count} 个技能描述偏长 · {chars} 字', { count: descNames.length, chars }), tone: 'warn' })
      warningPills.push({ text: t('参考线 {ref} 字', { ref }), tone: 'neutral' })
      note = chars === undefined ? t('建议收短描述。') : t('可以把描述收短到 {ref} 字以内。', { ref })
    }
    const dims = unreadable || row.dims === undefined || row.dims === null ? '' : [row.dims.bodyChars === null || row.dims.bodyChars === undefined ? '—' : String(row.dims.bodyChars) + t(' 字'), row.dims.bodyTokens === null || row.dims.bodyTokens === undefined ? '—' : t('约 ') + String(row.dims.bodyTokens) + ' token', row.dims.supportFiles === null || row.dims.supportFiles === undefined ? '—' : String(row.dims.supportFiles) + t(' 个文件')].join(' · ')
    const findingPills = (row.findings ?? []).filter((f) => !(unreadable && f.rule === 'unreadable-skill' && row.findings.length === 1)).map((f) => t('{label} · {count}', { label: ruleLabel(f.rule, t), count: f.countIsMeaningful ? String(f.count) : t('暂无标准') }))
    return {
      name: row.name, verdict, verdictLabel: unreadable ? t('无法读取') : t(VERDICT_LABEL[verdict] ?? verdict), tone: unreadable ? 'danger' : (VERDICT_TONE[verdict] ?? 'neutral'),
      dims, protectedBy: row.protection ?? null, unreadable, warningPills, ...(note === undefined ? {} : { note }), findingPills, raw: row,
    }
  })
  const rank = (row: HealthRowView): number => row.unreadable ? 2 : row.verdict === 'healthy' ? 1 : 0
  const sorted = [...rowsAll].sort((a, b) => rank(a) - rank(b))
  const counts = { all: rowsAll.length, healthy: rowsAll.filter((r) => r.verdict === 'healthy').length, attention: rowsAll.filter((r) => r.verdict !== 'healthy' && !r.unreadable).length, unreadable: rowsAll.filter((r) => r.unreadable).length }
  const q = input.query.trim().toLowerCase()
  const filtered = sorted.filter((row) => {
    if (input.filter === 'attention' && (row.verdict === 'healthy' || row.unreadable)) return false
    if (input.filter === 'healthy' && row.verdict !== 'healthy') return false
    if (input.filter === 'unreadable' && !row.unreadable) return false
    if (q === '') return true
    return row.name.toLowerCase().includes(q) || row.warningPills.some((p) => p.text.toLowerCase().includes(q)) || row.raw.findings.some((f) => f.rule.toLowerCase().includes(q) || ruleLabel(f.rule, t).toLowerCase().includes(q))
  })
  const signals = deriveHealthSignals(healthFacts === undefined ? [] : lib, t, { descriptionChars, descriptionRef: AUTHORING_DESCRIPTION_BAR, skills })
  const rules = new Map<string, { count: number; meaningful: boolean; names: string[] }>()
  for (const row of rowsAll) {
    for (const f of row.raw.findings ?? []) {
      if (row.unreadable && f.rule === 'unreadable-skill' && row.raw.findings.length === 1) continue
      const cur = rules.get(f.rule) ?? { count: 0, meaningful: true, names: [] }
      cur.count += f.count; cur.meaningful = cur.meaningful && f.countIsMeaningful === true
      if (!cur.names.includes(row.name)) cur.names.push(row.name)
      rules.set(f.rule, cur)
    }
  }
  const ruleLines = [...rules.entries()].map(([rule, r]) => t('{label} · {count}', { label: ruleLabel(rule, t), count: r.meaningful ? String(r.count) : t('暂无标准') }))
  const partialLines = scan.reasons.map((r) => plainScanReason(r, t))
  const unavailable = scan.status === 'unavailable'
  const mode: HealthModel['mode'] = unavailable ? 'unavailable' : rowsData.rows.length === 0 && scan.status === 'complete' && rowsData.truncated !== true ? 'empty' : 'ready'
  const headNote = unavailable ? t('健康检查暂不可用') : rowsData.rows.length === 0 && scan.status === 'complete' ? t('扫描完成 · 还没有技能可检查') : t('{status} · 读取于 {time}', { status: scan.status === 'partial' ? t('部分完成') : t('扫描完成'), time: formatDateTimeLocal(input.readAt) })
  const checked = signals.all.filter((s) => s.result !== t('未运行'))
  const unknown = checked.filter((s) => s.result === t('未知')).length
  const emptySummary = mode === 'empty' ? t('13 项中已检查 {checked} 项{unknown}、{notRun} 项未运行；当前没有技能需要关注。', { checked: checked.length, unknown: unknown > 0 ? t('（{n} 项暂无数据）', { n: unknown }) : '', notRun: signals.notRun }) : undefined
  const healthComplete = mode === 'ready' && scan.status === 'complete' && rowsData.truncated !== true && counts.attention === 0 && counts.unreadable === 0 && rowsAll.length > 0 && input.filter === 'all' && q === '' && healthFacts !== undefined
  return {
    mode, headNote, rows: filtered, counts, signals, library: lib, ruleLines, truncated: rowsData.truncated === true,
    truncatedText: rowsData.truncated === true ? t('技能较多，这里只显示前 {n} 个；多出来的没有列出。', { n: rowsData.rows.length }) : undefined,
    partialLines, unreadableHint: counts.unreadable > 0 && rowsAll.length > 0 ? t('读不出来的技能不会被当作健康；请检查文件权限或内容格式。') : undefined,
    healthComplete, emptySummary, emptyChecked: checked, emptyNotRun: signals.notRun, readAt: input.readAt, scan, skills, descriptionChars, descriptionRef: AUTHORING_DESCRIPTION_BAR,
  }
}
function formatDateTimeLocal(ms: number): string {
  const d = new Date(ms); const pad = (n: number): string => n < 10 ? '0' + String(n) : String(n)
  return String(d.getFullYear()) + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}
export { overNames }
