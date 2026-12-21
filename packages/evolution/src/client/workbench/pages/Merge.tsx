import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { MergeRow } from '../../../shared/contract.ts'
import { formatDateTime } from '../../core/format.ts'
import { mergeRowsDef } from '../../core/cursor.ts'
import { q } from '../../core/queries.ts'
import { mergeDecisionDef } from '../../models/commands.ts'
import { mergeActionReason, mergeBodyTextModel, mergeProgressLabel, mergeRationale, mergeSides, mergeSummary, mergeTarget, mergeTitle, type MergeBodyModel } from '../../models/merge.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Glyph, QueueTabs, TechDetails, cx } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useCommands, useConfigForm, useCursorQuery, useQuery, useUi } from '../hooks.tsx'
import { useLang, useRuntime, useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'
import type { MergeQueue, WorkbenchUiState } from '../ui-state.ts'
import type { CommandsHandle } from '../../core/commands.ts'
import type { Translate } from '../../i18n/index.ts'
import type { Dispatch, SetStateAction } from 'react'

const QUEUES: readonly { readonly id: MergeQueue; readonly label: string }[] = [
  { id: 'verify', label: '待复核' }, { id: 'pending', label: '合并待确认' }, { id: 'fuse', label: '待合并' }, { id: 'skipped', label: '已忽略' },
]

interface MergeDecisionCtx { readonly commands: CommandsHandle; readonly t: Translate; readonly runtime: ReturnType<typeof useRuntime>; readonly patchMerge: (patch: Partial<WorkbenchUiState['merge']>) => void; readonly setNotice: Dispatch<SetStateAction<{ readonly tone: 'ok' | 'error'; readonly text: string } | null>>; readonly setSessionHint: Dispatch<SetStateAction<boolean>> }
async function runMergeDecision(ctx: MergeDecisionCtx, row: MergeRow, verb: 'approve' | 'reject'): Promise<void> {
  ctx.setNotice(null); ctx.setSessionHint(false)
  const sessionId = ctx.runtime.sessionId()
  const params = { rowId: row.id, verb, ...(sessionId === undefined ? {} : { sessionId }) }
  await ctx.commands.run(mergeDecisionDef, params, {
    onSuccess: () => { ctx.setNotice({ tone: 'ok', text: verb === 'approve' ? ctx.t('已批准合并。') : ctx.t('暂不合并。') }); ctx.patchMerge({ openRowId: null, excerptExpanded: false }) },
    onFailure: (failure) => { if (failure.code !== undefined && /SESSION|LIVE/.test(failure.code)) ctx.setSessionHint(true) },
  })
}

export function MergePage(props: ViewProps): ReactNode {
  const t = useT()
  const lang = useLang()
  const runtime = useRuntime()
  const mergeView = useQuery(q.mergeView, undefined)
  const form = useConfigForm('merge')
  const [ui, patchMerge] = useUi('merge')
  const effectiveExpired = ui.queue === 'pending' && ui.expiredOnly
  const cursor = useCursorQuery(mergeRowsDef, { queue: ui.queue, expired: effectiveExpired })
  const commands = useCommands(lang)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [sessionHint, setSessionHint] = useState(false)
  const [historyRefresh, setHistoryRefresh] = useState(0)
  const counts = mergeView.snapshot.data?.counts
  const hasMergeQueue = counts !== undefined && counts.verify + counts.pending + counts.fuse + counts.skipped > 0
  const showHistory = hasMergeQueue || ui.historyOpen
  const expiredCount = mergeView.snapshot.data?.expired.length ?? 0
  const rows = cursor.snapshot.rows
  const enabled = form?.value?.mergeApproval === true
  const showExpiredToggle = ui.queue === 'pending' && (expiredCount > 0 || ui.expiredOnly)
  const mergeEnabled = enabled
  const refresh = (): void => { mergeView.refresh(); cursor.refresh(); setHistoryRefresh((n) => n + 1) }
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'merge'
  const lede = mergeEnabled
    ? t('合并审批已开启：待确认的合并先由你拍板，其余队列按需查看。合并会保留一份技能，旧名字归档后仍可恢复。')
    : t('开启「合并审批」后，待确认的合并才会由你拍板；其余队列按需查看。')
  const frame = {
    view: 'merge' as const, title: t('合并建议'), lede, focusHeading,
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
  }
  const actions = <MergeActions showHistory={showHistory} historyOpen={ui.historyOpen} onToggleHistory={() => patchMerge({ historyOpen: !ui.historyOpen })} refreshing={mergeView.snapshot.refreshing || cursor.snapshot.refreshing} onRefresh={refresh} t={t} />
  const initialLoading = (mergeView.snapshot.data === undefined && mergeView.snapshot.status === 'loading') || (rows.length === 0 && cursor.snapshot.loading)
  if (initialLoading) return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  if (mergeView.snapshot.data === undefined && mergeView.snapshot.status === 'failed' && mergeView.snapshot.failure !== undefined) return <PageFrame {...frame} actions={actions}><FailureBlock failure={mergeView.snapshot.failure} onRetry={refresh} /></PageFrame>
  if (rows.length === 0 && cursor.snapshot.failure !== undefined) return <PageFrame {...frame} actions={actions}><FailureBlock failure={cursor.snapshot.failure} onRetry={() => cursor.retry()} /></PageFrame>
  const selectQueue = (queue: MergeQueue): void => {
    patchMerge({ queue, expiredOnly: false, openRowId: null, excerptExpanded: false })
    setNotice(null); setSessionHint(false)
  }
  const decisionCtx: MergeDecisionCtx = { commands, t, runtime, patchMerge, setNotice, setSessionHint }
  const commandError = commands.notice !== null && commands.notice.tone === 'error' ? commands.notice.text : undefined
  return (
    <PageFrame {...frame} actions={actions}>
      <MergeNotices refreshFailed={mergeView.snapshot.refreshFailure !== undefined || cursor.snapshot.refreshFailure !== undefined} notice={notice} sessionHint={sessionHint} commandError={commandError} t={t} />
      {ui.historyOpen ? <MergeHistoryPanel refreshToken={historyRefresh} t={t} /> : null}
      <div className="evo-queue-head">
        <QueueTabs label={t('合并队列')} active={ui.queue} onSelect={(id) => { if (id === 'verify' || id === 'pending' || id === 'fuse' || id === 'skipped') selectQueue(id) }} tabs={QUEUES.map((queue) => ({ id: queue.id, label: t(queue.label), count: counts?.[queue.id] ?? 0 }))} />
        {showExpiredToggle ? <button type="button" className={cx('evo-queue-filter', ui.expiredOnly && 'is-active')} aria-pressed={ui.expiredOnly ? 'true' : 'false'} onClick={() => patchMerge({ expiredOnly: !ui.expiredOnly, openRowId: null, excerptExpanded: false })}>{t('只看已过期')}</button> : null}
      </div>
      {rows.length === 0 ? (<MergeEmpty counts={counts} onOpenSkills={() => props.openView('skills', { focusHeading: true })} t={t} />) : (
        <>
          <div className="evo-decision-list">
            {rows.map((row) => {
              const expired = row.expired === true || row.state === 'skipped'
              const pill = expired ? <span className="evo-pill neutral">{t('已过期')}</span> : row.state === 'approved' ? <span className="evo-pill ok">{t('已批准')}</span> : row.queue === 'pending' && row.state === 'pending' ? <span className="evo-pill info">{t('待你决定')}</span> : row.queue === 'verify' ? <span className="evo-pill neutral">{t('待复核')}</span> : row.queue === 'fuse' ? <span className="evo-pill info">{t('待合并')}</span> : <span className="evo-pill neutral">{t('已忽略')}</span>
              const target = mergeTarget(row)
              const canDecide = mergeActionReason(row) === null
              const pairKey = row.id
              return (
                <article key={row.id} className={cx('evo-decision', expired && 'is-expired')}>
                  <div className="evo-decision-head"><h2 className="evo-decision-title">{mergeTitle(row, t)}</h2>{pill}</div>
                  <p className="evo-decision-summary">{mergeSummary(row, t)}</p>
                  <p className="evo-merge-rationale"><b>{t('理由')}</b> · {mergeRationale(row, t)}</p>
                  <dl className="evo-facts-grid">
                    <dt>{row.mode === 'create-umbrella' ? t('合并到') : t('合并到')}</dt><dd>{target}</dd>
                    <dt>{t('置信度')}</dt><dd>{row.confidence === undefined ? '—' : Math.round(row.confidence * 100) + '%'}</dd>
                    <dt>{t('当前进度')}</dt><dd>{mergeProgressLabel(row, t)}</dd>
                    <dt>{t('创建于')}</dt><dd>{formatDateTime(row.createdAt)}</dd>
                    <dt>{t('暂存到期')}</dt><dd>{row.expiresAt === null ? '—' : expired ? t('已过期') : formatDateTime(row.expiresAt)}</dd>
                  </dl>
                  {row.queue !== 'skipped' ? (
                    <details open={ui.openRowId === pairKey ? ui.pairOpen : true} onToggle={(event) => { const openNow = event.currentTarget.open; if (openNow !== (ui.openRowId === pairKey ? ui.pairOpen : true)) patchMerge({ openRowId: pairKey, pairOpen: openNow }) }}>
                      <summary className="evo-decision-hint">{t('双方正文（来源侧为节选）')}</summary>
                      <MergePair row={row} excerptExpanded={ui.excerptExpanded} onToggleExcerpt={(next) => patchMerge({ excerptExpanded: next })} onOpenSkill={props.openSkill} t={t} />
                    </details>
                  ) : null}
                  <TechDetails title={t('技术详情')}>{`stage: ${row.stage ?? '—'} · queue: ${row.queue} · state: ${row.state} · confidence: ${row.confidence ?? '—'} · createdAt: ${formatDateTime(row.createdAt)}`}</TechDetails>
                  {expired ? <p className="evo-decision-hint">{t('这条合并建议已过期，不会再执行。')}</p> : null}
                  {canDecide ? (
                    <div className="evo-decision-actions">
                      <Button type="button" variant="ink" loading={commands.busy === 'merge.decision:'} disabled={commands.busy !== null && commands.busy !== 'merge.decision:'} onClick={() => { void runMergeDecision(decisionCtx, row, 'approve') }}>{t('批准合并')}</Button>
                      <Button type="button" loading={commands.busy === 'merge.decision:'} disabled={commands.busy !== null && commands.busy !== 'merge.decision:'} onClick={() => { void runMergeDecision(decisionCtx, row, 'reject') }}>{t('暂不合并')}</Button>
                    </div>
                  ) : null}
                </article>
              )
            })}
          </div>
          {cursor.snapshot.moreFailure !== undefined ? <div className="evo-notice warn" role="status">{t('加载更多失败，请重试。')}</div> : null}
          {cursor.snapshot.nextCursor !== null ? <div className="evo-actions"><Button type="button" size="sm" loading={cursor.snapshot.loadingMore} onClick={() => cursor.loadMore()}>{t('加载更多')}</Button>{cursor.snapshot.moreFailure !== undefined ? <Button type="button" size="sm" onClick={() => cursor.retryMore()}>{t('重试')}</Button> : null}</div> : null}
          <p className="evo-footnote">{t('这里只处理确实重复的技能；单纯追加内容属于对已有技能的内容调整，不会进入合并队列。开启「合并审批」后，待批合并会同时出现在「待我确认」与「合并建议」，两处是同一决定。')}</p>
        </>
      )}
    </PageFrame>
  )
}

function MergeActions(props: { readonly showHistory: boolean; readonly historyOpen: boolean; readonly onToggleHistory: () => void; readonly refreshing: boolean; readonly onRefresh: () => void; readonly t: Translate }): ReactNode {
  return (
    <>
      {props.showHistory ? <Button type="button" onClick={props.onToggleHistory} aria-expanded={props.historyOpen ? 'true' : 'false'}>{props.historyOpen ? props.t('收起历史') : props.t('查看历史')}</Button> : null}
      <Button type="button" loading={props.refreshing} onClick={props.onRefresh}>{props.t('common.refresh')}</Button>
    </>
  )
}

function MergeNotices(props: { readonly refreshFailed: boolean; readonly notice: { readonly tone: 'ok' | 'error'; readonly text: string } | null; readonly sessionHint: boolean; readonly commandError: string | undefined; readonly t: Translate }): ReactNode {
  const { t } = props
  return (
    <>
      {props.refreshFailed ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      {props.notice !== null ? <div className="evo-notice ok" role="status">{props.notice.text}</div> : null}
      {props.sessionHint ? <div className="evo-notice warn" role="status">{t('合并决定需要当前会话；请打开一个会话后重试，或到「待我确认」处理。')}</div> : null}
      {props.commandError !== undefined && props.sessionHint === false ? <div className="evo-notice danger" role="alert">{props.commandError}</div> : null}
    </>
  )
}
function MergeEmpty(props: { readonly counts: { readonly verify: number; readonly pending: number; readonly fuse: number; readonly skipped: number } | undefined; readonly onOpenSkills: () => void; readonly t: Translate }): ReactNode {
  const { t, counts } = props
  return (
        <div className="evo-empty-main">
          <div className="evo-empty">
            <div className="evo-empty-glyph" aria-hidden="true"><Glyph kind="doc-plus" /></div>
            <h3>{t('没有需要合并的建议')}</h3>
            <p>{t('这里只处理确实重复的技能；单纯追加内容属于对已有技能的内容调整，不会进入合并队列。开启设置里的「合并审批」后，被判重复的技能才会停在「合并待确认」，由你决定是否合并；默认关闭时会按设置直接合并。')}</p>
            <div className="evo-empty-actions"><Button type="button" variant="accent" onClick={props.onOpenSkills}>{t('查看技能库')}</Button></div>
            <p className="evo-empty-meta">{t('待复核 {verify} · 合并待确认 {pending} · 待合并 {fuse} · 已忽略 {skipped}', { verify: counts?.verify ?? 0, pending: counts?.pending ?? 0, fuse: counts?.fuse ?? 0, skipped: counts?.skipped ?? 0 })}</p>
          </div>
        </div>
)
}
function MergePair(props: { readonly row: MergeRow; readonly excerptExpanded: boolean; readonly onToggleExcerpt: (next: boolean) => void; readonly onOpenSkill: (name: string) => void; readonly t: ReturnType<typeof useT> }): ReactNode {
  const sides = mergeSides(props.row)
  return (
    <div className="evo-pair-preview">
      {sides.map((side) => <MergeBodySide key={side.side} row={props.row} side={side} excerptExpanded={props.excerptExpanded} onToggleExcerpt={props.onToggleExcerpt} onOpenSkill={props.onOpenSkill} t={props.t} />)}
    </div>
  )
}
function MergeBodySide(props: { readonly row: MergeRow; readonly side: { readonly side: 'a' | 'b'; readonly name: string; readonly isTarget: boolean }; readonly excerptExpanded: boolean; readonly onToggleExcerpt: (next: boolean) => void; readonly onOpenSkill: (name: string) => void; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { t, side, row } = props
  const body = useQuery(q.mergeBody, { id: row.id, name: side.name, side: side.side })
  const data = body.snapshot.data
  const label = side.side === 'a' ? 'A' : 'B'
  return (
    <div className="evo-pair-side">
      <h4>{t('{side} 侧 · ', { side: label })}{side.side === 'a' || side.isTarget ? <span>{side.name}</span> : <button type="button" className="evo-link evo-pair-skill" onClick={() => props.onOpenSkill(side.name)}>{side.name}</button>}
        {data !== undefined ? <span className="evo-pair-note"> {(() => { const m = mergeBodyTextModel(data.text, data.truncated, data.totalBytes); return props.excerptExpanded && !m.truncated && !side.isTarget && m.totalChars > 51 ? t('全文 {n} 字', { n: m.totalChars }) : m.totalChars > 51 && (!side.isTarget || m.truncated) ? t('节选 51 / {n} 字', { n: m.totalChars }) : t('全文 {n} 字', { n: m.totalChars }) })()}</span> : null}
      </h4>
      {data === undefined && body.snapshot.status === 'loading' ? <p className="evo-tiny">{t('common.loading')}</p> : null}
      {data === undefined && body.snapshot.status === 'failed' && body.snapshot.failure !== undefined ? <p className="evo-tiny">{t('读取正文失败。')} <button type="button" className="evo-link" onClick={() => body.retry()}>{t('common.retry')}</button></p> : null}
      {data !== undefined ? <MergeBodyContent model={mergeBodyTextModel(data.text, data.truncated, data.totalBytes)} isSource={!side.isTarget} expanded={props.excerptExpanded} onExpand={() => props.onToggleExcerpt(true)} onCollapse={() => props.onToggleExcerpt(false)} onOpenSkill={() => props.onOpenSkill(side.name)} t={t} /> : null}
    </div>
  )
}
function MergeBodyContent(props: { readonly model: MergeBodyModel; readonly isSource: boolean; readonly expanded: boolean; readonly onExpand: () => void; readonly onCollapse: () => void; readonly onOpenSkill: () => void; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { model, t } = props
  if (model.unclosedFrontmatter) return <p className="evo-tiny">{t('内容在截断处未闭合，无法显示正文。')}</p>
  const excerpt = (props.isSource || model.truncated) && model.totalChars > 51 && !props.expanded
  const text = excerpt ? model.excerpt : model.full
  return (
    <>
      <p>{text}</p>
      {model.truncated ? <p className="evo-tiny">{t('正文较长，这里只显示已取回的部分（{total} 字节）；完整内容可在技能库查看。', { total: model.totalBytes })}</p> : null}
      {excerpt && !model.truncated ? <p className="evo-pair-open-row"><button type="button" className="evo-link evo-pair-open" onClick={props.onExpand}>{t('展开来源侧全文（{n} 字）', { n: model.totalChars })}</button><span className="evo-pair-note">{t('全文也可在技能库查看')}</span></p> : null}
      {!excerpt && !props.isSource && model.totalChars > 51 && !model.truncated ? <p className="evo-pair-open-row"><button type="button" className="evo-link evo-pair-open" onClick={props.onCollapse}>{t('收起为节选')}</button></p> : null}
    </>
  )
}
function MergeHistoryPanel(props: { readonly refreshToken: number; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { t } = props
  const history = useQuery(q.mergeHistory, undefined)
  const prev = useRef(props.refreshToken)
  useEffect(() => { if (props.refreshToken !== prev.current) { prev.current = props.refreshToken; history.refresh() } }, [props.refreshToken, history])
  const data = history.snapshot.data
  return (
    <div className="evo-table-card">
      <div className="evo-table-head"><strong>{t('合并历史')}</strong><span>{t('最近的决定与归档')}</span></div>
      {data === undefined && history.snapshot.status === 'loading' ? <div className="evo-view-pad"><LoadingBlock /></div> : null}
      {data === undefined && history.snapshot.status === 'failed' && history.snapshot.failure !== undefined ? <div className="evo-view-pad"><FailureBlock failure={history.snapshot.failure} onRetry={() => history.retry()} /></div> : null}
      {data !== undefined ? data.items.length === 0 ? <div className="evo-view-pad"><p className="evo-tiny">{t('还没有合并历史。')}</p></div> : (
        <div className="evo-table-wrap"><table><thead><tr><th>{t('技能')}</th><th>{t('动作')}</th><th>{t('原因')}</th><th>{t('归档时间')}</th></tr></thead><tbody>
          {data.items.map((item) => <tr key={item.name + item.archivedAt}><td className="evo-strong">{item.name}</td><td>{item.kind === 'merged' ? t('已合并') : t('已撤销')}</td><td>{item.reason}</td><td className="evo-nowrap">{formatDateTime(item.archivedAt)}</td></tr>)}
        </tbody></table></div>
      ) : null}
    </div>
  )
}
