import { useState, type ReactNode } from 'react'
import { q } from '../../core/queries.ts'
import { buildHealthModel, type HealthModel, type HealthRowView } from '../../models/health.ts'
import type { Translate } from '../../i18n/index.ts'
import { signalSummary } from '../../models/health.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { CopyButton, EmptyState, Glyph, Pill, TechDetails, cx } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useQuery, useUi } from '../hooks.tsx'
import { useRuntime, useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'

const HEALTH_PROMPT = '把我刚才核对发布的步骤整理成一个技能。'

export function HealthPage(props: ViewProps): ReactNode {
  const t = useT()
  const runtime = useRuntime()
  const rowsData = useQuery(q.healthRows, undefined)
  const maintenance = useQuery(q.maintenance, undefined)
  const skills = useQuery(q.skillsList, undefined)
  const [ui, patchUi] = useUi('health')
  const [examples, patchExamples] = useUi('examples')
  const [showPrompt, setShowPrompt] = useState(false)
  const refresh = (): void => { rowsData.refresh(); maintenance.refresh(); skills.refresh() }
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'health'
  const frame = {
    view: 'health' as const,
    title: t('健康检查'),
    lede: t('技能库的结构化检查：问题优先；读不出来的技能会单独标出，不会被当作健康。'),
    focusHeading,
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
  }
  const actions = <Button type="button" loading={rowsData.snapshot.refreshing || maintenance.snapshot.refreshing || skills.snapshot.refreshing} onClick={refresh}>{t('common.refresh')}</Button>
  if (rowsData.snapshot.data === undefined && rowsData.snapshot.status === 'loading') return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  if (rowsData.snapshot.data === undefined && rowsData.snapshot.status === 'failed' && rowsData.snapshot.failure !== undefined) return <PageFrame {...frame} actions={actions}><FailureBlock failure={rowsData.snapshot.failure} onRetry={refresh} /></PageFrame>
  if (rowsData.snapshot.data === undefined) return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  const model = buildHealthModel({ rowsData: rowsData.snapshot.data, healthFacts: maintenance.snapshot.data?.facts.health, skills: skills.snapshot.data?.skills, filter: ui.filter, query: ui.query, readAt: rowsData.snapshot.data.readAt, t })
  const signalsSummary = signalSummary(model.signals, t, 'health')
  const startCreate = (): void => { runtime.chat.startNewSession({ prompt: HEALTH_PROMPT }); setShowPrompt(true) }
  const content = model.mode === 'unavailable'
    ? <HealthUnavailable model={model} onRetry={refresh} t={t} />
    : model.mode === 'empty'
      ? <HealthEmpty model={model} examplesOpen={examples.health} signalsExpanded={ui.signalsExpanded} showPrompt={showPrompt} onToggleExample={() => patchExamples({ health: !examples.health })} onToggleSignals={() => patchUi({ signalsExpanded: !ui.signalsExpanded })} onCreate={startCreate} t={t} />
      : (
    <div className="evo-view-pad">
      {rowsData.snapshot.refreshFailure !== undefined || maintenance.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      {model.partialLines.length > 0 ? (
        <div className="evo-banner warn" role="status">
          <div className="evo-banner-main"><span className="evo-ring" aria-hidden="true">!</span><span>{t('部分检查完成')}</span></div>
          <div className="evo-banner-side">{model.partialLines.join(' ')} <TechDetails title={t('技术详情')}>{JSON.stringify({ reasons: model.scan.reasons, unreadable: model.scan.unreadable, supportUnknown: model.scan.supportUnknown, supportIncomplete: model.scan.supportIncomplete }, null, 2)}</TechDetails></div>
        </div>
      ) : null}
      {model.truncatedText !== undefined ? <div className="evo-notice warn" role="status">{model.truncatedText} <span className="evo-tiny">{t('列表计数仅统计已列出技能。')}</span></div> : null}
      {model.unreadableHint !== undefined ? <div className="evo-notice warn" role="status">{model.unreadableHint}</div> : null}
      {model.healthComplete ? <div className="evo-quiet-line"><i className="evo-quiet-dot" aria-hidden="true" />{t('健康检查全部正常，没有需要处理的问题。')}</div> : null}
      <div className="evo-filter-pills" role="group" aria-label={t('筛选状态')}>
        {([['all', '全部', 'neutral'], ['healthy', '正常', 'ok'], ['attention', '只看需处理', 'warn'], ['unreadable', '无法读取', 'error']] as const).map(([id, label, tone]) => (
          <button key={id} type="button" className={cx('evo-filter-pill', ui.filter === id && 'is-active')} data-tone={tone} aria-pressed={ui.filter === id ? 'true' : 'false'} onClick={() => patchUi({ filter: id, query: '' })}><b>{id === 'all' ? model.counts.all : id === 'healthy' ? model.counts.healthy : id === 'attention' ? model.counts.attention : model.counts.unreadable}</b> {t(label)}</button>
        ))}
      </div>
      <div className="evo-section-line">
        <h2 className="evo-section-title">{t('技能')}</h2>
        <div className="evo-health-controls">
          <span className="evo-section-hint">{t('{n} 个技能 · 问题优先', { n: model.rows.length })}</span>
          <input type="search" className="evo-health-search" placeholder={t('筛选技能')} aria-label={t('筛选技能')} value={ui.query} onChange={(event) => patchUi({ query: event.target.value })} />
        </div>
      </div>
      {model.rows.length === 0 ? <div className="evo-empty"><p>{t('没有符合条件的技能。')}</p><div className="evo-empty-actions"><Button type="button" size="sm" onClick={() => patchUi({ filter: 'all', query: '' })}>{t('清空筛选')}</Button></div></div> : model.rows.map((row) => <HealthRowView key={row.name} row={row} onOpen={() => props.openSkill(row.name)} t={t} />)}
      <div className="evo-flat-section"><h3>{t('按规则汇总')}</h3>{model.ruleLines.length === 0 ? <p>{t('没有规则命中。')}</p> : model.ruleLines.map((line, i) => <p key={i}>{line}</p>)}</div>
      <div className="evo-table-card">
        <div className="evo-table-head"><strong>{t('健康信号')}</strong><span>{signalsSummary}</span></div>
        <div className="evo-table-wrap"><table><thead><tr><th>{t('信号')}</th><th>{t('结果')}</th><th className="evo-num">{t('数量')}</th><th>{t('说明')}</th></tr></thead>
          <tbody>{model.signals.key.map((sig) => <tr key={sig.id}><td>{sig.label}</td><td><Pill tone={sig.tone === 'warn' ? 'warn' : sig.tone === 'ok' ? 'ok' : 'neutral'}>{sig.result}</Pill></td><td className="evo-num">{sig.value}</td><td>{sig.note}</td></tr>)}</tbody>
        </table></div>
        <div className="evo-facts-map"><details className="evo-tech"><summary>{t('查看其余 8 项信号')}</summary><div className="evo-tech-body">{model.signals.folded.map((sig) => `${sig.label}：${sig.result} · ${sig.value}`).join('\n')}</div></details></div>
      </div>
      <TechDetails title={t('技术详情：原始状态与读数')}>{JSON.stringify({ scan: model.scan, rows: rowsData.snapshot.data.rows, library: model.library }, null, 2)}</TechDetails>
      <p className="evo-footnote">{t('健康检查只读，不会改动任何技能或数据；需要调整描述或设置时，请回到技能库或设置。')}</p>
    </div>
  )
  return <PageFrame {...frame} headNote={model.headNote} actions={actions}>{content}</PageFrame>
}

function HealthUnavailable(props: { readonly model: HealthModel; readonly onRetry: () => void; readonly t: Translate }): ReactNode {
  const { t, model } = props
  return (
    <div className="evo-view-pad">
      <div className="evo-banner warn" role="alert"><div className="evo-banner-main"><span className="evo-ring" aria-hidden="true">!</span><span>{t('暂时读不到健康检查结果，请稍后重试。')}</span></div></div>
      {model.partialLines.length > 0 ? <ul className="evo-plan-grid">{model.partialLines.map((line, i) => <li key={i} className="evo-plan-row"><span className="evo-plan-v">{line}</span></li>)}</ul> : null}
      <div className="evo-actions"><Button type="button" onClick={props.onRetry}>{t('重新检查')}</Button><span className="evo-tiny">{t('这里只读检查，不会改动任何技能或数据。')}</span></div>
      <TechDetails title={t('技术详情：扫描原始读数')}>{JSON.stringify(model.scan, null, 2)}</TechDetails>
    </div>
  )
}
function HealthEmpty(props: { readonly model: HealthModel; readonly examplesOpen: boolean; readonly signalsExpanded: boolean; readonly showPrompt: boolean; readonly onToggleExample: () => void; readonly onToggleSignals: () => void; readonly onCreate: () => void; readonly t: Translate }): ReactNode {
  const { t, model } = props
  return (
    <div className="evo-view-pad">
      <div className="evo-empty-main">
        <EmptyState
          glyph={<Glyph kind="check" />}
          title={t('还没有可检查的技能')}
          actions={<>
            <Button type="button" variant="accent" onClick={props.onCreate}>{t('去对话里创建技能')}</Button>
            <Button type="button" variant="ghost" aria-expanded={props.examplesOpen ? 'true' : 'false'} onClick={() => props.onToggleExample()}>{t('看一个例子')}</Button>
          </>}
          guide={{ open: props.examplesOpen, toggle: <b>{t('创建第一个技能后，这里会自动出现检查结果')}</b>, children: <p>{t('例如对模型说：「把我刚才核对发布的步骤整理成一个技能。」创建后，健康检查会查看结构、长度、引用和使用情况，读不出来的技能会单独标出。')}</p> }}
        >
          <p>{t('健康检查会查看技能的结构、长度、引用和使用情况。当模型在对话里创建第一个技能后，这里会自动出现检查结果。')}</p>
          {props.showPrompt ? (
            <div className="evo-chat-fallback">
              <p>{t('已把引导语交给平台尝试追加到新会话草稿；如果输入框里没有出现，请复制下面这句话，点左侧「新会话」后粘贴发送。')}</p>
              <pre>{HEALTH_PROMPT}</pre>
              <div className="evo-actions"><CopyButton label={t('common.copyPrompt')} copiedLabel={t('common.copied')} failedLabel={t('common.copyFailed')} text={HEALTH_PROMPT} /></div>
            </div>
          ) : null}
        </EmptyState>
      </div>
      <div className="evo-soft-card">
        <div className="evo-soft-copy">
          <p><b>{t('健康信号')}</b>：{model.emptySummary}</p>
          <div className="evo-actions"><Button type="button" size="sm" aria-expanded={props.signalsExpanded ? 'true' : 'false'} onClick={() => props.onToggleSignals()}>{t('展开信号（只读）')}</Button></div>
          {props.signalsExpanded ? <div className="evo-empty-guide is-shown"><b>{t('已检查的 {n} 项', { n: model.emptyChecked.length })}</b><p>{model.emptyChecked.map((s) => s.result === t('未知') ? t('{label}：{result}（暂无数据）', { label: s.label, result: s.value }) : t('{label}：{result}', { label: s.label, result: s.result })).join(' · ')}。{t('其余 {n} 项未运行，等待第一个技能创建后再检查。', { n: model.emptyNotRun })}</p></div> : null}
        </div>
      </div>
    </div>
  )
}
function HealthRowView(props: { readonly row: HealthRowView; readonly onOpen: () => void; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { row, t } = props
  const warningTone = row.tone === 'ok' ? 'ok' : row.tone === 'danger' ? 'danger' : row.verdict === 'healthy' ? 'ok' : 'warn'
  return (
    <div className="evo-health-row">
      <button type="button" className="evo-link evo-health-name" onClick={props.onOpen}>{row.name}</button>
      <div className="evo-pill-row"><Pill tone={warningTone}>{row.verdictLabel}</Pill>{row.protectedBy !== null ? <Pill tone="neutral">{t('受保护')}</Pill> : null}</div>
      <span className="evo-health-dims">{row.dims === '' ? '—' : row.dims}</span>
      <div className="evo-health-actions"><Button type="button" size="sm" onClick={props.onOpen}>{t('查看技能')}</Button></div>
      <div className="evo-health-findings">
        {row.warningPills.map((p, i) => <Pill key={'w' + i} tone={p.tone}>{p.text}</Pill>)}
        {row.findingPills.map((text, i) => <Pill key={'f' + i} tone="neutral">{text}</Pill>)}
        {row.note !== undefined ? <span className="evo-signal-note">{row.note}</span> : null}
        {row.unreadable ? <span className="evo-signal-note">{t('内容读取失败，所以无法判断（不是通过）。')}</span> : null}
      </div>
    </div>
  )
}
