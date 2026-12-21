import { useState, type ReactNode } from 'react'
import { formatDateTime } from '../../core/format.ts'
import { q } from '../../core/queries.ts'
import { curatorPause, curatorRunDef, curatorSuppress, curatorUnsuppress } from '../../models/commands.ts'
import { normalizeCurator, normalizeCuratorRun, plainCuratorResultReason, plainCuratorSummary, type CuratorRunResult, type CuratorRunSummaryView } from '../../models/curator.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Pill, cx, type PillTone } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useCommands, useQuery, useUi } from '../hooks.tsx'
import type { CommandsHandle } from '../../core/commands.ts'
import type { Translate } from '../../i18n/index.ts'
import { useLang, useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'

function runStatus(status: string | undefined, t: ReturnType<typeof useT>): { label: string; tone: PillTone } {
  switch (status) {
    case 'ok': case 'succeeded': case 'completed': case 'done': return { label: t('正常'), tone: 'ok' }
    case 'partial': return { label: t('部分完成'), tone: 'warn' }
    case 'failed': case 'error': return { label: t('失败'), tone: 'danger' }
    case 'skipped': return { label: t('已跳过'), tone: 'neutral' }
    case 'running': return { label: t('运行中'), tone: 'info' }
    case 'cancelled': return { label: t('已取消'), tone: 'neutral' }
    case 'interrupted': return { label: t('已中断'), tone: 'warn' }
    case 'deferred': return { label: t('稍后开始'), tone: 'neutral' }
    default: return { label: status === undefined || status === '' ? t('—') : status, tone: 'neutral' }
  }
}
function kindLabel(kind: string, t: ReturnType<typeof useT>): string {
  if (kind === 'stale') return t('过期')
  if (kind === 'archive') return t('归档')
  if (kind === 'reactivate') return t('重新启用')
  return kind
}
function lifecycleLabel(state: string, t: ReturnType<typeof useT>): string {
  if (state === 'stale') return t('已过时')
  if (state === 'archived') return t('已归档')
  return state
}
function failedParts(entry: string): { readonly name: string; readonly reason: string | undefined } {
  const m = /^(.*) \(([^()]*)\)$/.exec(entry)
  if (m === null) return { name: entry, reason: undefined }
  return { name: m[1]!.trim(), reason: m[2]!.trim() }
}
function ResultCard(props: { readonly result: CuratorRunResult; readonly onClose: () => void; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { t, result } = props
  const groups: { key: string; label: string; items: readonly { name: string; note?: string }[] }[] = [
    { key: 'stale', label: t('过期'), items: result.stale.map((name) => ({ name })) },
    { key: 'archived', label: t('归档'), items: result.archived.map((name) => ({ name })) },
    { key: 'pending', label: t('待确认'), items: result.pending.map((name) => ({ name })) },
    { key: 'consolidated', label: t('已合并'), items: result.consolidated.map((entry) => ({ name: entry })) },
    { key: 'failed', label: t('失败'), items: result.failed.map((entry) => { const p = failedParts(entry); return { name: p.name, ...(p.reason === undefined ? {} : { note: plainCuratorResultReason(t, p.reason) }) } }) },
  ]
  return (
    <div className="evo-soft-card">
      <div className="evo-soft-copy">
        <h2>{t('本次整理结果')}</h2>
        {groups.map((g) => (
          <div key={g.key} className="evo-flat-section">
            <h3>{g.label} · {g.items.length}</h3>
            {g.items.length === 0 ? <p className="evo-tiny">{t('没有需要处理的条目。')}</p> : <div className="evo-entry-list">{g.items.map((item, i) => (
              <div key={i} className="evo-curator-row"><span className="evo-name">{item.name}</span>{item.note !== undefined ? <span className="evo-meta">{item.note}</span> : null}</div>
            ))}</div>}
          </div>
        ))}
        <details className="evo-tech"><summary>{t('技术详情')}</summary><div className="evo-tech-body">{JSON.stringify(result, null, 2)}</div></details>
        <div className="evo-actions"><Button type="button" size="sm" onClick={props.onClose}>{t('收起结果')}</Button></div>
      </div>
    </div>
  )
}

interface CuratorActionCtx { readonly commands: CommandsHandle; readonly t: Translate; readonly paused: boolean; readonly setNotice: (n: { readonly tone: 'ok' | 'error'; readonly text: string } | null) => void }
async function togglePauseAction(ctx: CuratorActionCtx): Promise<void> {
  const { commands, t, paused, setNotice } = ctx
  setNotice(null)
  const result = await commands.run(curatorPause, { paused: !paused }, { onSuccess: (r) => { setNotice({ tone: 'ok', text: r.ok === false ? t('未能切换自动整理的状态，请稍后重试。') : paused ? t('已恢复自动整理。') : t('已暂停自动整理。') }) } })
  if (result !== undefined && result.ok !== false) setNotice({ tone: 'ok', text: paused ? t('已恢复自动整理。') : t('已暂停自动整理。') })
}
async function suppressAction(ctx: CuratorActionCtx, name: string): Promise<void> {
  const { commands, t, setNotice } = ctx
  setNotice(null)
  const result = await commands.run(curatorSuppress, { name }, { onSuccess: () => { setNotice({ tone: 'ok', text: t('不再整理「{name}」。', { name }) }) } })
  if (result !== undefined) setNotice({ tone: 'ok', text: t('不再整理「{name}」。', { name }) })
}
async function unsuppressAction(ctx: CuratorActionCtx, name: string): Promise<void> {
  const { commands, t, setNotice } = ctx
  setNotice(null)
  const result = await commands.run(curatorUnsuppress, { name }, { onSuccess: () => { setNotice({ tone: 'ok', text: t('恢复整理「{name}」。', { name }) }) } })
  if (result !== undefined) setNotice({ tone: 'ok', text: t('恢复整理「{name}」。', { name }) })
}

export function CuratorPage(props: ViewProps): ReactNode {
  const t = useT()
  const lang = useLang()
  const view = useQuery(q.curator, undefined)
  const commands = useCommands(lang)
  const [ui, patchUi] = useUi('curator')
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'curator'
  const refresh = (): void => { view.refresh() }
  const frame = {
    view: 'curator' as const,
    title: t('自动整理'),
    lede: t('自动整理的计划、不再整理的条目与技能生命周期；受保护的技能不会被动。'),
    focusHeading,
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
  }
  const actions = (
    <>
      <Button type="button" variant="accent" loading={commands.busy === 'curator.run:'} onClick={() => { void commands.run(curatorRunDef, {}, { onSuccess: (data) => { patchUi({ runResult: normalizeCuratorRun(data) }) } }) }}>{t('立即整理')}</Button>
      <Button type="button" loading={view.snapshot.refreshing} onClick={refresh}>{t('common.refresh')}</Button>
    </>
  )
  if (view.snapshot.data === undefined && view.snapshot.status === 'loading') return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  if (view.snapshot.data === undefined && view.snapshot.status === 'failed' && view.snapshot.failure !== undefined) return <PageFrame {...frame} actions={actions}><FailureBlock failure={view.snapshot.failure} onRetry={refresh} /></PageFrame>
  if (view.snapshot.data === undefined) return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  const data = normalizeCurator(view.snapshot.data)
  const paused = data.paused === true
  const runCount = data.runCount ?? 0
  const firstRun = runCount === 0 && (data.lastSummary === 'first-run-deferred' || data.lastSummary === undefined || data.runs.length === 0)
  const runs = data.runs.slice(0, 8)
  const noticeText = notice ?? (commands.notice === null ? null : { tone: commands.notice.tone === 'error' ? 'error' as const : 'ok' as const, text: commands.notice.text })
  const commandBusy = commands.busy
  const actionCtx: CuratorActionCtx = { commands, t, paused, setNotice }
  const lastResult = plainCuratorSummary(t, data.lastSummary)
  return (
    <PageFrame {...frame} actions={actions}>
      {view.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      {noticeText !== null ? <div className={cx('evo-notice', noticeText.tone === 'error' ? 'danger' : 'ok')} role={noticeText.tone === 'error' ? 'alert' : 'status'}>{noticeText.text}</div> : null}
      <div className="evo-handoff">
        <div className="evo-handoff-copy">
          <span className="evo-handoff-title">{paused ? t('自动整理已暂停') : t('自动整理已开启')}</span>
          <span className="evo-handoff-desc">{t('自动整理会按当前设置处理过期、归档或合并；默认直接保存，开启「写入审批」后会先停下来等你确认。')}</span>
        </div>
        <Button type="button" loading={commandBusy === 'curator.pause:'} onClick={() => { void togglePauseAction(actionCtx) }}>{paused ? t('恢复自动整理') : t('暂停自动整理')}</Button>
      </div>
      <div className="evo-stat-row" role="group" aria-label={t('自动整理状态')}>
        <div className="evo-stat"><span className="evo-k">{firstRun ? t('上次检查') : t('上次整理')}</span><span className="evo-v evo-text">{data.lastRunAt === undefined ? '—' : formatDateTime(data.lastRunAt)}</span></div>
        <div className="evo-stat"><span className="evo-k">{t('运行次数')}</span><span className={cx('evo-v', runCount === 0 && 'is-muted')}>{t('{n} 次', { n: runCount })}</span></div>
        <div className="evo-stat is-wide"><span className="evo-k">{t('上次结果')}</span><span className="evo-v evo-text">{lastResult}</span></div>
      </div>
      {ui.runResult !== null ? <ResultCard result={ui.runResult} t={t} onClose={() => patchUi({ runResult: null })} /> : null}
      {firstRun && data.lastSummary === 'first-run-deferred' ? (
        <>
          <div className="evo-soft-card"><div className="evo-soft-copy"><p><b>{t('首次整理会先记录时间基线，之后按整理间隔在对话空闲时自动开始。')}</b> {t('现在不需要你做任何事；想现在整理，可以点右上角「立即整理」。')}</p></div></div>
          <details className="evo-tech"><summary>{t('技术详情')}</summary><div className="evo-tech-body">{`lastSummary: first-run-deferred · runCount: 0`}</div></details>
        </>
      ) : null}
      <div className="evo-table-card">
        <div className="evo-table-head"><strong>{t('最近运行记录')}</strong><span>{t('最近 8 次')}</span></div>
        {runs.length === 0 ? (
          <div className="evo-empty"><p>{t('还没有运行记录。首次整理会先记录时间基线；之后按整理间隔在对话空闲时自动整理。')}</p></div>
        ) : (
          <div className="evo-table-wrap"><table>
            <thead><tr><th>{t('运行编号')}</th><th>{t('结果')}</th><th>{t('时间')}</th></tr></thead>
            <tbody>{runs.map((run: CuratorRunSummaryView) => { const st = runStatus(run.status, t); return (
              <tr key={run.runId}><td className="evo-mono">{run.runId}</td><td><Pill tone={st.tone}>{st.label}</Pill></td><td className="evo-nowrap">{run.at === undefined ? '—' : formatDateTime(run.at)}</td></tr>
            ) })}</tbody>
          </table></div>
        )}
      </div>
      <div className="evo-flat-section"><h3>{t('当前计划')}</h3>
        {data.plan.length === 0 ? <p>{t('还没有可整理的计划。出现可以过期、归档或重新启用的技能时，会列在这里，并可以打开对应技能。')}</p> : data.plan.map((item) => (
          <div key={item.name + item.kind} className="evo-curator-row"><button type="button" className="evo-link evo-name" onClick={() => props.openSkill(item.name)}>{item.name}</button><Pill tone="info">{kindLabel(item.kind, t)}</Pill><span className="evo-grow" /><span className="evo-meta">{t('点击名称查看技能')}</span></div>
        ))}
      </div>
      <div className="evo-flat-section"><h3>{t('生命周期')}</h3>
        {data.lifecycle.length === 0 ? <p>{t('还没有需要展示的生命周期变化。有过时或归档候选时会列在这里，并可以设为不再整理。')}</p> : data.lifecycle.map((item) => (
          <div key={item.name} className="evo-curator-row"><button type="button" className="evo-link evo-name" onClick={() => props.openSkill(item.name)}>{item.name}</button><Pill tone={item.state === 'stale' ? 'warn' : 'neutral'}>{lifecycleLabel(item.state, t)}</Pill><span className="evo-grow" /><Button type="button" size="sm" loading={commandBusy === 'curator.suppress:'} onClick={() => { void suppressAction(actionCtx, item.name) }}>{t('不再整理')}</Button></div>
        ))}
      </div>
      <div className="evo-flat-section"><h3>{t('不再整理')}</h3>
        {data.suppressed.length === 0 ? <p>{t('没有被设为不再整理的条目。')}</p> : data.suppressed.map((item) => (
          <div key={item.name} className="evo-curator-row"><span className="evo-name">{item.name}</span><span className="evo-grow" /><Button type="button" size="sm" loading={commandBusy === 'curator.unsuppress:'} onClick={() => { void unsuppressAction(actionCtx, item.name) }}>{t('恢复整理')}</Button></div>
        ))}
      </div>
    </PageFrame>
  )
}
