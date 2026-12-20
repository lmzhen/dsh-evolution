/**
 * Health: structural health of the skill library. Verdict counters double as filters; rows list
 * findings (rule + count, uncalibrated rules say "no standard yet" instead of a number), and the
 * 13 probe signals are shown from the probe facts the maintenance view reports (missing signals
 * read "not run", never "healthy"). Unreadable skills are their own verdict and never a pass.
 */
import { createElement, useState, type ReactNode } from 'react'
import { normalizeHealth, type HealthFindingView, type HealthRowView, type HealthSignalView, type HealthView as HealthModel } from '../adapters-pages.ts'
import type { ViewFace } from '../context.ts'
import { formatDateTime } from '../format.ts'
import { localizeHealthDetail } from '../localize-server.ts'
import { translate, type MessageKey } from '../i18n/index.ts'
import { useResource } from '../ui/hooks.ts'
import { Badge, Card, FailureBlock, Spinner, ViewHead, humanizeKey, statusTone, statusWord, tryKey, type Tone } from '../ui/primitives.ts'

type HealthFilter = 'all' | 'attention' | 'unreadable' | 'healthy'

const ATTENTION: ReadonlySet<string> = new Set(['warn', 'error', 'needs-restructure'])

function verdictLabel(face: ViewFace, verdict: string): string {
  return tryKey(face.lang, 'health.verdict.' + verdict, humanizeKey(verdict))
}

function verdictTone(verdict: string): Tone {
  if (verdict === 'healthy') return 'ok'
  if (verdict === 'warn') return 'warn'
  if (verdict === 'needs-restructure') return 'warn'
  if (verdict === 'error' || verdict === 'unreadable') return 'error'
  return 'unknown'
}

function ruleLabel(face: ViewFace, rule: string): string {
  const direct = tryKey(face.lang, 'health.rule.' + rule, '')
  if (direct !== '') return direct
  return tryKey(face.lang, 'health.signal.' + rule, humanizeKey(rule))
}

function findingText(face: ViewFace, finding: HealthFindingView): string {
  const { t } = face
  const label = ruleLabel(face, finding.rule)
  if (!finding.countIsMeaningful) return label + ' · ' + t('health.count.notCalibrated')
  if (finding.count !== undefined && finding.count > 1) return label + ' ×' + String(finding.count)
  return label
}

function dimsText(face: ViewFace, row: HealthRowView): string {
  const dims = row.dims
  if (dims === undefined) return '—'
  const parts: string[] = []
  if (dims.bodyChars !== undefined) parts.push(face.t('health.dims.chars', { n: dims.bodyChars }))
  if (dims.bodyTokens !== undefined) parts.push(face.t('health.dims.tokens', { n: dims.bodyTokens }))
  if (dims.supportFiles !== undefined) parts.push(face.t('health.dims.files', { n: dims.supportFiles }))
  return parts.length === 0 ? '—' : parts.join(' · ')
}

function matches(row: HealthRowView, filter: HealthFilter, query: string): boolean {
  if (filter === 'attention' && !ATTENTION.has(row.verdict)) return false
  if (filter === 'unreadable' && row.verdict !== 'unreadable') return false
  if (filter === 'healthy' && row.verdict !== 'healthy') return false
  if (query === '') return true
  const needle = query.toLowerCase()
  return row.name.toLowerCase().includes(needle) || row.findings.some(finding => finding.rule.toLowerCase().includes(needle) || (finding.message ?? '').toLowerCase().includes(needle))
}

interface Counts {
  readonly healthy: number
  readonly warn: number
  readonly needsRestructure: number
  readonly error: number
  readonly unreadable: number
}

function countsOf(rows: readonly HealthRowView[]): Counts {
  const counts = { healthy: 0, warn: 0, needsRestructure: 0, error: 0, unreadable: 0 }
  for (const row of rows) {
    if (row.verdict === 'healthy') counts.healthy += 1
    else if (row.verdict === 'warn') counts.warn += 1
    else if (row.verdict === 'needs-restructure') counts.needsRestructure += 1
    else if (row.verdict === 'error') counts.error += 1
    else if (row.verdict === 'unreadable') counts.unreadable += 1
  }
  return counts
}

