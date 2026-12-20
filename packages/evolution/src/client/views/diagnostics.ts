/**
 * Diagnostics & params: the diagnostics view (`facts` + `runtime`, localized by their fixed keys),
 * the doctor report (`home` state, service bindings, diagnostic records) and the read-only
 * parameter table (`params.view`). The same diagnostics resource feeds the compact card embedded
 * in the settings page, so both surfaces share one cached read.
 */
import { createElement, useState, type ReactNode } from 'react'
import type { DiagnosticFact, DiagnosticsView, DoctorReport, ParamRow } from '../../shared/contract.ts'
import type { ViewFace } from '../context.ts'
import { displayValue, formatDateTime } from '../format.ts'
import { localizeDiagnosticDetail } from '../localize-server.ts'
import { translate } from '../i18n/index.ts'
import { useResource } from '../ui/hooks.ts'
import { Badge, Card, CopyButton, FailureBlock, Spinner, Tabs, ViewHead, humanizeKey, statusWord, tryKey, tabButtonId, tabPanelId } from '../ui/primitives.ts'

type DiagnosticsTab = 'diag' | 'doctor' | 'params'

function factLabel(face: ViewFace, kind: 'fact' | 'runtime', key: string): string {
  return tryKey(face.lang, 'diag.' + kind + '.' + key, humanizeKey(key))
}

function rowTone(status: DiagnosticFact['status']): 'ok' | 'warn' | 'error' | 'unknown' | 'neutral' {
  if (status === 'ok') return 'ok'
  if (status === 'warn') return 'warn'
  if (status === 'error') return 'error'
  if (status === 'disabled') return 'neutral'
  return 'unknown'
}

function summaryOf(rows: readonly DiagnosticFact[]): { ok: number; warn: number; fail: number; unknown: number } {
  const counts = { ok: 0, warn: 0, fail: 0, unknown: 0 }
  for (const row of rows) {
    if (row.status === 'ok') counts.ok += 1
    else if (row.status === 'warn') counts.warn += 1
    else if (row.status === 'error') counts.fail += 1
    else if (row.status === 'unknown') counts.unknown += 1
  }
  return counts
}

function summaryText(face: ViewFace, rows: readonly DiagnosticFact[]): string {
  return face.t('diagnostics.doctor.summary', summaryOf(rows))
}

/** One diagnostic row: localized key label, status chip, host detail, remedy + copy for commands. */
export function DiagnosticRowItem(props: { readonly face: ViewFace; readonly kind: 'fact' | 'runtime'; readonly row: DiagnosticFact }): ReactNode {
  const { face, row } = props
  const { t } = face
  const remedy = row.remedy
  return createElement('li', { className: 'evo-diag-row' },
    createElement('div', { className: 'evo-diag-row-head' },
      createElement('span', { className: 'evo-diag-label' }, factLabel(face, props.kind, row.key)),
      createElement('code', { className: 'evo-code evo-small' }, row.key),
      createElement(Badge, { tone: rowTone(row.status) }, row.status === 'disabled' ? translate(face.lang, 'diagnostics.status.disabled') : statusWord(face.lang, row.status)),
    ),
    row.detail === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, localizeDiagnosticDetail(face.lang, props.kind, row.key, row.detail)),
    remedy === undefined
      ? null
      : createElement('div', { className: 'evo-diag-remedy' },
        createElement('span', { className: 'evo-small' }, t('diagRemedy') + remedy),
        remedy.startsWith('/') ? createElement(CopyButton, { t, text: remedy, label: t('diagCopyRemedy') }) : null,
      ),
  )
}

