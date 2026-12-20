/**
 * Maintenance: the latest maintenance report (findings, failed items, no-issues state), the
 * handoff switch and "hand off now", the reachability readings (drift), and the 13 health/probe
 * signals from `facts.health.library` plus the health counts. Actions request a report
 * (`maintenance.run {mode:'run'}`), refresh facts & signals (`{mode:'facts'}`) and hand off; the
 * handoff switch itself is read from the `maintenance` row config through the configForms seat.
 */
import { createElement, useEffect, useState, type ReactNode } from 'react'
import {
  normalizeMaintenance, type MaintenanceFindingView, type MaintenanceReachabilityView, type MaintenanceReportView,
  type MaintenanceView as MaintenanceModel,
} from '../adapters.ts'
import type { ViewFace } from '../context.ts'
import { formatDateTime } from '../format.ts'
import { localizeHealthDetail } from '../localize-server.ts'
import { translate, type MessageKey } from '../i18n/index.ts'
import { useAction, useResource, useSeat } from '../ui/hooks.ts'
import { Badge, Card, FailureBlock, NoticeLine, Spinner, ViewHead, humanizeKey, statusTone, statusWord, tryKey } from '../ui/primitives.ts'
import { maintenanceRunNotice } from '../view-feedback.ts'

const PROBE_SIGNALS: readonly string[] = ['dedup_group', 'prefix_cluster', 'usage_observed', 'stamp_density', 'body_size', 'dup_heading', 'overlong_line', 'pointer_missing', 'citation_resolution', 'demand', 'narrow_name', 'description_chars', 'quality_low']

function signalLabel(face: ViewFace, name: string): string {
  return PROBE_SIGNALS.includes(name) ? face.t(('health.signal.' + name) as MessageKey) : humanizeKey(name)
}

function handoffFromConfig(value: unknown): boolean | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = (value as Record<string, unknown>).maintainHandoffOnSettle
  return typeof raw === 'boolean' ? raw : undefined
}

function verdictWord(face: ViewFace, verdict: string | undefined): string {
  if (verdict === 'pass' || verdict === 'over' || verdict === 'unknown') return translate(face.lang, 'maintenance.drift.' + verdict)
  return verdict === undefined ? translate(face.lang, 'common.unknown') : verdict
}

function verdictTone(verdict: string | undefined): 'ok' | 'warn' | 'unknown' {
  return verdict === 'pass' ? 'ok' : verdict === 'over' ? 'warn' : 'unknown'
}

function FindingsTable(props: { readonly face: ViewFace; readonly findings: readonly MaintenanceFindingView[] }): ReactNode {
  const { face, findings } = props
  const { t } = face
  if (findings.length === 0) return null
  return createElement('div', { className: 'evo-table-wrap' }, createElement('table', { className: 'evo-table' },
    createElement('thead', null, createElement('tr', null,
      createElement('th', { scope: 'col' }, t('maintenance.drift.skill')),
      createElement('th', { scope: 'col' }, t('maintenance.drift.signal')),
      createElement('th', { scope: 'col' }, t('maintenance.drift.verdict')),
      createElement('th', { scope: 'col' }, t('maintenance.probe.value')),
      createElement('th', { scope: 'col' }, t('maintenance.drift.detail')),
    )),
    createElement('tbody', null, findings.map((finding, index) => createElement('tr', { key: finding.signal + ':' + String(index) },
      createElement('td', null, finding.skill ?? '—'),
      createElement('td', null, signalLabel(face, finding.signal)),
      createElement('td', null, createElement(Badge, { tone: verdictTone(finding.verdict) }, verdictWord(face, finding.verdict))),
      createElement('td', null, finding.value === undefined ? '—' : String(finding.value)),
      createElement('td', null, finding.detail ?? '—'),
    ))),
  ))
}

function ReportCard(props: { readonly face: ViewFace; readonly report: MaintenanceReportView | null }): ReactNode {
  const { face, report } = props
  const { t } = face
  if (report === null) {
    return createElement('section', { className: 'evo-flat-section' },
      createElement('h3', null, t('maintenance.report.title')),
      createElement('p', { className: 'evo-muted' }, t('maintenance.report.empty')),
    )
  }
  const over = report.findings.filter(finding => finding.verdict === 'over')
  const issues = report.failed.length + over.length
  const ref = report.resultRef === undefined ? null : createElement('span', { className: 'evo-muted evo-small mono' }, t('maintenance.report.resultRef') + ' · ' + report.resultRef)
  return createElement('section', { className: 'evo-report-block' },
    createElement('div', { className: 'evo-flat-head' },
      createElement('h3', null, t('maintenance.report.title')),
      report.at === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('maintenance.report.at', { at: formatDateTime(report.at) })),
      ref,
    ),
    report.noIssues
      ? createElement('div', { className: 'evo-banner' },
        createElement('span', { className: 'evo-banner-main' }, createElement('span', { className: 'evo-ring', 'aria-hidden': 'true' }, '✓'), t('maintenance.report.noIssues')),
      )
      : issues === 0
        ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, t('maintenance.report.incomplete'))
      : createElement('div', { className: 'evo-report-issues' },
        createElement('h4', { className: 'evo-subtitle' }, t('maintenance.issues.title')),
        report.failed.length === 0 ? null : createElement('div', null,
          createElement('p', { className: 'evo-small' }, t('maintenance.report.failed')),
          createElement('ul', { className: 'evo-plain-list' }, report.failed.map((item, index) => createElement('li', { key: item.name + ':' + String(index), className: 'evo-small' }, item.reason === undefined ? item.name : item.name + ' · ' + item.reason))),
        ),
        createElement(FindingsTable, { face, findings: over }),
      ),
  )
}

