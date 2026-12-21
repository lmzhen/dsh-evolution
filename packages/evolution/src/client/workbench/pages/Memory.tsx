import { useState, type ReactNode } from 'react'
import { q } from '../../core/queries.ts'
import { buildMemoryModel } from '../../models/memory.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Glyph, HeadTabs, Pill, StatRow, TechDetails, type StatItem } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useQuery, useUi } from '../hooks.tsx'
import { useRuntime, useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'

export function MemoryPage(props: ViewProps): ReactNode {
  const t = useT()
  const runtime = useRuntime()
  const [ui, patchUi] = useUi('memory')
  const memory = useQuery(q.memory, ui.kind)
  const [chatNotice, setChatNotice] = useState<string | null>(null)
  const kind = ui.kind
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'memory'
  const frame = {
    view: 'memory' as const,
    title: t('记忆'),
    lede: t('长期记忆与用户画像的当前内容、预算和写入记录。'),
    focusHeading,
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
  }
  const tabs = <HeadTabs label={t('记忆类型')} active={ui.kind} onSelect={(id) => { patchUi({ kind: id === 'user' ? 'user' : 'memory' }); setChatNotice(null) }} tabs={[{ id: 'memory', label: t('长期记忆') }, { id: 'user', label: t('用户画像') }]} />
  const actions = <>{tabs}<Button type="button" loading={memory.snapshot.refreshing} onClick={() => memory.refresh()}>{t('common.refresh')}</Button></>
  const data = memory.snapshot.data
  if (data === undefined && memory.snapshot.status === 'loading') return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  if (data === undefined && memory.snapshot.status === 'failed' && memory.snapshot.failure !== undefined) return <PageFrame {...frame} actions={actions}><FailureBlock failure={memory.snapshot.failure} onRetry={() => memory.retry()} /></PageFrame>
  if (data === undefined) return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  const model = buildMemoryModel(data, kind, t)
  const startChat = (): void => {
    const result = runtime.chat.startNewSession()
    if (!result.ok) setChatNotice(t(result.reason === 'failed' ? '未能打开新会话，请点击左侧「新会话」重试。' : '请点击平台左侧「新会话」开始对话。'))
    else setChatNotice(null)
  }
  const stats: StatItem[] = [
    { key: 'state', label: t('记忆状态'), value: <Pill tone={model.stateTone}>{model.stateLabel}</Pill> },
    { key: 'budget', label: t('预算'), value: model.budgetText },
    { key: 'chars', label: t('字符数'), value: model.charsText },
    { key: 'file', label: t('文件'), value: <span className="evo-mono evo-text">{model.fileText}</span> },
  ]
  return (
    <PageFrame {...frame} actions={actions}>
      {memory.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      <div className="evo-reading">
        <p className="evo-health-intro">{model.intro}</p>
        <StatRow items={stats} />
        <div className="evo-meter-row">
          <span className="evo-meter-label">{t('预算进度')}</span>
          <div className="evo-meter" role="progressbar" aria-label={t('预算进度')} aria-valuemin={0} aria-valuemax={model.limit > 0 ? model.limit : 1} aria-valuenow={model.used} aria-valuetext={t('已用 {used} / {limit}', { used: model.used, limit: model.limit > 0 ? model.limit : '∞' })}><i style={{ width: Math.min(100, Math.max(0, model.percent)) + '%' }} /></div>
          <span className="evo-meter-value">{model.percent}%</span>
        </div>
        {model.overBy !== null ? <div className="evo-notice warn" role="status">{model.tokenMode ? t('已超出预算 {n} token，请精简内容。', { n: model.overBy }) : t('已超出预算 {n} 字，请精简内容。', { n: model.overBy })}</div> : null}
        {model.empty ? (
          <div className="evo-empty-main">
            <div className="evo-empty">
              <div className="evo-empty-glyph" aria-hidden="true"><Glyph kind="doc" /></div>
              <h3>{model.emptyTitle}</h3>
              <p>{model.emptyHint}</p>
              <div className="evo-empty-actions"><Button type="button" variant="accent" onClick={startChat}>{t('去对话里开始')}</Button></div>
              {chatNotice !== null ? <div className="evo-notice warn" role="status">{chatNotice}</div> : null}
            </div>
          </div>
        ) : (
          <>
            <div className="evo-section-line"><h2 className="evo-section-title">{t('当前条目')}</h2><span className="evo-section-hint">{t('{n} 条', { n: model.entries.length })}</span></div>
            <div className="evo-entry-list">
              {model.entries.map((entry) => (
                <div key={entry.index} className="evo-entry">
                  <div className="evo-entry-meta">{t('第 {n} 条 · {chars} 字符', { n: entry.index + 1, chars: entry.chars })}</div>
                  <p className="evo-entry-text">{entry.text}</p>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="evo-flat-section"><h3>{t('写入记录')}</h3><p>{t('写入记录暂未启用；这里只显示当前内容与预算。')}</p></div>
        <div className="evo-flat-section">
          <h3>{t('怎么写记忆')}</h3>
          <p>{t('在对话里让模型记住一件事，或由模型在后台更新记忆（添加、替换或删除）；写入后这里会显示新条目。')}</p>
          <p>{t('这个页面只读；写入由模型在后台完成。')}</p>
          <TechDetails title={t('技术详情')}>{t('写入工具：memory（添加 / 替换 / 删除）')}</TechDetails>
        </div>
      </div>
    </PageFrame>
  )
}
