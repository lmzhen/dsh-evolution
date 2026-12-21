import { useState, type ReactNode } from 'react'
import { q } from '../../core/queries.ts'
import { maintenanceFacts, maintenanceHandoff, maintenanceRun } from '../../models/commands.ts'
import { buildMaintenanceModel, reachabilityRows, signalsForReport, type SignalsForReport } from '../../models/maintenance.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Pill, RawDetails, TechDetails, cx } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useCommands, useConfigForm, useQuery, useUi } from '../hooks.tsx'
import { useLang, useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'
import type { CommandsHandle } from '../../core/commands.ts'
import type { Translate } from '../../i18n/index.ts'

function ReachabilityTable(props: { readonly reach: ReturnType<typeof reachabilityRows>; readonly t: Translate }): ReactNode {
  const { t } = props
  return (<div className="evo-table-card">
          <div className="evo-table-head"><strong>{props.t('可回收内容')}</strong><span>{t('检查哪些记录和文件可以正常读取')}</span></div>
          <div className="evo-table-wrap">
            <table>
              <thead><tr><th>{t('范围')}</th><th>{t('单位')}</th><th className="evo-num">{t('总数')}</th><th className="evo-num">{t('可读取')}</th><th className="evo-num">{t('无法读取')}</th><th>{t('说明')}</th></tr></thead>
              <tbody>{props.reach.map((row) => (
                <tr key={row.domain}><td className="evo-strong evo-nowrap">{row.label}</td><td className="evo-nowrap">{row.unit}</td><td className="evo-num">{row.total}</td><td className="evo-num">{row.reachable}</td><td className="evo-num">{row.unreachable}</td><td>{row.note}<RawDetails label={t('查看原始读数')}>{row.raw}</RawDetails></td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>)
}
function SignalsTable(props: { readonly model: SignalsForReport; readonly skills: number; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { model, t } = props
  return (
    <div className="evo-table-card">
      <div className="evo-table-head"><strong>{t('健康信号检查')}</strong><span>{model.summary}</span></div>
      <div className="evo-table-wrap">
        <table>
          <thead><tr><th>{t('检查项')}</th><th>{t('结果')}</th><th className="evo-num">{t('数值')}</th><th>{t('说明')}</th></tr></thead>
          <tbody>{model.signals.key.map((sig) => (
            <tr key={sig.id}><td className="evo-strong">{sig.label}</td><td><Pill tone={sig.tone === 'warn' ? 'warn' : sig.tone === 'ok' ? 'ok' : 'neutral'}>{sig.result}</Pill></td><td className="evo-num">{sig.value}</td><td>{sig.note}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {model.note !== undefined ? <p className="evo-signal-note evo-signal-pad">{model.note}</p> : null}
      <div className="evo-facts-map"><details className="evo-tech"><summary>{t('查看其余 8 项信号')}</summary><div className="evo-tech-body">{model.signals.folded.map((sig) => `${sig.label}：${sig.result} · ${sig.value}`).join('\n')}</div></details></div>
    </div>
  )
}

interface HandoffCtx { readonly commands: CommandsHandle; readonly t: Translate; readonly patchUi: (patch: Partial<{ readonly handoffPrompt: string }>) => void; readonly setPrompt: (value: string) => void; readonly setLocalNotice: (notice: { readonly tone: 'ok' | 'error'; readonly text: string } | null) => void }
async function handoffAction(ctx: HandoffCtx): Promise<void> {
  ctx.setLocalNotice(null)
  await ctx.commands.run(maintenanceHandoff, {}, {
    onSuccess: (ack) => {
      const next = typeof ack.prompt === 'string' ? ack.prompt : ''
      ctx.setPrompt(next); ctx.patchUi({ handoffPrompt: next }); ctx.setLocalNotice({ tone: 'ok', text: ctx.t('已请求把报告交给模型。') })
    },
  })
}

export function MaintenancePage(props: ViewProps): ReactNode {
  const t = useT()
  const lang = useLang()
  const view = useQuery(q.maintenance, undefined)
  const configForm = useConfigForm('maintenance')
  const commands = useCommands(lang)
  const [ui, patchUi] = useUi('maintenance')
  const [localNotice, setLocalNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [prompt, setPrompt] = useState(ui.handoffPrompt)
  const refresh = (): void => { view.refresh() }
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'maintenance'
  const frame = {
    view: 'maintenance' as const,
    title: t('维护'),
    lede: t('维护报告、交接、可回收内容与健康信号检查；有事项时先看事项。'),
    focusHeading,
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
  }
  const actions = (
    <>
      <Button type="button" variant="accent" loading={commands.busy === 'maintenance.run:run'} onClick={() => { setLocalNotice(null); void commands.run(maintenanceRun, {}, { onSuccess: () => { refresh() } }) }}>{t('生成报告')}</Button>
      <Button type="button" loading={commands.busy === 'maintenance.run:facts'} onClick={() => { setLocalNotice(null); void commands.run(maintenanceFacts, { mode: 'facts' }, { onSuccess: () => { refresh() } }) }}>{t('重新检查')}</Button>
    </>
  )
  if (view.snapshot.data === undefined && view.snapshot.status === 'loading') return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  if (view.snapshot.data === undefined && view.snapshot.status === 'failed' && view.snapshot.failure !== undefined) return <PageFrame {...frame} actions={actions}><FailureBlock failure={view.snapshot.failure} onRetry={refresh} /></PageFrame>
  if (view.snapshot.data === undefined) return <PageFrame {...frame} actions={actions}><LoadingBlock /></PageFrame>
  const data = view.snapshot.data
  const model = buildMaintenanceModel(data, t)
  const report = model.report
  const reportFacts = model.reportFacts
  const signals: SignalsForReport = report !== undefined && !model.clean
    ? signalsForReport(reportFacts, report.findings, t)
    : signalsForReport(model.clean && report !== undefined ? reportFacts : model.currentFacts, [], t)
  const reachability = report !== undefined ? reportFacts.reachability : data.reachability
  const reach = reachabilityRows(reachability.readings, t)
  const handoffEnabled = report?.handoff.enabled ?? (typeof configForm?.value?.maintainHandoffOnSettle === 'boolean' ? configForm.value.maintainHandoffOnSettle : undefined)
  const handoffPill = handoffEnabled === true ? <Pill tone="ok">{t('已开启')}</Pill> : <Pill tone="neutral">{handoffEnabled === false ? t('未开启') : t('未知')}</Pill>
  const handoffPrompt = prompt !== '' ? prompt : (report?.handoff.prompt ?? '')
  const noticeText = localNotice ?? (commands.notice === null ? null : { tone: commands.notice.tone === 'error' ? 'error' as const : 'ok' as const, text: commands.notice.text })
  const runReport = (): void => { void commands.run(maintenanceRun, {}, { onSuccess: () => { refresh() } }) }
  const rawLines: string[] = []
  if (report !== undefined) {
    rawLines.push(`report.resultRef: ${report.resultRef}`)
    rawLines.push(`report.noIssues: ${String(report.noIssues)} · report.startedAt: ${report.startedAt} · report.finishedAt: ${report.finishedAt} · facts.generatedAt: ${reportFacts.generatedAt}`)
    if (!model.clean && report.noIssuesReason !== undefined) rawLines.push(`report.noIssuesReason: ${report.noIssuesReason}`)
    if (!model.clean && report.failed.length > 0) rawLines.push(`report.failed: ${JSON.stringify(report.failed)}`)
    rawLines.push(`facts.counts: ${JSON.stringify(reportFacts.counts)}`)
    rawLines.push('facts.health.library:\n' + JSON.stringify(reportFacts.health.library))
    rawLines.push('report.findings:\n' + JSON.stringify(report.findings))
    rawLines.push('reachability: ' + JSON.stringify(reportFacts.reachability))
    rawLines.push('status: ' + JSON.stringify(data.status))
  } else {
    rawLines.push(`facts.counts: ${JSON.stringify(model.currentFacts.counts)}`)
    rawLines.push('facts.health.library:\n' + JSON.stringify(model.currentFacts.health.library))
    rawLines.push('reachability: ' + JSON.stringify(data.reachability))
    rawLines.push('status: ' + JSON.stringify(data.status))
  }
  return (
    <PageFrame {...frame} actions={actions}>
      {view.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      {noticeText !== null ? <div className={cx('evo-notice', noticeText.tone === 'error' ? 'danger' : 'ok')} role={noticeText.tone === 'error' ? 'alert' : 'status'}>{noticeText.text}</div> : null}
      {model.freshText !== undefined ? <div className="evo-notice warn" role="status">{model.freshText}</div> : null}
      {report === undefined ? (
        <>
          <div className="evo-section-line"><h2 className="evo-section-title">{t('维护报告')}</h2></div>
          <div className="evo-soft-card"><div className="evo-soft-copy"><p><b>{t('还没有维护报告')}</b> {t('点右上角「生成报告」开始检查；下面先显示当前事实（不是报告），仅作只读预览。')}</p><div className="evo-actions"><Button type="button" variant="accent" loading={commands.busy === 'maintenance.run:run'} onClick={runReport}>{t('生成报告')}</Button></div></div></div>
        </>
      ) : (
        <>
          <div className="evo-section-line">
            <h2 className="evo-section-title">{t('维护报告')} {model.clean ? <Pill tone="ok">{t('正常')}</Pill> : model.over ? <Pill tone="warn">{t('发现 {n} 项', { n: model.overCount })}</Pill> : <Pill tone="neutral">{t('部分完成')}</Pill>}</h2>
            <span className="evo-section-hint">{t('生成于 {at}', { at: model.reportTime ?? '—' })}</span>
          </div>
          {model.clean ? (
            <div className="evo-banner" role="status"><div className="evo-banner-main"><span className="evo-ring" aria-hidden="true">✓</span><span>{t('这次没有发现问题。')}</span></div></div>
          ) : (
            <>
              {model.overBanner !== undefined ? <div className="evo-banner warn" role="status"><div className="evo-banner-main"><span className="evo-ring" aria-hidden="true">!</span><span>{model.overBanner}</span></div></div> : null}
              {model.failedLines.length > 0 ? <div className="evo-plan-grid">{model.failedLines.map((line, i) => <div key={i} className="evo-plan-row"><span className="evo-plan-v">{line}</span></div>)}</div> : null}
              {model.partialBanner !== undefined ? <div className="evo-banner warn" role="status"><div className="evo-banner-main"><span className="evo-ring" aria-hidden="true">!</span><span>{t('这次检查没有完成。')}</span><span className="evo-banner-side">{model.partialBanner}</span></div></div> : null}
            </>
          )}
          <div className="evo-facts-map"><details className="evo-tech"><summary>{t('技术详情：报告编号与生成信息')}</summary><div className="evo-tech-body">{report.resultRef}{'\n'}report.noIssues: {String(report.noIssues)} · report.startedAt: {report.startedAt} · report.finishedAt: {report.finishedAt} · facts.generatedAt: {reportFacts.generatedAt}</div></details></div>
        </>
      )}
      <div className="evo-handoff">
        <div className="evo-handoff-copy"><span className="evo-handoff-title">{t('自动交接')} {handoffPill}</span><span className="evo-handoff-desc">{handoffEnabled === true ? (handoffPrompt !== '' ? t('开启后，维护扫描成功结束时会自动把报告交给模型；本次交接提示已生成，可复制发送。') : t('开启后，维护扫描成功结束时会自动把报告交给模型；可在设置「维护扫描」里改。')) : t('开启后，维护扫描成功结束时会自动把报告交给模型；可在设置「维护扫描」里改。')}</span></div>
        <Button type="button" loading={commands.busy === 'maintenance.handoff:'} disabled={report === undefined || commands.busy !== null} onClick={() => { void handoffAction({ commands, t, patchUi, setPrompt, setLocalNotice }) }}>{t('立即交接')}</Button>
      </div>
      {handoffPrompt !== '' ? <details className="evo-tech" open><summary>{t('交接提示')}</summary><div className="evo-tech-body"><pre className="evo-codeblock">{handoffPrompt}</pre></div></details> : null}
      <ReachabilityTable reach={reach} t={t} />
      <SignalsTable model={signals} skills={reportFacts.counts.skills} t={t} />
      <TechDetails title={t('技术详情：原始状态与读数')}>{rawLines.join('\n')}</TechDetails>
      <p className="evo-footnote">{report === undefined ? t('维护报告只读，不会改动技能内容；生成的报告与健康信号都来自当前事实。') : model.clean ? t('维护报告只读，不会改动技能内容；这次没有发现问题，需要修改请回到技能库或设置。') : t('维护报告只读，不会改动技能内容；报告与健康信号共记录 {n} 项发现，需要修改请回到技能库或设置。', { n: model.overCount })}</p>
    </PageFrame>
  )
}