function VerdictTile(props: { readonly face: ViewFace; readonly active: boolean; readonly tone: Tone; readonly label: string; readonly count: number; readonly onClick: () => void }): ReactNode {
  return createElement('button', {
    type: 'button',
    className: props.active ? 'evo-filter-pill evo-filter-pill-active' : 'evo-filter-pill',
    'data-tone': props.tone === 'ok' ? 'ok' : props.tone === 'warn' ? 'warn' : props.tone === 'error' ? 'error' : undefined,
    'aria-pressed': props.active ? 'true' : 'false',
    onClick: props.onClick,
  },
    createElement('b', null, String(props.count)),
    createElement('span', null, props.label),
  )
}

function VerdictTiles(props: { readonly face: ViewFace; readonly counts: Counts; readonly filter: HealthFilter; readonly onFilter: (filter: HealthFilter) => void }): ReactNode {
  const { face, counts, filter, onFilter } = props
  const { t } = face
  const tile = (key: HealthFilter, label: string, count: number, tone: Tone): ReactNode => createElement(VerdictTile, {
    key, face, active: filter === key, tone, label, count, onClick: () => { onFilter(key) },
  })
  return createElement('div', { className: 'evo-filter-pills', role: 'group', 'aria-label': t('health.filter.label') },
    tile('all', t('health.filter.all'), counts.healthy + counts.warn + counts.needsRestructure + counts.error + counts.unreadable, 'neutral'),
    tile('healthy', t('health.verdict.healthy'), counts.healthy, 'ok'),
    tile('attention', t('health.filter.attention'), counts.warn + counts.needsRestructure + counts.error, 'warn'),
    tile('unreadable', t('health.verdict.unreadable'), counts.unreadable, 'error'),
  )
}

function RowItem(props: { readonly face: ViewFace; readonly row: HealthRowView }): ReactNode {
  const { face, row } = props
  const { t } = face
  return createElement('li', { className: 'evo-health-row' },
    createElement('div', { className: 'evo-health-head' },
      createElement('button', { type: 'button', className: 'evo-link', onClick: () => { face.openSkill(row.name) } }, row.name),
      createElement(Badge, { tone: verdictTone(row.verdict) }, verdictLabel(face, row.verdict)),
      row.protection === undefined ? null : createElement(Badge, { tone: 'neutral' }, t('health.protected')),
      createElement('span', { className: 'evo-muted evo-small' }, dimsText(face, row)),
    ),
    row.findings.length === 0
      ? createElement('p', { className: 'evo-muted evo-small' }, t('health.findings.none'))
      : createElement('ul', { className: 'evo-health-findings' },
        row.findings.map((finding, index) => createElement('li', { key: finding.rule + ':' + String(index), className: 'evo-health-finding' },
          createElement('span', { className: 'evo-badge', 'data-tone': finding.severity === 'error' ? 'error' : finding.severity === 'warn' ? 'warn' : 'neutral' }, findingText(face, finding)),
          finding.message === undefined ? null : createElement('span', { className: 'evo-muted' }, ' — ' + finding.message),
        )),
      ),
    row.verdict === 'unreadable' ? createElement('p', { className: 'evo-muted evo-small' }, t('health.unreadable.note')) : null,
  )
}

