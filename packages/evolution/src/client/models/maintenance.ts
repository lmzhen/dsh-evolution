import type { MaintainFactsData, MaintainReportData, MaintenanceCountsData, MaintenanceHealthData, MaintenanceViewData, ReachabilityReadingData } from '../../shared/contract.ts'
import type { Translate } from '../i18n/index.ts'
import { plainMaintenanceFailure, plainScanReason, signalLabel } from './plain.ts'
import { deriveHealthSignals, type SignalDisplay, type SignalContext } from './health.ts'
export { plainMaintenanceFailure, plainScanReason }

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map((v) => stableStringify(v)).join(',') + ']'
  const obj = value as Record<string, unknown>
  return '{' + Object.keys(obj).sort().filter((k) => obj[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}'
}
export function factsSignature(f: MaintainFactsData | undefined): string {
  if (f === undefined) return ''
  return stableStringify({ counts: f.counts, health: { library: f.health.library, rows: f.health.rows, scan: f.health.scan, warned: f.health.warned } })
}
export function hasPartialReason(failed: readonly unknown[], facts: { readonly health: { readonly scan: { readonly truncated: boolean } } }): boolean {
  return failed.length > 0 || facts.health.scan.truncated === true
}
export const BOUNDED_REASON = 'a bounded read hit its limit; the audit is partial'
/** Consume the 6 known clauses; ④ contains '; ' so it is matched as a whole first; never naive split. */
export function parseNoIssuesClauses(raw: string): { readonly unreadable: number; readonly supportUnknown: number; readonly supportIncomplete: number; readonly bounded: boolean; readonly signalsOver: number; readonly failedAudit: number; readonly unknown: readonly string[] } {
  let rest = raw
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(rest)
    if (m === null) return null
    rest = (rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length)).replace(/\s+;/g, ';').replace(/^[\s;]+/, '')
    return m
  }
  let bounded = false
  const b = take(new RegExp(BOUNDED_REASON.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=\\s*(?:;|$))'))
  if (b !== null) bounded = true
  let unreadable = 0; let supportUnknown = 0; let supportIncomplete = 0; let signalsOver = 0; let failedAudit = 0
  for (;;) {
    const m = take(/(\d+) skill\(s\) unreadable(?=\s*(?:;|$))/)
    if (m !== null) { unreadable += Number(m[1]); continue }
    const u = take(/(\d+) skill\(s\) with unknown support listing(?=\s*(?:;|$))/)
    if (u !== null) { supportUnknown += Number(u[1]); continue }
    const p = take(/(\d+) skill\(s\) with partial support scan(?=\s*(?:;|$))/)
    if (p !== null) { supportIncomplete += Number(p[1]); continue }
    const o = take(/(\d+) signal\(s\) over threshold(?=\s*(?:;|$))/)
    if (o !== null) { signalsOver += Number(o[1]); continue }
    const f = take(/(\d+) skill\(s\) failed the audit(?=\s*(?:;|$))/)
    if (f !== null) { failedAudit += Number(f[1]); continue }
    break
  }
  const unknown = rest.split(';').map((s) => s.trim()).filter((s) => s !== '')
  return { unreadable, supportUnknown, supportIncomplete, bounded, signalsOver, failedAudit, unknown }
}
function clauseText(c: ReturnType<typeof parseNoIssuesClauses>, t: Translate, partialOnly: boolean): string {
  const parts: string[] = []
  if (c.unreadable > 0) parts.push(t('{n} 个技能无法读取。', { n: c.unreadable }))
  if (c.supportUnknown > 0) parts.push(t('{n} 个技能的附件清单未知。', { n: c.supportUnknown }))
  if (c.supportIncomplete > 0) parts.push(t('{n} 个技能的附件扫描不完整。', { n: c.supportIncomplete }))
  if (c.bounded) parts.push(t('有界读取达到上限，本次检查仅覆盖已读取部分。'))
  if (!partialOnly) {
    if (c.signalsOver > 0) parts.push(t('{n} 项信号超过参考值。', { n: c.signalsOver }))
    if (c.failedAudit > 0) parts.push(t('{n} 个技能未能完成检查。', { n: c.failedAudit }))
  }
  for (const _ of c.unknown) parts.push(t('部分检查未完成。'))
  return parts.join('')
}
export function plainNoIssuesReason(raw: string, t: Translate): string {
  const text = clauseText(parseNoIssuesClauses(raw), t, false)
  return text === '' ? t('部分检查未完成。') : text
}
export function plainPartialNoIssuesReason(raw: string, t: Translate): string {
  const text = clauseText(parseNoIssuesClauses(raw), t, true)
  return text === '' ? t('部分检查未完成。') : text
}
export function summarizeMaintenanceFindings(facts: MaintainFactsData, findings: readonly { signal: string; verdict: string; value: string; skillId?: string; threshold?: string; detail?: string }[], t: Translate): string {
  const over = findings.filter((f) => f.verdict === 'over')
  const issues: string[] = []
  for (const f of over) {
    const names = f.skillId !== undefined ? [f.skillId] : ((f.detail ?? '').replace(/^over in:\s*/i, '').split(/\s*,\s*/).filter((x) => x !== ''))
    const label = f.signal === 'description_chars' ? t('描述长度偏长') : t('{label}超出参考值', { label: signalLabel(f.signal, t) })
    const issue = names.length > 0 ? t('{label}（{names}）', { label, names: names.join(t('、')) }) : label
    if (!issues.includes(issue)) issues.push(issue)
  }
  if (over.length === 0) {
    for (const s of facts.health.library.filter((x) => x.verdict === 'over')) {
      const label = s.id === 'description_chars' ? t('描述长度偏长') : t('{label}超出参考值', { label: signalLabel(s.id, t) })
      if (!issues.includes(label)) issues.push(label)
    }
  }
  const count = over.length > 0 ? over.length : facts.health.library.filter((x) => x.verdict === 'over').length
  if (issues.length <= 1) return t('发现 {n} 项记录，同一处问题：{issue}。', { n: count, issue: issues[0] ?? t('需要留意') })
  return t('发现 {n} 项记录：{issues}。', { n: count, issues: issues.join(t('；')) })
}
export interface ReachabilityView {
  readonly domain: string
  readonly label: string
  readonly unit: string
  readonly total: string
  readonly reachable: string
  readonly unreachable: string
  readonly note: string
  readonly raw: string
}
const DOMAINS: readonly { readonly domain: ReachabilityReadingData['domain']; readonly label: string; readonly unit: string }[] = [
  { domain: 'history.content', label: '历史内容', unit: '条目' },
  { domain: 'reports.artifacts', label: '报告与摘要', unit: '文件' },
  { domain: 'archive.packages', label: '归档包', unit: '包' },
]
export function reachabilityRows(readings: readonly ReachabilityReadingData[], t: Translate): ReachabilityView[] {
  return DOMAINS.map((d) => {
    const r = readings.find((x) => x.domain === d.domain)
    const raw = r === undefined ? t('未提供这项读数') : t('domain: {domain} · unit: {unit} · total: {total} · reachable: {reachable} · unreachable: {unreachable}{unmeasured}\ndetail: {detail}', { domain: r.domain, unit: r.unit, total: r.total, reachable: r.reachable, unreachable: r.unreachable, unmeasured: r.unmeasured === undefined ? '' : ' · unmeasured: ' + r.unmeasured, detail: JSON.stringify(r.detail) })
    let note: string
    if (r === undefined) note = t('没有提供这项读数。')
    else if (d.domain === 'history.content') note = r.unreachable === 0 ? t('被引用的内容都能读到；未引用内容由回收机制管理。') : t('有 {n} 项被引用的内容暂时读不到。', { n: r.unreachable })
    else if (d.domain === 'reports.artifacts') note = r.unreachable === 0 ? t('报告、整理记录和摘要文件均可读取。') : t('有 {n} 个文件暂时读不到。', { n: r.unreachable })
    else note = r.total === 0 ? t('当前没有归档包。') : r.unreachable === 0 ? t('归档包均可读取。') : t('有 {n} 个归档包暂时读不到。', { n: r.unreachable })
    return { domain: d.domain, label: t(d.label), unit: d.unit === '条目' || d.unit === '文件' || d.unit === '包' ? t(d.unit) : d.unit, total: r === undefined ? '—' : String(r.total), reachable: r === undefined ? '—' : String(r.reachable), unreachable: r === undefined ? '—' : String(r.unreachable), note, raw }
  })
}
export interface SignalsForReport { readonly signals: ReturnType<typeof deriveHealthSignals>; readonly descriptionRef?: number; readonly note?: string; readonly summary: string }
export function signalsForReport(reportFacts: MaintainFactsData, findings: readonly { signal: string; verdict: string; value: string; skillId?: string; threshold?: string; detail?: string }[], t: Translate): SignalsForReport {
  const descriptionChars: Record<string, number> = {}
  let descriptionRef: number | undefined
  for (const f of findings) {
    if (f.signal !== 'description_chars' || f.skillId === undefined || f.skillId === '') continue
    const n = Number(f.value); if (Number.isFinite(n) && n > 0) descriptionChars[f.skillId] = n
    if (f.threshold !== undefined && /^\d+$/.test(f.threshold)) descriptionRef = Number(f.threshold)
  }
  const ctx: SignalContext = { descriptionChars, ...(descriptionRef === undefined ? {} : { descriptionRef }) }
  const signals = deriveHealthSignals(reportFacts.health.library, t, ctx)
  const libOver = reportFacts.health.library.some((s) => s.id === 'description_chars' && s.verdict === 'over')
  const skillOver = findings.some((f) => f.signal === 'description_chars' && f.verdict === 'over' && f.skillId !== undefined)
  const note = libOver && skillOver ? t('描述长度偏长：库级与技能级各记 1 项发现（共 2 项），同一处问题；表中只列技能级一次。') : undefined
  const unknownPart = signals.unknown > 0 ? t(' · {n} 未知（{labels}）', { n: signals.unknown, labels: signals.unknownLabels.join(t('、')) }) : ''
  const overPart = signals.over > 0 ? t(' · {n} 超出参考值', { n: signals.over }) : ''
  const summary = t('技能 {skills} · 13 项信号：{normal} 正常{over}{unknown} · 无法读取 {unreadable}', { skills: reportFacts.counts.skills, normal: signals.normal, over: overPart, unknown: unknownPart, unreadable: signals.unreadable })
  return { signals, ...(descriptionRef === undefined ? {} : { descriptionRef }), ...(note === undefined ? {} : { note }), summary }
}
export function signalLinesForTech(signals: readonly SignalDisplay[]): string { return signals.map((s) => `${s.label}：${s.result} · ${s.value}`).join('\n') }
export interface MaintenanceModel {
  readonly data: MaintenanceViewData
  readonly report?: MaintainReportData
  readonly reportFacts: MaintainFactsData
  readonly currentFacts: MaintainFactsData
  readonly factsChanged: boolean
  readonly freshText?: string
  readonly reportTime?: string
  readonly over: boolean
  readonly overCount: number
  readonly overBanner?: string
  readonly clean: boolean
  readonly failedLines: readonly string[]
  readonly hasPartialReason: boolean
  readonly partialBanner?: string
  readonly rawReason?: string
}
export function buildMaintenanceModel(data: MaintenanceViewData, t: Translate): MaintenanceModel {
  const report = data.report?.report
  const reportFacts = report?.facts ?? data.facts
  const currentFacts = data.facts
  const factsChanged = report !== undefined && factsSignature(reportFacts) !== factsSignature(currentFacts)
  const clean = report !== undefined && report.noIssues === true
  const failedLines = report === undefined || clean ? [] : report.failed.map((f) => plainMaintenanceFailure(f, t))
  const over = report !== undefined && !clean && (report.findings.some((f) => f.verdict === 'over') || reportFacts.health.library.some((s) => s.verdict === 'over'))
  const overCount = report === undefined ? 0 : (report.findings.filter((f) => f.verdict === 'over').length > 0 ? report.findings.filter((f) => f.verdict === 'over').length : reportFacts.health.library.filter((s) => s.verdict === 'over').length)
  const partial = report !== undefined && !clean && hasPartialReason(report.failed, reportFacts)
  let partialBanner: string | undefined
  if (partial && report !== undefined) partialBanner = plainPartialNoIssuesReason(report.noIssuesReason ?? '', t)
  return {
    data, ...(report === undefined ? {} : { report }), reportFacts, currentFacts, factsChanged,
    ...(factsChanged ? { freshText: t('当前事实已重新检查；下面仍是上次生成的报告。点「生成报告」更新报告。') } : {}),
    ...(report === undefined ? {} : { reportTime: formatTime(report.finishedAt) }),
    over, overCount,
    ...(over && report !== undefined ? { overBanner: summarizeMaintenanceFindings(reportFacts, report.findings, t) } : {}),
    clean, failedLines, hasPartialReason: partial, ...(partialBanner === undefined ? {} : { partialBanner }), ...(clean || report === undefined || report.noIssuesReason === undefined ? {} : { rawReason: report.noIssuesReason }),
  }
}
function formatTime(ms: number): string { const d = new Date(ms); const pad = (n: number): string => n < 10 ? '0' + String(n) : String(n); return String(d.getFullYear()) + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) }
export type { MaintenanceCountsData, MaintenanceHealthData }