/** Runtime + facts blocks of a diagnostics view; used by the workbench tab and the settings card. */
export function DiagnosticsBlocks(props: { readonly face: ViewFace; readonly view: DiagnosticsView }): ReactNode {
  const { face, view } = props
  const { t } = face
  return createElement('div', null,
    createElement('div', { className: 'evo-diag-summary' },
      createElement(Badge, { tone: summaryOf(view.runtime).fail > 0 ? 'error' : summaryOf(view.runtime).warn > 0 ? 'warn' : summaryOf(view.runtime).unknown > 0 ? 'unknown' : 'ok' }, summaryText(face, view.runtime)),
      createElement('span', { className: 'evo-muted evo-small' }, t('diagnostics.generatedAt', { at: formatDateTime(view.generatedAt) })),
    ),
    createElement('h4', { className: 'evo-subtitle' }, t('diagnostics.runtimeTitle')),
    view.runtime.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('diagNoRows'))
      : createElement('ul', { className: 'evo-plain-list' }, view.runtime.map(row => createElement(DiagnosticRowItem, { key: 'runtime:' + row.key, face, kind: 'runtime', row }))),
    createElement('h4', { className: 'evo-subtitle' }, t('diagnostics.factsTitle')),
    view.facts.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('common.notAvailable'))
      : createElement('ul', { className: 'evo-plain-list' }, view.facts.map(row => createElement(DiagnosticRowItem, { key: 'fact:' + row.key, face, kind: 'fact', row }))),
    createElement('p', { className: 'evo-muted evo-small' }, t('diagPurpose')),
  )
}

/** Compact diagnostics card embedded in the settings page (same store key as the workbench tab). */
export function DiagnosticsCard(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'diagnostics.view', () => face.api.query('diagnostics.view'))
  const busy = resource?.refreshing === true
  let body: ReactNode
  if (resource?.data === undefined) {
    body = resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, retryLabel: t('diagRecheck') })
      : createElement(Spinner, { t })
  } else {
    body = createElement('div', null,
      resource.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh, retryLabel: t('diagRecheck') }),
      createElement(DiagnosticsBlocks, { face, view: resource.data }),
    )
  }
  return createElement(Card, {
    title: t('diagTitle'),
    hint: t('diagSubtitle'),
    actions: createElement('button', { type: 'button', className: 'evo-btn', disabled: busy, onClick: refresh }, busy ? t('diagRefreshing') : t('diagRefresh')),
  }, body)
}

function DiagPane(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'diagnostics.view', () => face.api.query('diagnostics.view'))
  const busy = resource?.refreshing === true
  if (resource?.data === undefined) {
    return resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, retryLabel: t('diagRecheck') })
      : createElement(Spinner, { t })
  }
  return createElement('div', null,
    resource.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh, retryLabel: t('diagRecheck') }),
    createElement('div', { className: 'evo-toolbar' },
      createElement('button', { type: 'button', className: 'evo-btn', disabled: busy, onClick: refresh }, busy ? t('diagRefreshing') : t('diagRefresh')),
    ),
    createElement(DiagnosticsBlocks, { face, view: resource.data }),
  )
}

function DoctorHome(props: { readonly face: ViewFace; readonly report: DoctorReport }): ReactNode {
  const { face, report } = props
  const { t } = face
  const home = report.home
  const facts: { label: string; value: ReactNode }[] = [
    { label: t('diagnostics.home.root'), value: createElement('code', { className: 'evo-code' }, home.homeDir) },
    { label: t('diagnostics.home.revision'), value: t('diagnostics.home.revision', { rev: home.revision }) },
    { label: t('diagnostics.home.skills'), value: t('diagnostics.home.skills', { n: home.skills }) },
    { label: t('diagnostics.home.pending'), value: t('diagnostics.home.pending', { n: home.pendingProposals }) },
    { label: t('diagnostics.home.runs'), value: t('diagnostics.home.runs', { n: home.runningRuns }) },
    { label: t('diagnostics.home.dirty'), value: t('diagnostics.home.dirty', { n: home.dirty }) },
    { label: t('diagnostics.home.events'), value: t('diagnostics.home.events', { n: home.events }) },
  ]
  return createElement(Card, { title: t('diagnostics.home.title') },
    createElement('dl', { className: 'evo-facts' }, facts.map((item, index) => createElement('div', { key: item.label + ':' + String(index), className: 'evo-fact' },
      createElement('dt', null, item.label), createElement('dd', null, item.value),
    ))),
  )
}