function RowsCard(props: { readonly face: ViewFace; readonly view: HealthModel; readonly filter: HealthFilter; readonly query: string; readonly onQuery: (value: string) => void }): ReactNode {
  const { face, view, filter, query } = props
  const { t } = face
  const rows = view.rows.filter(row => matches(row, filter, query))
  let body: ReactNode
  if (view.rows.length === 0) {
    body = createElement('p', { className: 'evo-muted' }, t('health.rows.empty'))
  } else if (rows.length === 0) {
    body = createElement('p', { className: 'evo-muted' }, t('health.rows.emptyFilter'))
  } else {
    body = createElement('ul', { className: 'evo-plain-list' }, rows.map(row => createElement(RowItem, { key: row.name, face, row })))
  }
  return createElement(Card, {
    className: 'evo-card-flat evo-health-card',
    title: t('health.rows.title'),
    hint: t('health.rows.count', { n: view.rows.length }),
    actions: createElement('input', {
      type: 'search', className: 'evo-input', value: query, placeholder: t('health.filter.label'), 'aria-label': t('health.filter.label'),
      onChange: (event: { target: { value: string } }) => { props.onQuery(event.target.value) },
    }),
  }, body,
    view.truncated ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, t('health.rows.truncated', { n: view.rows.length })) : null,
  )
}

function signalWord(face: ViewFace, signal: HealthSignalView): string {
  if (signal.status === 'not-run') return translate(face.lang, 'health.signals.notRun')
  if (signal.status === 'over') return translate(face.lang, 'maintenance.drift.over')
  if (signal.status === 'pass') return translate(face.lang, 'status.ok')
  return statusWord(face.lang, signal.status)
}

function signalTone(signal: HealthSignalView): Tone {
  if (signal.status === 'not-run') return 'unknown'
  if (signal.status === 'over') return 'warn'
  if (signal.status === 'pass') return 'ok'
  return statusTone(signal.status)
}

function SignalsCard(props: { readonly face: ViewFace; readonly signals: readonly HealthSignalView[] }): ReactNode {
  const { face, signals } = props
  const { t } = face
  const anyRun = signals.some(signal => signal.status !== 'not-run')
  return createElement(Card, { className: 'evo-table-card', title: t('health.signals.title'), hint: t('health.signals.lede') },
    anyRun
      ? createElement('div', { className: 'evo-table-wrap' }, createElement('table', { className: 'evo-table' },
        createElement('thead', null, createElement('tr', null,
          createElement('th', { scope: 'col' }, t('health.signals.col.signal')),
          createElement('th', { scope: 'col' }, t('health.signals.col.status')),
          createElement('th', { scope: 'col' }, t('health.signals.col.count')),
          createElement('th', { scope: 'col' }, t('maintenance.probe.detail')),
        )),
        createElement('tbody', null, signals.map(signal => createElement('tr', { key: signal.name },
          createElement('td', null, t(('health.signal.' + signal.name) as MessageKey)),
          createElement('td', null, createElement(Badge, { tone: signalTone(signal) }, signalWord(face, signal))),
          createElement('td', null, signal.count === undefined ? '—' : String(signal.count)),
          createElement('td', null, signal.detail === undefined ? '—' : localizeHealthDetail(face.lang, signal.detail)),
        ))),
      ))
      : createElement('p', { className: 'evo-muted' }, t('health.signals.empty')),
  )
}

function RuleSummaryCard(props: { readonly face: ViewFace; readonly rows: readonly HealthRowView[] }): ReactNode {
  const { face, rows } = props
  const { t } = face
  const byRule = new Map<string, { count: number; skills: string[]; meaningful: boolean }>()
  for (const row of rows) {
    for (const finding of row.findings) {
      const entry = byRule.get(finding.rule) ?? { count: 0, skills: [], meaningful: finding.countIsMeaningful }
      entry.count += 1
      if (!entry.skills.includes(row.name)) entry.skills.push(row.name)
      entry.meaningful = entry.meaningful && finding.countIsMeaningful
      byRule.set(finding.rule, entry)
    }
  }
  const entries = [...byRule.entries()]
  return createElement(Card, { className: 'evo-table-card', title: t('health.rules.title') },
    entries.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('health.rules.empty'))
      : createElement('div', { className: 'evo-table-wrap' }, createElement('table', { className: 'evo-table' },
        createElement('thead', null, createElement('tr', null,
          createElement('th', { scope: 'col' }, t('health.col.rule')),
          createElement('th', { scope: 'col' }, t('health.col.skills')),
          createElement('th', { scope: 'col' }, t('health.col.count')),
        )),
        createElement('tbody', null, entries.map(([rule, entry]) => createElement('tr', { key: rule },
          createElement('td', null, ruleLabel(face, rule)),
          createElement('td', null, entry.skills.join(', ')),
          createElement('td', null, entry.meaningful ? String(entry.count) : t('health.count.notCalibrated')),
        ))),
      )),
  )
}

