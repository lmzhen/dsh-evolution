import { useState, type ReactNode } from 'react'
import { q } from '../../core/queries.ts'
import { buildOverviewModel, footnoteText, recentTime } from '../../models/overview.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Glyph, StatRow, type StatItem } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useQuery, useUi } from '../hooks.tsx'
import { useRuntime, useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'

export function OverviewPage(props: ViewProps): ReactNode {
  const t = useT()
  const runtime = useRuntime()
  const overview = useQuery(q.overview, undefined)
  const skills = useQuery(q.skillsList, undefined)
  const approvals = useQuery(q.approvalAll, undefined)
  const [examples, patchExamples] = useUi('examples')
  const [chatNotice, setChatNotice] = useState<string | null>(null)
  const model = buildOverviewModel({ overview: overview.snapshot.data, skills: skills.snapshot.data?.skills, approvals: approvals.snapshot.data?.rows })
  const refreshing = overview.snapshot.refreshing || skills.snapshot.refreshing || approvals.snapshot.refreshing
  const refresh = (): void => { overview.refresh(); skills.refresh(); approvals.refresh() }
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'overview'
  const startChat = (): void => {
    const result = runtime.chat.startNewSession()
    if (!result.ok) setChatNotice(t(result.reason === 'failed' ? '未能打开新会话，请点击左侧「新会话」重试。' : '请点击平台左侧「新会话」开始对话。'))
    else setChatNotice(null)
  }
  const frame = { view: 'overview' as const, title: t('总览'), lede: t('先看你需要决定和处理的事，再看各个能力的状态。'), focusHeading, ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }), onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) } }
  if (overview.snapshot.data === undefined && overview.snapshot.status === 'loading') return <PageFrame {...frame}><LoadingBlock /></PageFrame>
  if (overview.snapshot.data === undefined && overview.snapshot.status === 'failed' && overview.snapshot.failure !== undefined) {
    return <PageFrame {...frame}><FailureBlock failure={overview.snapshot.failure} onRetry={() => { overview.retry(); skills.retry(); approvals.retry() }} /></PageFrame>
  }
  if (model === undefined) return <PageFrame {...frame}><LoadingBlock /></PageFrame>
  const actions = <Button type="button" loading={refreshing} onClick={refresh}>{t('common.refresh')}</Button>
  return (
    <PageFrame {...frame} actions={actions}>
      {overview.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      {model.firstRun ? (<FirstRunCard t={t} examplesOpen={examples.overview} onToggle={() => patchExamples({ overview: !examples.overview })} onStart={startChat} chatNotice={chatNotice} />) : (
        <>
          {model.attention.status === 'unavailable' ? (
            <div className="evo-banner warn" role="status">
              <div className="evo-banner-main"><span className="evo-ring" aria-hidden="true">!</span><span>{t('有些处理项暂时读不到；这里只显示能读到的内容，原始读数见技术详情。')}</span></div>
              <details className="evo-tech"><summary>{t('技术详情')}</summary><div className="evo-tech-body">{JSON.stringify({ pending: model.counts.pending, merge: model.counts.merge, review: model.counts.review, health: model.counts.health }, null, 2)}</div></details>
            </div>
          ) : model.attention.status === 'quiet' ? (
            <div className="evo-quiet-line"><i className="evo-quiet-dot" aria-hidden="true" />{t('现在没有需要你处理的事。')}</div>
          ) : (
            <div className="evo-attention">
              <span className="evo-attention-title"><i className="evo-attention-dot" aria-hidden="true" />{t('需要处理')}</span>
              {model.attention.items.map((item) => (
                <button key={item.key} type="button" className="evo-attention-link" onClick={() => props.openView(item.key === 'pending' ? 'approval' : item.key === 'merge' ? 'merge' : item.key === 'review' ? 'review' : 'health', { focusHeading: true })}>
                  {t(item.key === 'pending' ? '待我确认' : item.key === 'merge' ? '合并待批' : item.key === 'review' ? '复核发现' : '健康提醒')} <b>{item.count}</b>
                </button>
              ))}
            </div>
          )}
          <StatRow label={t('能力状态')} items={buildStats(model, props.openView, t)} />
          <div className="evo-table-card">
            <div className="evo-table-head">
              <strong>{t('最近更新')}</strong>
              <span>{t('来自技能历史')} · <button type="button" className="evo-link" onClick={() => props.openView('skills', { focusHeading: true, resetSkills: true })}>{t('查看全部 →')}</button></span>
            </div>
            {skills.snapshot.data === undefined && skills.snapshot.status === 'loading' ? <div className="evo-view-pad"><LoadingBlock /></div>
              : skills.snapshot.data === undefined && skills.snapshot.status === 'failed' && skills.snapshot.failure !== undefined ? <div className="evo-view-pad"><FailureBlock failure={skills.snapshot.failure} onRetry={() => skills.retry()} /></div>
                : model.recent.length === 0 ? <div className="evo-view-pad"><p className="evo-tiny">{t('还没有技能更新')}</p></div>
                  : (
                    <div className="evo-table-wrap">
                      <table>
                        <thead><tr><th>{t('技能')}</th><th>{t('最近更新')}</th><th>{t('技能描述')}</th></tr></thead>
                        <tbody>
                          {model.recent.map((row) => (
                            <tr key={row.name}>
                              <td><button type="button" className="evo-link" onClick={() => props.openSkill(row.name)}>{row.name}</button></td>
                              <td className="evo-nowrap">{recentTime(t, row.lastAt)}</td>
                              <td><span className="evo-desc-ellipsis" title={row.description}>{row.description}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
          </div>
          <p className="evo-footnote">{footnoteText(t, model)}</p>
        </>
      )}
    </PageFrame>
  )
}

function FirstRunCard(props: { readonly t: ReturnType<typeof useT>; readonly examplesOpen: boolean; readonly onToggle: () => void; readonly onStart: () => void; readonly chatNotice: string | null }): ReactNode {
  const t = props.t
  return (
        <div className="evo-first-run">
          <span className="evo-first-run-mark" aria-hidden="true"><Glyph kind="spark" /></span>
          <div className="evo-first-run-copy">
            <h2>{t('能力进化，从第一次对话开始')}</h2>
            <p>{t('它会把你反复交代的做法沉淀成技能，把值得长期记住的偏好写进记忆。你不需要先在这里配置什么，正常使用对话就好；如果开启了「写入审批」，进入待确认流程的写入才会停在「待我确认」；重复技能的合并另由「合并审批」控制。')}</p>
            <div className="evo-first-run-steps">
              <div className="evo-first-step"><b>{t('1 · 在对话里交代一件事')}</b><span>{t('比如「以后周报都按这个结构来：本周进展、风险、下周计划」。')}</span></div>
              <div className="evo-first-step"><b>{t('2 · 模型写入或整理')}</b><span>{t('默认直接保存；开启「写入审批」后，进入待我确认的写入才会先等你确认；重复技能的合并另由「合并审批」控制（默认关闭时直接合并）。')}</span></div>
              <div className="evo-first-step"><b>{t('3 · 回到这里查看')}</b><span>{t('回到总览能看技能、记忆和提醒；有需要你拍板的事会出现在「待我确认」，其余按侧栏按需查看。')}</span></div>
            </div>
            <div className="evo-first-run-actions">
              <Button type="button" variant="accent" onClick={props.onStart}>{t('去对话里开始')}</Button>
              <Button type="button" variant="ghost" aria-expanded={props.examplesOpen ? 'true' : 'false'} onClick={() => props.onToggle()}>{t('先看看例子')}</Button>
            </div>
            {props.chatNotice !== null ? <div className="evo-notice warn" role="status">{props.chatNotice}</div> : null}
            <div className={props.examplesOpen ? 'evo-empty-guide is-shown' : 'evo-empty-guide'}>
              <b>{t('一句自然的开场就够了')}</b>
              <p>{t('例如：「以后帮我写周报时，都按这个结构来：本周进展、风险、下周计划。」模型会把可复用的做法记下来；默认直接保存，如果在设置里开启了「写入审批」，进入「待我确认」的写入会停下来等你决定；重复技能的合并由「合并审批」单独控制。')}</p>
            </div>
            <div className="evo-first-run-facts">
              <span>{t('当前还没有内容')}</span>
              <span>{t('技能')} <b>0</b></span><span>{t('记忆条目')} <b>0</b></span><span>{t('待我确认')} <b>0</b></span><span>{t('合并待批')} <b>0</b></span><span>{t('复核发现')} <b>0</b></span><span>{t('健康提醒')} <b>0</b></span>
            </div>
          </div>
        </div>
)
}

function buildStats(model: NonNullable<ReturnType<typeof buildOverviewModel>>, openView: ViewProps['openView'], t: ReturnType<typeof useT>): StatItem[] {
  const { counts } = model
  const val = (n: number | null | undefined): string => n === null || n === undefined ? '—' : String(n)
  const tone = (n: number | null | undefined, gate: 'warn' | 'muted'): 'warn' | 'muted' | 'default' => n === null || n === undefined ? 'muted' : n > 0 ? (gate === 'warn' ? 'warn' : 'default') : 'muted'
  const hint = (n: number | null | undefined, text: string): string => n === null || n === undefined ? t('暂时读不到') : text
  return [
    { key: 'skills', label: t('技能'), value: val(counts.skills), hint: hint(counts.skills, t('已收录的技能数量')), openLabel: t('打开 →'), ariaLabel: t('a11y.openSkills'), tone: counts.skills === 0 ? 'muted' : 'default', stacked: true, onOpen: () => openView('skills', { focusHeading: true }) },
    { key: 'memory', label: t('记忆条目'), value: val(counts.memory), hint: hint(counts.memory, t('长期记忆与用户画像的条目数')), openLabel: t('打开 →'), ariaLabel: t('a11y.openMemory'), tone: counts.memory === 0 ? 'muted' : 'default', stacked: true, onOpen: () => openView('memory', { focusHeading: true }) },
    { key: 'pending', label: t('待我确认'), value: val(counts.pending), hint: hint(counts.pending, t('需要你批准或拒绝的写入')), openLabel: t('打开 →'), ariaLabel: t('a11y.openApproval'), tone: tone(counts.pending, 'warn'), stacked: true, onOpen: () => openView('approval', { focusHeading: true }) },
    { key: 'merge', label: t('合并待批'), value: val(counts.merge), hint: hint(counts.merge, t('等待你决定的合并建议')), openLabel: t('打开 →'), ariaLabel: t('a11y.openMerge'), tone: tone(counts.merge, 'warn'), stacked: true, onOpen: () => openView('merge', { focusHeading: true }) },
    { key: 'review', label: t('复核发现'), value: val(counts.review), hint: hint(counts.review, t('复核指出的待看问题')), openLabel: t('打开 →'), ariaLabel: t('a11y.openReview'), tone: tone(counts.review, 'warn'), stacked: true, onOpen: () => openView('review', { focusHeading: true }) },
    { key: 'health', label: t('健康提醒'), value: val(counts.health), hint: hint(counts.health, t('健康检查里标为注意或需整理的技能')), openLabel: t('打开 →'), ariaLabel: t('a11y.openHealth'), tone: tone(counts.health, 'warn'), stacked: true, onOpen: () => openView('health', { focusHeading: true }) },
  ]
}