function DoctorServices(props: { readonly face: ViewFace; readonly services: Readonly<Record<string, 'available' | 'unavailable' | 'absent'>> }): ReactNode {
  const { face, services } = props
  const { t } = face
  const entries = Object.entries(services)
  return createElement(Card, { title: t('diagnostics.services.title') },
    entries.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('common.notAvailable'))
      : createElement('table', { className: 'evo-table' },
        createElement('thead', null, createElement('tr', null,
          createElement('th', { scope: 'col' }, t('params.col.owner')),
          createElement('th', { scope: 'col' }, t('maintenance.probe.status')),
        )),
        createElement('tbody', null, entries.map(([name, state]) => createElement('tr', { key: name },
          createElement('td', null, createElement('code', { className: 'evo-code small' }, name)),
          createElement('td', null, createElement(Badge, { tone: state === 'available' ? 'ok' : state === 'unavailable' ? 'error' : 'neutral' }, tryKey(face.lang, 'diagnostics.services.' + state, state))),
        ))),
      ),
  )
}

function DoctorRecords(props: { readonly face: ViewFace; readonly report: DoctorReport }): ReactNode {
  const { face, report } = props
  const { t } = face
  return createElement(Card, { title: t('diagnostics.issues.title') },
    report.diagnostics.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('diagnostics.issues.empty'))
      : createElement('ul', { className: 'evo-plain-list' }, report.diagnostics.map((item, index) => createElement('li', { key: item.area + ':' + item.code + ':' + String(index), className: 'evo-row' },
        createElement('div', { className: 'evo-row-main' },
          createElement(Badge, { tone: 'info' }, item.area),
          createElement('code', { className: 'evo-code small' }, item.code),
          createElement('span', { className: 'evo-muted evo-small' }, t('diagnostics.issues.count', { n: item.count })),
          createElement('span', { className: 'evo-muted evo-small' }, t('diagnostics.issues.at', { at: formatDateTime(item.at) })),
        ),
        item.detail === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, item.detail),
      ))),
  )
}

function DoctorPane(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'doctor.view', () => face.api.query('doctor.view'))
  const busy = resource?.refreshing === true
  if (resource?.data === undefined) {
    return resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, retryLabel: t('diagRecheck') })
      : createElement(Spinner, { t })
  }
  const report = resource.data
  return createElement('div', null,
    resource.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh, retryLabel: t('diagRecheck') }),
    createElement('div', { className: 'evo-toolbar' },
      createElement('button', { type: 'button', className: 'evo-btn', disabled: busy, onClick: refresh }, busy ? t('diagRefreshing') : t('diagRefresh')),
      createElement('span', { className: 'evo-muted evo-small' }, t('diagnostics.generatedAt', { at: formatDateTime(report.generatedAt) })),
    ),
    createElement(Card, { title: t('diagnostics.doctor.title') },
      createElement('p', { className: 'evo-muted' }, summaryText(face, report.view.runtime)),
      createElement('p', { className: 'evo-muted evo-small' }, t('diagPurpose')),
    ),
    createElement(DoctorHome, { face, report }),
    createElement(DoctorServices, { face, services: report.services }),
    createElement(DoctorRecords, { face, report }),
  )
}

function paramGroupLabel(face: ViewFace, group: string): string {
  return tryKey(face.lang, 'params.group.' + group, humanizeKey(group))
}

function paramSourceLabel(face: ViewFace, source: string): string {
  return tryKey(face.lang, 'params.source.' + source, humanizeKey(source))
}

function paramTierLabel(face: ViewFace, tier: string): string {
  return tryKey(face.lang, 'params.tier.' + tier, humanizeKey(tier))
}

function paramAppliesLabel(face: ViewFace, applies: string): string {
  return tryKey(face.lang, 'params.applies.' + applies, humanizeKey(applies))
}

