import type { ReactNode } from 'react'
import { formatDateTime } from '../../core/format.ts'
import { q } from '../../core/queries.ts'
import { plainReviewWarnings } from '../../models/plain.ts'
import { normalizeReview, plainReviewFinding, qualityFindingModels, warnQualityScores, type FindingPlain } from '../../models/review.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Glyph, Pill, StatRow, TechDetails, type StatItem } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useQuery } from '../hooks.tsx'
import { useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'

export function ReviewPage(props: ViewProps): ReactNode {
  const t = useT()
  const review = useQuery(q.review, undefined)
  const skills = useQuery(q.skillsList, undefined)
  const refresh = (): void => { review.refresh(); skills.refresh() }
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'review'
  const frame = {
    view: 'review' as const,
    title: t('复核'),
    lede: t('自动复核最近看出的问题；按影响排序，只把需要你留意的放在前面。'),
    focusHeading,
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
  }
  if (review.snapshot.data === undefined && review.snapshot.status === 'loading') return <PageFrame {...frame}><LoadingBlock /></PageFrame>
  if (review.snapshot.data === undefined && review.snapshot.status === 'failed' && review.snapshot.failure !== undefined) return <PageFrame {...frame}><FailureBlock failure={review.snapshot.failure} onRetry={refresh} /></PageFrame>
  if (review.snapshot.data === undefined) return <PageFrame {...frame}><LoadingBlock /></PageFrame>
  const model = normalizeReview(review.snapshot.data)
  const lastRunDegraded = review.snapshot.data.view.lastRunDegraded === true
  const feedbackDegraded = review.snapshot.data.feedbackDegraded === true
  const skillRows = skills.snapshot.data?.skills
  const findings = model.findings.map((f) => plainReviewFinding(f, model.findings, skillRows, t))
  const quality = qualityFindingModels(model, skillRows, t)
  const warnScores = warnQualityScores(model)
  const warnings = plainReviewWarnings(model.warnings, t)
  const headNote = model.enabled ? t('自动复核已开启') : t('自动复核已停用')
  const actions = <Button type="button" loading={review.snapshot.refreshing || skills.snapshot.refreshing} onClick={refresh}>{t('common.refresh')}</Button>
  if (review.snapshot.data.view.whitelist?.readError === true) {
    return <PageFrame {...frame} actions={actions}><div className="evo-notice danger" role="alert">{t('无法读取模型白名单配置：自动复核不会运行，模型通过插件工具写入也会被拒绝。请重试。')}</div></PageFrame>
  }
  if (review.snapshot.data.view.degraded === true) {
    return <PageFrame {...frame} actions={actions}><div className="evo-notice danger" role="alert">{t('无法读取复核状态，暂时无法显示复核结果。')}</div></PageFrame>
  }
  const stats: StatItem[] = [
    { key: 'findings', label: t('复核发现'), value: String(model.findings.length), tone: model.findings.length > 0 ? 'warn' : 'muted' },
    { key: 'feedback', label: t('反馈'), value: feedbackDegraded ? '—' : String(model.feedback.length), tone: feedbackDegraded ? 'muted' : model.feedback.length > 0 ? 'default' : 'muted' },
    { key: 'quality', label: t('质量提示'), value: String(quality.length + warnScores.length), tone: quality.length + warnScores.length > 0 ? 'warn' : 'ok' },
    { key: 'last', label: t('上次复核'), value: model.lastRunAt === undefined ? '—' : formatDateTime(model.lastRunAt), tone: 'default', text: true },
  ]
  return (
    <PageFrame {...frame} headNote={headNote} actions={actions}>
      {review.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      <div className="evo-reading">
        <StatRow items={stats} />
        <p className="evo-health-intro">{t('复核默认在对话空闲时自动运行；需要立即复核时，在对话里输入 /evolution review。')}</p>
        <div className="evo-section-line"><h2 className="evo-section-title">{t('需要看的问题')}</h2><span className="evo-section-hint">{t('{n} 条发现 · 按影响排序', { n: findings.length })}</span></div>
        {findings.length === 0 ? (
          <div className="evo-empty-main">
            <div className="evo-empty">
              <div className="evo-empty-glyph" aria-hidden="true"><Glyph kind="check" /></div>
              <h3>{lastRunDegraded ? t('上次复核结果读取失败，暂时无法显示。') : model.lastRunPresent ? t('这次复核没有需要关注的问题。') : t('还没有复核记录。')}</h3>
              {lastRunDegraded ? null : <p>{model.lastRunPresent ? t('需要留意的发现会列在这里；可以继续查看下方的反馈、质量提示与提示。') : t('输入 /evolution review 可以立即复核；不操作时，复核会在对话空闲时自动运行。')}</p>}
            </div>
          </div>
        ) : (
          <div className="evo-finding-list">
            {lastRunDegraded ? <div className="evo-notice warn" role="status">{t('上次复核结果读取失败，暂时无法显示。')}</div> : null}
            {findings.map((finding, index) => <FindingRow key={index} finding={finding} onAction={() => { if (finding.action?.kind === 'skill') props.openSkill(finding.action.name); else if (finding.action?.kind === 'health') props.openView('health', { focusHeading: true }) }} t={t} />)}
          </div>
        )}
        <div className="evo-flat-section">
          <h3>{t('反馈')}</h3>
          {model.feedback.length === 0 ? <p>{feedbackDegraded ? t('反馈读取失败，暂时无法显示。') : t('还没有反馈记录。')}</p> : (
            <div className="evo-entry-list">{model.feedback.map((fb) => {
              const target = fb.target.replace(/^skill:/, '')
              return (
                <div key={fb.target} className="evo-entry">
                  <div className="evo-entry-meta"><button type="button" className="evo-link" onClick={() => props.openSkill(target)}>{target}</button>{fb.warn ? <Pill tone="warn">{t('需留意')}</Pill> : null}</div>
                  <p className="evo-entry-text">{t('正向 {pos} · 负向 {neg} · 平均分 {score}', { pos: fb.positive, neg: fb.negative, score: fb.score === null ? '—' : fb.score.toFixed(2) })}{fb.note !== undefined && fb.note !== '' ? ' — ' + fb.note : ''}</p>
                </div>
              )
            })}</div>
          )}
        </div>
        <div className="evo-flat-section">
          <h3>{t('质量提示')}</h3>
          {quality.length === 0 && warnScores.length === 0 ? <p>{t('质量检查没有异常。')}</p> : (
            <>
              {quality.map((finding, index) => <FindingRow key={index} finding={finding} onAction={() => { if (finding.action?.kind === 'skill') props.openSkill(finding.action.name); else if (finding.action?.kind === 'health') props.openView('health', { focusHeading: true }) }} t={t} />)}
              {warnScores.map((qs) => (
                <div key={qs.skillId} className="evo-finding"><div className="evo-finding-main"><p className="evo-finding-title"><Pill tone="warn">{t('需留意')}</Pill><span className="evo-plain">{t('{skill} 的质量评分偏低', { skill: qs.skillId })}</span></p><p className="evo-finding-desc">{t('质量评分 {score} 分；可以打开技能检查正文与描述。', { score: qs.score })}</p></div><div className="evo-finding-actions"><Button type="button" size="sm" onClick={() => props.openSkill(qs.skillId)}>{t('查看 {skill}', { skill: qs.skillId })}</Button></div></div>
              ))}
            </>
          )}
          {model.qualityScores.length > 0 ? <TechDetails title={t('质量评分原始读数')}>{JSON.stringify(model.qualityScores, null, 2)}</TechDetails> : null}
        </div>
        <div className="evo-flat-section">
          <h3>{t('提示')}</h3>
          {warnings.length === 0 ? <p>{t('没有额外提示。')}</p> : <>{warnings.map((w, i) => <p key={i}>{w}</p>)}{model.warnings.length > 0 ? <TechDetails title={t('技术详情')}>{model.warnings.join('\n')}</TechDetails> : null}</>}
        </div>
      </div>
    </PageFrame>
  )
}

function FindingRow(props: { readonly finding: FindingPlain; readonly onAction: () => void; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { finding, t } = props
  return (
    <div className="evo-finding">
      <div className="evo-finding-main">
        <p className="evo-finding-title"><Pill tone={finding.level === 'error' ? 'danger' : finding.level === 'warn' ? 'warn' : 'info'}>{finding.levelLabel}</Pill><span className="evo-plain">{finding.title}</span></p>
        <p className="evo-finding-desc">{finding.desc}</p>
        <TechDetails title={t('技术详情')}>{finding.tech}</TechDetails>
      </div>
      {finding.action !== null ? <div className="evo-finding-actions"><Button type="button" size="sm" onClick={props.onAction}>{finding.action.kind === 'skill' ? t('查看 {skill}', { skill: finding.action.name }) : t('查看健康检查')}</Button></div> : null}
    </div>
  )
}