function HandoffCard(props: { readonly face: ViewFace; readonly model: MaintenanceModel; readonly onHandoff: () => void; readonly busy: boolean; readonly prompt: string }): ReactNode {
  const { face, model, busy, prompt } = props
  const { t } = face
  const seat = useSeat(face)
  const form = seat()?.get('maintenance')
  const [, bump] = useState(0)
  useEffect(() => form?.subscribe(() => { bump(n => n + 1) }), [form])
  const fromConfig = handoffFromConfig(form?.getSnapshot().value)
  const on = model.handoff ?? fromConfig
  const status = on === undefined
    ? createElement(Badge, { tone: 'unknown' }, t('common.unknown'))
    : on ? createElement(Badge, { tone: 'ok' }, t('maintenance.handoff.on')) : createElement(Badge, { tone: 'unknown' }, t('maintenance.handoff.off'))
  return createElement('section', { className: 'evo-handoff' },
    createElement('div', { className: 'evo-handoff-main' },
      createElement('div', { className: 'evo-handoff-copy' },
        createElement('span', { className: 'evo-handoff-title' }, t('maintenance.handoff.title'), status),
        createElement('span', { className: 'evo-muted evo-small' }, t('maintenance.handoff.hint')),
      ),
      createElement('button', { type: 'button', className: 'evo-btn', disabled: busy, onClick: props.onHandoff }, busy ? t('common.loading') : t('maintenance.handoffRun')),
    ),
    // QA-03: the handoff route returns the prompt meant for the model; show it instead of dropping it.
    prompt === '' ? null : createElement('div', { key: 'prompt', className: 'evo-handoff-prompt' },
      createElement('p', { className: 'evo-muted evo-small' }, t('maintenance.handoff.prompt')),
      createElement('pre', { className: 'evo-code', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, prompt),
    ),
  )
}

function ReachabilityCard(props: { readonly face: ViewFace; readonly rows: readonly MaintenanceReachabilityView[]; readonly allMeasured: boolean | undefined }): ReactNode {
  const { face, rows, allMeasured } = props
  const { t } = face
  return createElement(Card, { className: 'evo-table-card', title: t('maintenance.reachability.title') },
    rows.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('maintenance.reachability.empty'))
      : createElement('div', { className: 'evo-table-wrap' }, createElement('table', { className: 'evo-table' },
        createElement('thead', null, createElement('tr', null,
          createElement('th', { scope: 'col' }, t('maintenance.reachability.domain')),
          createElement('th', { scope: 'col' }, t('maintenance.reachability.unit')),
          createElement('th', { scope: 'col' }, t('maintenance.reachability.total')),
          createElement('th', { scope: 'col' }, t('maintenance.reachability.reachable')),
          createElement('th', { scope: 'col' }, t('maintenance.reachability.unreachable')),
          createElement('th', { scope: 'col' }, t('maintenance.reachability.detail')),
        )),
        createElement('tbody', null, rows.map(row => createElement('tr', { key: row.domain },
          createElement('td', null, createElement('code', { className: 'evo-code small evo-nowrap' }, row.domain)),
          createElement('td', null, row.unit ?? '—'),
          createElement('td', null, row.total === undefined ? '—' : String(row.total)),
          createElement('td', null, row.reachable === undefined ? '—' : String(row.reachable)),
          createElement('td', null, row.unreachable === undefined ? '—' : String(row.unreachable)),
          createElement('td', null, row.detail === undefined
            ? '—'
            : row.detail.length <= 64
              ? row.detail
              : createElement('details', { className: 'evo-details' },
                createElement('summary', null, t('common.rawDetails')),
                createElement('code', { className: 'evo-code evo-small', style: { display: 'block', marginTop: '5px', whiteSpace: 'pre-wrap' } }, row.detail),
              )),
        ))),
      )),
    allMeasured === false ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, t('maintenance.reachability.partial')) : null,
  )
}

