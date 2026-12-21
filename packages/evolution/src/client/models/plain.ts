import type { Translate } from '../i18n/index.ts'

/** Plain-language mappings for scan warnings / review warnings (raw English only in technical details). */
export function plainScanReason(raw: string, t: Translate): string {
  const s = raw.trim()
  let m = /^(\d+) skill\(s\) unreadable: (.+)$/.exec(s)
  if (m !== null) return t('{n} 个技能无法读取：{names}。', { n: m[1]!, names: m[2]! })
  m = /^(\d+) skill\(s\) have an unknown support listing: (.+)$/.exec(s)
  if (m !== null) return t('{n} 个技能的附件清单未知：{names}。', { n: m[1]!, names: m[2]! })
  m = /^(\d+) skill\(s\) have unreadable support content: (.+)$/.exec(s)
  if (m !== null) return t('{n} 个技能的附件内容无法读取：{names}。', { n: m[1]!, names: m[2]! })
  if (/^feedback\.recorded events hit the read limit/.test(s)) return t('反馈记录达到读取上限，部分技能的反馈警告未知。')
  if (/^legacy hard-cap events hit the read limit/.test(s)) return t('旧版上限事件达到读取上限，部分技能的上限命中情况未知。')
  if (/^dedup pair-comparison budget exhausted/.test(s)) return t('重复项比较达到预算，重复分组可能不完整。')
  if (/^a citation scan hit its ref budget/.test(s)) return t('引用扫描达到引文预算，引用解析可能不完整。')
  return t('部分检查未完成。')
}

export function plainReviewWarning(raw: string, t: Translate): string {
  const s = raw.trim()
  const known = /^(\d+) skill\(s\) unreadable: |^(\d+) skill\(s\) have an unknown support listing: |^(\d+) skill\(s\) have unreadable support content: |^feedback\.recorded events hit the read limit|^legacy hard-cap events hit the read limit|^dedup pair-comparison budget exhausted|^a citation scan hit its ref budget/
  if (known.test(s)) return plainScanReason(s, t)
  if (/^threat analyzer:/i.test(s)) return t('威胁分析未能完成。')
  if (/^feedback analyzer:/i.test(s)) return t('反馈分析未能完成。')
  if (/^quality analyzer:/i.test(s)) return t('质量分析未能完成。')
  if (/^health analyzer:/i.test(s)) return t('健康分析未能完成。')
  if (/^learning-graph analyzer:/i.test(s)) return t('学习图谱分析未能完成。')
  return t('这条提示的详情见技术详情。')
}
export function plainReviewWarnings(raws: readonly string[], t: Translate): string[] {
  const known: string[] = []
  const unknown: string[] = []
  for (const raw of raws) {
    const s = raw.trim(); if (s === '') continue
    const text = plainReviewWarning(s, t)
    if (text === t('这条提示的详情见技术详情。')) unknown.push(s)
    else known.push(text)
  }
  if (unknown.length > 0) known.push(t('有 {n} 条复核提示，详情见技术详情。', { n: unknown.length }))
  return known
}

export function plainMaintenanceFailure(failure: { readonly name: string; readonly reason: string }, t: Translate): string {
  const raw = failure.reason
  let reason: string
  if (raw.startsWith('unreadable:')) reason = t('技能文件无法读取，未能检查。')
  else if (raw.startsWith('support-unknown:')) reason = t('附件清单无法读取，未能检查。')
  else if (raw.startsWith('support-incomplete:')) reason = t('附件检查不完整。')
  else reason = t('检查未完成。')
  return t('技能 {name} 未能检查：{reason}', { name: failure.name, reason })
}

const SIGNALS: Record<string, string> = {
  dedup_group: '重复技能组', prefix_cluster: '同前缀聚集', usage_observed: '使用记录', stamp_density: '正文时间戳密度', description_chars: '描述长度',
  body_size: '正文体量', dup_heading: '重复标题', overlong_line: '过长行', pointer_missing: '缺少指引', citation_resolution: '引用可达性',
  demand: '使用需求', narrow_name: '名字过窄', quality_low: '质量偏低',
}
export const KEY_SIGNALS = ['dedup_group', 'prefix_cluster', 'usage_observed', 'stamp_density', 'description_chars'] as const
export function signalLabel(id: string, t: Translate): string { return SIGNALS[id] === undefined ? t('其他信号') : t(SIGNALS[id]!) }
export function signalValueText(raw: string | undefined, t: Translate): string {
  if (raw === undefined || raw === '' || raw === 'unknown' || raw === 'null') return t('—')
  if (raw === 'not-scanned') return t('未检查')
  if (raw === 'not-enumerated') return t('未统计')
  if (raw === 'window-closed') return t('观测窗口未结束')
  if (raw === 'unreadable') return t('无法读取')
  if (raw === 'below-min-body') return t('正文过短，不评估')
  if (raw === 'none') return t('无')
  const trunc = /^truncated at (\d+) refs?$/.exec(raw); if (trunc !== null) return t('已截断（已读 {n} 条引用）', { n: trunc[1]! })
  const partial = /^partial support scan \(dangling=(\w+) so far\)$/.exec(raw); if (partial !== null) return t('附件扫描不完整（悬空 {a}）', { a: partial[1]! })
  const dangling = /^dangling=(\w+)\/(\w+)$/.exec(raw); if (dangling !== null) return t('悬空引用 {a}/{b}', { a: dangling[1]!, b: dangling[2]! })
  const cit = /^citations=(\w+) foreign=(\w+)/.exec(raw); if (cit !== null) return t('引用 {a} 条（外部 {b} 条）', { a: cit[1]!, b: cit[2]! })
  const cold = /^cold=(\w+)\/(\w+)$/.exec(raw); if (cold !== null) return t('未被引用 {a}/{b}', { a: cold[1]!, b: cold[2]! })
  const warm = /^(\d+) warm$/.exec(raw); if (warm !== null) return t('{n} 个已引用', { n: warm[1]! })
  const missing = /^missing: (.+)$/.exec(raw); if (missing !== null) return t('涉及：{names}', { names: missing[1]! })
  if (/^-?\d+(\.\d+)?$/.test(raw)) return raw
  return t('见技术详情')
}