function ScanLine(props: { readonly face: ViewFace; readonly view: HealthModel }): ReactNode {
  const { face, view } = props
  const { t } = face
  const parts: ReactNode[] = []
  const scanWord = view.scan.status === 'complete' ? t('health.scan.complete') : view.scan.status === 'partial' ? t('health.scan.partial') : t('health.scan.unavailable')
  parts.push(createElement(Badge, { key: 'scan', tone: view.scan.status === 'complete' ? 'ok' : view.scan.status === 'partial' ? 'warn' : 'error' }, scanWord))
  if (view.readAt !== undefined) parts.push(createElement('span', { key: 'read', className: 'evo-muted evo-small' }, t('health.readAt', { at: formatDateTime(view.readAt) })))
  else parts.push(createElement('span', { key: 'read', className: 'evo-muted evo-small' }, t('health.readAt.unknown')))
  if (view.scan.unreadable.length > 0) parts.push(createElement('span', { key: 'unreadable', className: 'evo-notice evo-notice-error' }, t('health.partial') + ' ' + view.scan.unreadable.join(', ')))
  return createElement('div', { className: 'evo-toolbar' }, ...parts)
}

/** The health view. */
export function HealthView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const rowsQuery = useResource(face.store, 'skillHealth.rows:200', () => face.api.query('skillHealth.rows', { limit: 200 }))
  const maintQuery = useResource(face.store, 'maintenance.view', () => face.api.query('maintenance.view'))
  const [filter, setFilter] = useState<HealthFilter>('all')
  const [query, setQuery] = useState('')
  const busy = rowsQuery.resource?.refreshing === true
  const head = createElement(ViewHead, {
    title: t('health.title'),
    lede: t('health.lede'),
    actions: createElement('button', { type: 'button', className: 'evo-btn', disabled: busy, onClick: () => { rowsQuery.refresh(); maintQuery.refresh() } }, busy ? t('common.loading') : t('common.refresh')),
  })
  if (rowsQuery.resource?.data === undefined) {
    const body = rowsQuery.resource?.phase === 'failed' && rowsQuery.resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: rowsQuery.resource.failure, onRetry: rowsQuery.retry })
      : createElement(Spinner, { t })
    return createElement('div', { className: 'evo-view' }, head, body)
  }
  const healthFacts = maintQuery.resource?.data?.facts.health
  const view = normalizeHealth(rowsQuery.resource.data, healthFacts)
  const counts = countsOf(view.rows)
  const attentionTotal = counts.warn + counts.needsRestructure + counts.error
  return createElement('div', { className: 'evo-view' }, head,
    createElement('div', { className: 'evo-view-body' },
      rowsQuery.resource.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: rowsQuery.resource.lastFailure, onRetry: rowsQuery.refresh }),
      createElement(ScanLine, { face, view }),
      counts.unreadable > 0 ? createElement('p', { className: 'evo-muted evo-small' }, t('health.unreadable.hint')) : null,
      createElement(VerdictTiles, { face, counts, filter, onFilter: setFilter }),
      // QA-09: the "nothing needs attention" banner is the all-skills verdict; with an active
      // filter/query the filtered empty state already explains the empty list (no double sentence).
      attentionTotal === 0 && counts.unreadable === 0 && view.rows.length > 0 && filter === 'all' && query === ''
        ? createElement('p', { className: 'evo-ok-line' }, t('health.complete'))
        : null,
      createElement(RowsCard, { face, view, filter, query, onQuery: setQuery }),
      createElement(RuleSummaryCard, { face, rows: view.rows }),
      createElement(SignalsCard, { face, signals: view.signals }),
    ),
  )
}