function SignalsCard(props: { readonly face: ViewFace; readonly model: MaintenanceModel }): ReactNode {
  const { face, model } = props
  const { t } = face
  const counts = model.counts
  const hintParts: string[] = []
  if (counts?.skills !== undefined) hintParts.push(t('maintenance.counts.skills', { n: counts.skills }))
  if (counts?.warned !== undefined) hintParts.push(t('maintenance.counts.warned', { n: counts.warned }))
  if (counts?.unreadable !== undefined) hintParts.push(t('maintenance.counts.unreadable', { n: counts.unreadable }))
  if (counts?.findings !== undefined) hintParts.push(t('maintenance.counts.findings', { n: counts.findings }))
  return createElement(Card, {
    className: 'evo-table-card',
    title: t('maintenance.probe.title'),
    hint: hintParts.length > 0 ? hintParts.join(' · ') : (model.signals.length === 0 ? undefined : t('maintenance.probe.count', { n: model.signals.length })),
  },
    model.signals.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('maintenance.probe.empty'))
      : createElement('div', { className: 'evo-table-wrap' }, createElement('table', { className: 'evo-table' },
        createElement('thead', null, createElement('tr', null,
          createElement('th', { scope: 'col' }, t('maintenance.probe.signal')),
          createElement('th', { scope: 'col' }, t('maintenance.probe.status')),
          createElement('th', { scope: 'col' }, t('maintenance.probe.value')),
          createElement('th', { scope: 'col' }, t('maintenance.probe.detail')),
        )),
        createElement('tbody', null, model.signals.map(signal => createElement('tr', { key: signal.name },
          createElement('td', null, signalLabel(face, signal.name)),
          createElement('td', null, createElement(Badge, { tone: verdictTone(signal.status) }, verdictWord(face, signal.status))),
          createElement('td', null, signal.value === undefined ? '—' : String(signal.value)),
          createElement('td', null, signal.detail === undefined ? '—' : localizeHealthDetail(face.lang, signal.detail)),
        ))),
      )),
  )
}

function StatusLine(props: { readonly face: ViewFace; readonly model: MaintenanceModel }): ReactNode {
  const { face, model } = props
  const { t } = face
  if (model.state === undefined && model.lastAt === undefined && model.running === undefined) return null
  return createElement('div', { className: 'evo-toolbar' },
    model.state === undefined ? null : createElement(Badge, { tone: statusTone(model.state) }, tryKey(face.lang, 'maintenance.status.' + model.state, statusWord(face.lang, model.state))),
    model.running === true ? createElement(Badge, { tone: 'info' }, t('status.running')) : null,
    model.lastAt === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('maintenance.probe.at', { at: formatDateTime(model.lastAt) })),
  )
}

/** The maintenance view. */
export function MaintenanceView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'maintenance.view', () => face.api.query('maintenance.view'))
  const action = useAction(face.lang)
  const [handoffPrompt, setHandoffPrompt] = useState('')
  const busyRefresh = resource?.refreshing === true
  const run = (mode: 'run' | 'facts'): void => {
    void action.run(mode, () => face.api.command('maintenance.run', { mode }), (data) => {
      const notice = maintenanceRunNotice(face, data, mode)
      action.setNotice({ tone: notice.tone, text: notice.text })
      if (notice.invalidate) face.store.invalidate(['maintenance.', 'overview'])
    })
  }
  const handoff = (): void => {
    void action.run('handoff', () => face.api.command('maintenance.handoff', {}), (data) => {
      const prompt = (data as { prompt?: unknown } | null | undefined)?.prompt
      setHandoffPrompt(typeof prompt === 'string' ? prompt : '')
      action.setNotice({ tone: 'ok', text: t('maintenance.handoff.done') })
      face.store.invalidate(['maintenance.'])
    })
  }
  const head = createElement(ViewHead, {
    title: t('maintenance.title'),
    lede: t('maintenance.lede'),
    actions: [
      createElement('button', { key: 'report', type: 'button', className: 'evo-btn evo-btn-accent', disabled: action.busy === 'run', onClick: () => { run('run') } }, action.busy === 'run' ? t('common.loading') : t('maintenance.runReport')),
      createElement('button', { key: 'facts', type: 'button', className: 'evo-btn', disabled: action.busy === 'facts', onClick: () => { run('facts') } }, action.busy === 'facts' ? t('common.loading') : t('maintenance.runFacts')),
      createElement('button', { key: 'refresh', type: 'button', className: 'evo-btn', disabled: busyRefresh, onClick: refresh }, busyRefresh ? t('common.loading') : t('common.refresh')),
    ],
  })
  if (resource?.data === undefined) {
    const body = resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, hint: t('maintenance.unavailable') })
      : createElement(Spinner, { t })
    return createElement('div', { className: 'evo-view' }, head, body)
  }
  const model = normalizeMaintenance(resource.data)
  return createElement('div', { className: 'evo-view' }, head,
    createElement('div', { className: 'evo-view-body' },
      action.notice === null ? null : createElement(NoticeLine, { notice: action.notice, t }),
      resource?.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh }),
      createElement(StatusLine, { face, model }),
      createElement(ReportCard, { face, report: model.report }),
      createElement(HandoffCard, { face, model, busy: action.busy === 'handoff', onHandoff: handoff, prompt: handoffPrompt }),
      createElement(ReachabilityCard, { face, rows: model.reachability, allMeasured: model.allMeasured }),
      createElement(SignalsCard, { face, model }),
    ),
  )
}