function ParamTable(props: { readonly face: ViewFace; readonly rows: readonly ParamRow[] }): ReactNode {
  const { face, rows } = props
  const { t } = face
  if (rows.length === 0) return createElement('p', { className: 'evo-muted' }, t('params.empty'))
  return createElement('div', { className: 'evo-table-wrap' },
    createElement('table', { className: 'evo-table' },
      createElement('thead', null, createElement('tr', null,
        createElement('th', { scope: 'col' }, t('params.col.id')),
        createElement('th', { scope: 'col' }, t('params.col.group')),
        createElement('th', { scope: 'col' }, t('params.col.tier')),
        createElement('th', { scope: 'col' }, t('params.col.applies')),
        createElement('th', { scope: 'col' }, t('params.col.owner')),
        createElement('th', { scope: 'col' }, t('params.col.source')),
        createElement('th', { scope: 'col' }, t('params.col.value')),
      )),
      createElement('tbody', null, rows.map(row => createElement('tr', { key: row.alias ?? row.id },
        createElement('td', null, createElement('code', { className: 'evo-code small' }, row.id), row.alias === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, ' (' + row.alias + ')')),
        createElement('td', null, paramGroupLabel(face, row.group)),
        createElement('td', null, paramTierLabel(face, row.tier)),
        createElement('td', null, paramAppliesLabel(face, row.applies)),
        createElement('td', null, row.owner === undefined || row.owner === '' ? '—' : createElement('code', { className: 'evo-code small' }, row.owner)),
        createElement('td', null, paramSourceLabel(face, row.source)),
        createElement('td', null, displayValue(row.value)),
      ))),
    ),
  )
}

function ParamsPane(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'params.view', () => face.api.query('params.view'))
  const [group, setGroup] = useState('')
  if (resource?.data === undefined) {
    return resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, retryLabel: t('diagRecheck') })
      : createElement(Spinner, { t })
  }
  const data = resource.data
  const groups = data.groups.length > 0 ? data.groups : [...new Set(data.params.map(row => row.group))]
  const rows = group === '' ? data.params : data.params.filter(row => row.group === group)
  return createElement('div', null,
    resource.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh, retryLabel: t('diagRecheck') }),
    createElement('h4', { className: 'evo-subtitle' }, t('params.title')),
    createElement('p', { className: 'evo-muted' }, t('params.lede')),
    createElement('div', { className: 'evo-toolbar' },
      createElement('label', { className: 'evo-inline' },
        createElement('span', { className: 'evo-muted evo-small' }, t('params.filter.group')),
        createElement('select', { className: 'evo-select', value: group, 'aria-label': t('params.filter.group'), onChange: (event: { target: { value: string } }) => { setGroup(event.target.value) } },
          createElement('option', { value: '' }, t('params.filter.all')),
          groups.map(name => createElement('option', { key: name, value: name }, paramGroupLabel(face, name))),
        ),
      ),
      createElement('span', { className: 'evo-muted evo-small' }, t('params.count', { n: rows.length })),
      createElement('button', { type: 'button', className: 'evo-btn', onClick: refresh }, t('common.refresh')),
    ),
    createElement(ParamTable, { face, rows }),
  )
}

/** The diagnostics & params view. */
export function DiagnosticsView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const [tab, setTab] = useState<DiagnosticsTab>('diag')
  const tabs = [
    { id: 'diag', label: t('diagnostics.tabs.diag') },
    { id: 'doctor', label: t('diagnostics.tabs.doctor') },
    { id: 'params', label: t('diagnostics.tabs.params') },
  ]
  return createElement('div', { className: 'evo-view' },
    createElement(ViewHead, {
      title: t('diagnostics.title'),
      lede: t('diagnostics.lede'),
      actions: createElement('button', { type: 'button', className: 'evo-btn', onClick: () => { face.store.invalidate(['diagnostics.view', 'doctor.view', 'params.view']) } }, t('diagnostics.refreshAll')),
    }),
    createElement(Tabs, { label: t('diagnostics.title'), active: tab, tabs, onSelect: id => { setTab(id === 'doctor' ? 'doctor' : id === 'params' ? 'params' : 'diag') } }),
    createElement('div', { className: 'evo-view-body', role: 'tabpanel', id: tabPanelId(t('diagnostics.title')), 'aria-labelledby': tabButtonId(t('diagnostics.title'), tab), tabIndex: 0 },
      tab === 'diag' ? createElement(DiagPane, { key: 'diag', face }) : null,
      tab === 'doctor' ? createElement(DoctorPane, { key: 'doctor', face }) : null,
      tab === 'params' ? createElement(ParamsPane, { key: 'params', face }) : null,
    ),
  )
}
