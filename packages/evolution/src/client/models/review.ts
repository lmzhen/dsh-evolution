import type { FeedbackView, HistorySkillRow, ReviewFindingData, ReviewQualityScoreData, ReviewViewData } from '../../shared/contract.ts'
import type { Translate } from '../i18n/index.ts'
import { graphemeCount } from '../core/text.ts'

export interface ReviewFinding {
  readonly area: ReviewFindingData['area']
  readonly level: ReviewFindingData['level']
  readonly code: string
  readonly skill: string | undefined
  readonly detail: string | undefined
}
export interface ReviewModel {
  readonly enabled: boolean
  readonly mode: 'aux' | 'inject'
  readonly lastRunAt: number | undefined
  readonly lastRunPresent: boolean
  readonly findings: readonly ReviewFinding[]
  readonly feedback: readonly FeedbackView[]
  readonly qualityScores: readonly ReviewQualityScoreData[]
  readonly warnings: readonly string[]
}
export function normalizeReview(data: ReviewViewData): ReviewModel {
  const view = data.view
  const lastRun = view.lastRun
  const at = lastRun !== null && typeof lastRun === 'object' && typeof (lastRun as { at?: unknown }).at === 'number' ? (lastRun as { at: number }).at : undefined
  const rank: Record<ReviewFindingData['level'], number> = { error: 0, warn: 1, info: 2 }
  const findings = view.findings.map((f): ReviewFinding => ({ area: f.area, level: f.level, code: f.code, skill: f.skillId, detail: f.detail })).sort((a, b) => rank[a.level] - rank[b.level])
  return { enabled: view.enabled, mode: view.mode, lastRunAt: at, lastRunPresent: lastRun !== null, findings, feedback: data.feedback, qualityScores: view.quality ?? [], warnings: view.warnings ?? [] }
}

export interface FindingPlain {
  readonly level: ReviewFinding['level']
  readonly levelLabel: string
  readonly title: string
  readonly desc: string
  readonly action: { readonly kind: 'skill'; readonly name: string } | { readonly kind: 'health' } | null
  readonly tech: string
}
export function reviewChars(finding: ReviewFinding, all: readonly ReviewFinding[], skills: readonly HistorySkillRow[] | undefined): number | undefined {
  if (finding.code === 'health.signal.description_chars') {
    const n = finding.detail !== undefined ? Number(finding.detail) : NaN
    return Number.isInteger(n) && n > 0 ? n : undefined
  }
  if (finding.skill !== undefined) {
    const signal = all.find((f) => f.code === 'health.signal.description_chars' && f.skill === finding.skill && f.detail !== undefined)
    const n = signal !== undefined ? Number(signal.detail) : NaN
    if (Number.isInteger(n) && n > 0) return n
    const row = skills?.find((s) => s.name === finding.skill)
    if (row !== undefined && row.description !== '') return graphemeCount(row.description)
  }
  return undefined
}
export function plainReviewFinding(finding: ReviewFinding, all: readonly ReviewFinding[], skills: readonly HistorySkillRow[] | undefined, t: Translate): FindingPlain {
  const levelLabel = finding.level === 'error' ? t('错误') : finding.level === 'warn' ? t('警告') : t('提示')
  const techParts = [t('area: {area}', { area: finding.area }), t('code: {code}', { code: finding.code }), ...(finding.skill !== undefined ? [t('涉及技能: {name}', { name: finding.skill })] : []), ...(finding.detail !== undefined ? [t('detail: {detail}', { detail: finding.detail })] : [])]
  const tech = techParts.join(' · ')
  const skillAction = finding.skill !== undefined ? { kind: 'skill' as const, name: finding.skill } : null
  if (finding.code === 'health.warn') {
    const skill = finding.skill
    const title = skill === undefined ? t('有一项健康警告') : t('{skill} 有一项健康警告', { skill })
    const descSignal = skill !== undefined && all.some((f) => f.code === 'health.signal.description_chars' && f.skill === skill)
    const chars = descSignal ? reviewChars(finding, all, skills) : undefined
    let desc: string
    if (descSignal && chars !== undefined) desc = t('健康检查在 {skill} 上给出警告：描述偏长（{chars} 字）。在技能库里展开阅读，或让模型精简描述即可。', { skill: skill!, chars })
    else if (descSignal) desc = t('健康检查在 {skill} 上给出警告：描述偏长。在技能库里展开阅读，或让模型精简描述即可。', { skill: skill! })
    else if (skill !== undefined) desc = t('健康检查在 {skill} 上给出警告；请在健康检查里查看具体问题，按提示处理。', { skill })
    else desc = t('健康检查给出了一项警告；请在健康检查里查看具体问题，按提示处理。')
    return { level: finding.level, levelLabel, title, desc, action: skillAction ?? { kind: 'health' }, tech }
  }
  if (finding.code === 'health.library.description_chars') {
    const n = finding.detail !== undefined && /^\d+$/.test(finding.detail.trim()) && Number(finding.detail) > 0 ? finding.detail.trim() : '1'
    return {
      level: finding.level, levelLabel,
      title: t('{n} 个技能的描述超过建议长度', { n }),
      desc: t('健康检查的描述长度读数显示有 {n} 个技能偏长，和上一条说的是同一处问题，修一处即可。', { n }),
      action: { kind: 'health' }, tech,
    }
  }
  if (finding.code === 'health.signal.description_chars') {
    const n = finding.detail !== undefined && finding.detail !== '' ? finding.detail : '—'
    return {
      level: finding.level, levelLabel,
      title: t('描述长度信号 {n} 字', { n }),
      desc: t('健康检查给出的描述长度信号为 {n} 字，和上面两条说的是同一处问题；收短描述后会一起更新。', { n }),
      action: { kind: 'health' }, tech,
    }
  }
  const areaLabel = finding.area === 'threat' ? t('安全相关检查') : finding.area === 'feedback' ? t('反馈检查') : finding.area === 'quality' ? t('质量检查') : finding.area === 'citations' ? t('引用检查') : finding.area === 'graph' ? t('学习图谱检查') : finding.area === 'replay' ? t('回放检查') : finding.area === 'health' ? t('健康检查') : finding.area
  const title = finding.skill !== undefined ? t('{skill} 有一项需要留意的提示', { skill: finding.skill }) : t('{area} 有一项需要留意的提示', { area: areaLabel })
  const desc = finding.detail !== undefined && finding.detail !== '' ? t('复核给出的说明：{detail}', { detail: finding.detail }) : t('这条发现的详细字段见技术详情。')
  const action = finding.area === 'health' ? { kind: 'health' as const } : skillAction
  return { level: finding.level, levelLabel, title, desc, action, tech }
}
export function qualityFindingModels(model: ReviewModel, skills: readonly HistorySkillRow[] | undefined, t: Translate): FindingPlain[] {
  return model.findings.filter((f) => f.area === 'quality').map((f) => plainReviewFinding(f, model.findings, skills, t))
}
export function warnQualityScores(model: ReviewModel): ReviewQualityScoreData[] {
  return model.qualityScores.filter((q) => q.warn === true)
}
