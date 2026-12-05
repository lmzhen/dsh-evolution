/**
 * The panel body: a four-state summary plus the list aggregated BY RULE.
 *
 * It renders plain data and callbacks handed in by the sidebar (`inject`), never a service, and it
 * holds no facts of its own. Two rules of the house are visible here: a rule whose threshold is not
 * calibrated yet is NAMED WITHOUT A NUMBER (the number is the thing we do not have), and a skill
 * that could not be read is listed as unreadable — silence would read as a pass.
 * @module @deepseek-ai/dsh-evolution-skill-health/client
 */

import { createElement, useEffect, useRef, useState, type ReactNode } from 'react'
// The stylesheet is scoped to this class; without it on the root element the panel renders unstyled.
import { CSS_TAG_ID } from './styles.ts'
import type { HealthOutcome } from './api.ts'
import { platformSegmentedTabs } from './platform-tabs.ts'
import { healthViewModel } from './health-presentation.ts'
import type { RouteFailure } from '@deepseek-ai/dsh-evolution-client-kit/generated/route-client'
import type { SkillHealthWireDims, SkillHealthWireFinding, SkillHealthWireRow } from '@deepseek-ai/dsh-evolution-core/skills'
import type { ProposalView } from '@deepseek-ai/dsh-evolution-core'
import { FailureBlock } from '@deepseek-ai/dsh-evolution-client-kit/generated/states'
import { FALLBACKS } from '@deepseek-ai/dsh-evolution-client-kit/generated/fallbacks'
import { EmptyState, fillTemplate, formatLocalClock, formatLocalDateTime, isSameLocalDay } from '@deepseek-ai/dsh-evolution-client-kit'

export type HealthFinding = SkillHealthWireFinding
export type HealthDims = SkillHealthWireDims
export type HealthRow = SkillHealthWireRow

/** One semantic proposal as core projects it (R2-11(d): no second subset type). */
export type HealthProposal = ProposalView

/** What the sidebar hands the component. */
export interface HealthFace {
  rows: HealthRow[]
  /** Semantic proposals from the one proposer; empty means none were handed in. */
  proposals?: HealthProposal[]
  /** True when the host could not finish the scan: the counts below are then a lower bound. */
  truncated: boolean
  /** Opens the skill-history panel for one skill, when that panel is present. */
  openHistory?: (name: string) => void
  /** Reads the scan result from the host route. Absent faces render their seeded rows unchanged. */
  loadRows?: () => Promise<HealthOutcome>
  /** Whether the host has answered at least once; the seed is not an empty result. */
  loaded?: boolean
  /** Semantic proposals are a separate lane; unavailable must not read as "nothing to extract". */
  proposalStatus?: 'available' | 'unavailable' | 'stale'
  /** Host scan time and status, when the route supplied them. */
  readAt?: number
  scan?: { status: 'complete' | 'unavailable' | 'truncated' }
  /** The seat's translator for this bundle's dictionary — the panel never reaches for a service. */
  t: HealthTranslate
}

/** Translator shape the panel needs: keys plus `.one`/placeholder values. */
type HealthTranslate = (key: string, values?: Readonly<Record<string, string | number>>) => string

/** Kinds in the order the summary reads them. */
const KINDS = ['healthy', 'warn', 'needs-restructure', 'error', 'unreadable'] as const

/** UI tone per verdict; the CSS keys are ok/warn/error/unreadable. */
const RULE_KEYS = new Set(['unreadable-skill', 'body-oversize-2x', 'body-oversize', 'stamp-density', 'body-without-support', 'references-sprawl', 'scope-overloaded', 'write-ghost'])

/** A rule speaks the operator's language; an unknown rule keeps its raw id rather than inventing one. */
function ruleName(t: (key: string) => string, rule: string): string {
  if (!RULE_KEYS.has(rule)) return rule
  const key = 'rule.' + rule
  const label = t(key)
  return label === key ? rule : label
}

const TONE: Readonly<Record<HealthRow['verdict'], string>> = Object.freeze({
  healthy: 'ok',
  warn: 'warn',
  'needs-restructure': 'warn',
  error: 'error',
  unreadable: 'unreadable',
})

/** One row per rule, with the skills that carry it — the view the report is actually read in. */
function byRule(rows: readonly HealthRow[]): Array<{ rule: string; count: number; skills: string[] }> {
  const table = new Map<string, { rule: string; count: number; skills: string[] }>()
  for (const row of rows) {
    for (const finding of row.findings) {
      const entry = table.get(finding.rule) ?? { rule: finding.rule, count: 0, skills: [] }
      entry.count = finding.countIsMeaningful ? entry.count + finding.count : entry.count
      entry.skills.push(row.name)
      table.set(finding.rule, entry)
    }
  }
  return [...table.values()].sort((a, b) => b.skills.length - a.skills.length || a.rule.localeCompare(b.rule))
}

/** The verdict a rule's row speaks in: the worst one among the skills that carry it. */
function worstVerdict(face: HealthFace, skills: readonly string[]): string {
  const order = ['error', 'needs-restructure', 'warn', 'unreadable', 'healthy']
  let worst = 'healthy'
  for (const row of face.rows) {
    if (!skills.includes(row.name)) continue
    if (order.indexOf(row.verdict) < order.indexOf(worst)) worst = row.verdict
  }
  return worst
}

/** A copy button that reports the clipboard verdict instead of swallowing it. */
function CopyButton(props: { command: string; t: (key: string) => string; role: string; label: string }): ReactNode {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle')
  const copy = async (): Promise<void> => {
    try {
      if (typeof navigator === 'undefined' || navigator.clipboard === undefined) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(props.command)
      setState('ok')
    } catch { setState('fail') }
  }
  const text = state === 'ok' ? props.t('copy.copied') : state === 'fail' ? props.t('copy.failed') : props.label
  return createElement('button', { type: 'button', 'data-role': props.role, 'data-copy-state': state, onClick: () => { void copy() } }, text)
}

function skillRowNode(face: HealthFace, t: (key: string) => string, row: HealthRow, compact = false): ReactNode {
  return createElement('div', { key: row.name, 'data-role': 'skill-row', 'data-tone': row.verdict },
    createElement('span', { 'data-role': 'skill-name' }, row.name),
    createElement('span', { 'data-role': 'skill-verdict' }, t('verdict.' + row.verdict)),
    createElement('span', { 'data-role': 'skill-findings' }, row.findings.length === 0 ? t('findings.none') : row.findings.map(finding => ruleName(t, finding.rule)).join(t('punct.slash'))),
    row.verdict === 'unreadable' ? createElement('span', { 'data-role': 'skill-unreadable-note' }, t('unreadable.note')) : null,
    row.protection === undefined || row.protection === null ? null : createElement('span', { 'data-role': 'skill-protection' }, t('protected') + t('punct.colon') + row.protection),
    createElement('span', { 'data-role': 'skill-dims' }, t('dims.body') + t('punct.colon') + String(row.dims?.bodyChars ?? t('dims.unknown')) + t('punct.dot') + t('dims.support') + t('punct.colon') + String(row.dims?.supportFiles ?? t('dims.unknown'))),
    createElement('span', { 'data-role': 'skill-row-actions' },
      createElement('button', { type: 'button', 'data-role': 'action-history', disabled: face.openHistory === undefined, onClick: () => { face.openHistory?.(row.name) } }, t('action.history')),
      compact
        ? createElement('details', { 'data-role': 'skill-more' },
          createElement('summary', null, t('action.more')),
          createElement(CopyButton, { command: '/evolution skill history ' + row.name, t, role: 'action-copy', label: t('action.copy') }),
        )
        : createElement(CopyButton, { command: '/evolution skill history ' + row.name, t, role: 'action-copy', label: t('action.copy') }),
    ),
  )
}

/** H4: issues first, normal items folded behind one native details summary. */
function skillQueue(face: HealthFace, t: HealthTranslate, model: ReturnType<typeof healthViewModel>): ReactNode {
  return createElement('div', { 'data-role': 'skill-queue' },
    createElement('h3', { 'data-role': 'group-title' }, t('group.bySkill')),
    model.hasIssues ? null : createElement('div', { 'data-role': 'health-complete' }, t('health.complete')),
    ...model.issues.map(row => skillRowNode(face, t, row)),
    model.normal.length === 0 ? null : createElement('details', { 'data-role': 'health-normal', className: 'evo-health-normal' },
      createElement('summary', null, t('health.normal', { n: model.normal.length })),
      ...model.normal.map(row => skillRowNode(face, t, row, true))),
  )
}

/** The scan clock: today reads as "今天 HH:MM"; older reads keep the full local time (title shows it). */
function readAtNode(value: number | undefined, t: (key: string) => string): ReactNode {
  const full = value === undefined ? null : formatLocalDateTime(value, { seconds: true })
  if (value === undefined || full === null) return createElement('span', { 'data-role': 'read-at' }, t('readAt.unknown'))
  const clock = formatLocalClock(value, { seconds: false })
  const text = isSameLocalDay(value) && clock !== null ? t('readAt.today') + ' ' + clock : full
  return createElement('span', { 'data-role': 'read-at', title: full }, text)
}

/** The count column's unit: most rules count skills; these two count timestamps/files. */
const COUNT_UNIT: Readonly<Record<string, string>> = { 'stamp-density': 'count.unit.stamps', 'references-sprawl': 'count.unit.files' }

/** The rule table: a grid so counts line up, with a tone bar per row and skill pills. */
function ruleTable(face: HealthFace, t: (key: string) => string): ReactNode {
  const rows = byRule(face.rows)
  if (rows.length === 0) return createElement(EmptyState, { title: t('rule.empty'), className: 'evo-health-empty', variant: 'compact' })
  const cell = (role: string, children: ReactNode, key?: string): ReactNode =>
    createElement('td', key === undefined ? { 'data-role': role } : { 'data-role': role, key }, children)
  const table = createElement('table', { 'data-role': 'rule-table' },
    createElement('thead', null, createElement('tr', { 'data-role': 'rule-head' },
      createElement('th', { scope: 'col', 'data-role': 'rule-name' }, t('col.rule')),
      createElement('th', { scope: 'col', 'data-role': 'skills' }, t('col.skills')),
      createElement('th', { scope: 'col', 'data-role': 'rule-count' }, t('col.count')),
    )),
    createElement('tbody', null, rows.map(entry => createElement('tr', {
      key: entry.rule,
      'data-role': 'rule-row',
      'data-tone': TONE[worstVerdict(face, entry.skills) as HealthRow['verdict']],
    },
    cell('rule-name', ruleName(t, entry.rule)),
    cell('skills', entry.skills.map((name, i) => createElement('span', { 'data-role': 'skill-pill', key: name + ':' + String(i), title: name }, name))),
    cell('rule-count', entry.count === 0
      ? createElement('span', { title: t('count.notCalibrated'), 'data-role': 'rule-count-none' }, '—')
      : createElement('span', { 'data-role': 'rule-count-value' }, String(entry.count) + ' ' + t(COUNT_UNIT[entry.rule] ?? 'count.unit.skills'))),
    ))),
  )
  return createElement('div', { 'data-evo-table-wrap': '' }, table)
}

/**
 * Render the panel.
 * @param props - the face (`{ rows, truncated, openHistory? }`) and the locale seat's translator.
 * @returns the panel body.
 */
/** The shared four-state failure block, spoken through this bundle's keys. */
function failureBlock(t: (key: string) => string, failure: RouteFailure): ReactNode {
  const translate = (key: string, values?: Readonly<Record<string, string | number>>): string => {
    const text = t(key)
    return values === undefined ? text : fillTemplate(text, values)
  }
  return FailureBlock({ failure, t: translate, fallback: FALLBACKS['skill-health'] })
}

export function SkillHealthPanel(face: HealthFace): ReactNode {
  const t = face.t
  // The face seeds the first paint; the host route replaces it once read. A refusal keeps the seed
  // (so the counts stay a lower bound) and reports the host's own sentence instead of a verdict.
  const [view, setView] = useState<HealthFace>(face)
  const [failed, setFailed] = useState<RouteFailure | undefined>(undefined)
  const [loading, setLoading] = useState(face.loadRows !== undefined && face.loaded !== true)
  const [lastReadAt, setLastReadAt] = useState<number | undefined>(face.readAt)
  const [scan, setScan] = useState(face.scan)
  const [viewMode, setViewMode] = useState<'skills' | 'rules'>('skills')
  const [verdictFilter, setVerdictFilter] = useState<HealthRow['verdict'] | undefined>(undefined)
  // The parent rebuilds this face object on every render; depending on the object would
  // re-run the effect, keep `loading` true forever and flash the loading note beside loaded rows.
  const firstLoad = useRef(false)
  const readTicket = useRef(0)
  /** One read trigger for first paint and the refresh button; the latest answer wins. */
  const load = (): (() => void) => {
    const read = face.loadRows
    if (read === undefined) return () => {}
    const ticket = ++readTicket.current
    setLoading(true)
    read()
      .then((outcome) => {
        if (ticket !== readTicket.current) return
        if (outcome.ok) {
          const payload = outcome.payload
          setView({
            ...face,
            rows: payload.rows,
            truncated: payload.truncated,
            proposals: payload.proposals ?? [],
            loaded: true,
            ...(payload.proposalStatus === undefined ? {} : { proposalStatus: payload.proposalStatus }),
          })
          setLastReadAt(payload.readAt)
          setScan(payload.scan)
          setFailed(undefined)
        } else setFailed(outcome.failure)
      })
      .catch(() => { if (ticket === readTicket.current) setFailed({ kind: 'server', status: 0 }) })
      .finally(() => { if (ticket === readTicket.current) setLoading(false) })
    return () => {}
  }
  useEffect(() => {
    if (firstLoad.current || face.loadRows === undefined) return
    firstLoad.current = true
    load()
  }, [face])
  const counts = new Map(KINDS.map(kind => [kind, view.rows.filter((row: HealthRow) => row.verdict === kind).length]))
  // Four verdict cards, not one sentence: the number is the fact a reader scans for, and the tone
  // bar carries the severity. A verdict with no rows still shows its zero — silence would read as
  // 'not checked' rather than 'nothing found'.
  const shown: HealthFace = verdictFilter === undefined ? view : { ...view, rows: view.rows.filter(row => row.verdict === verdictFilter) }
  const stats = createElement('div', { 'data-role': 'stats' },
    KINDS.map(kind => createElement('button', {
      key: kind, type: 'button', 'data-role': 'stat', 'data-tone': TONE[kind],
      'aria-pressed': verdictFilter === kind ? 'true' : 'false',
      'aria-label': t('verdict.' + kind),
      disabled: (counts.get(kind) ?? 0) === 0,
      onClick: () => { setVerdictFilter(previous => previous === kind ? undefined : kind) },
    },
      createElement('span', { 'data-role': 'stat-value' }, String(counts.get(kind) ?? 0)),
      createElement('span', { 'data-role': 'stat-label' }, t('verdict.' + kind)),
    )),
  )
  return createElement('section', { className: CSS_TAG_ID },
    createElement('div', { 'data-role': 'header' },
      createElement('div', { 'data-role': 'header-meta' },
        readAtNode(lastReadAt, t),
        createElement('span', { 'data-role': 'scan-status' }, t('scan.' + (scan?.status ?? 'unavailable'))),
      ),
      createElement('button', { type: 'button', 'data-role': 'refresh', disabled: loading, onClick: () => { load() } }, t('refresh')),
    ),
    createElement('p', { 'data-role': 'hint' }, t('hint')),
    failed !== undefined || scan?.status === 'unavailable' || view.loaded !== true ? null : stats,
    loading ? createElement('p', { 'data-role': 'note' }, t('loading')) : null,
    view.truncated ? createElement('p', { 'data-role': 'note' }, t('scan.truncated')) : null,
    failed === undefined ? null : createElement('div', { 'data-role': 'note' }, failureBlock(t, failed)),
    view.loaded === true && view.rows.length === 0 ? createElement('p', { 'data-role': 'note' }, t('empty.noneReported')) : null,
    view.proposalStatus === 'unavailable' && (view.proposals ?? []).length === 0
      ? createElement('p', { 'data-role': 'note' }, t('proposal.unavailable'))
      : null,
    view.proposalStatus === 'stale' && (view.proposals ?? []).length === 0
      ? createElement('p', { 'data-role': 'note' }, t('proposal.stale'))
      : null,
    (view.proposals ?? []).length > 0
      ? createElement('details', { 'data-role': 'proposals' },
        createElement('summary', { 'data-role': 'group-title' }, t('group.proposals') + ' (' + String((view.proposals ?? []).length) + ')'),
        ...(view.proposals ?? []).map(proposal => {
          return createElement('div', { key: proposal.id, 'data-role': 'proposal' },
            createElement('p', { 'data-role': 'proposal-summary' }, proposal.source + ' — ' + t('proposal.outcome.' + proposal.outcome)),
            createElement('p', { 'data-role': 'proposal-status' }, t('proposal.status.' + proposal.status)),
            createElement('details', { 'data-role': 'proposal-provenance' },
              createElement('summary', null, t('proposal.provenance')),
              createElement('p', { 'data-role': 'proposal-owner' }, t('proposal.owner') + t('punct.colon') +
                (proposal.owner.mode === 'covered'
                  ? t('proposal.owner.covered') + (proposal.owner.name === undefined ? '' : ': ' + proposal.owner.name)
                  : t('proposal.owner.owner-gap') + (proposal.owner.neededOwner === undefined ? '' : ': ' + proposal.owner.neededOwner))),
              proposal.provenance === undefined ? null : createElement('p', null, proposal.provenance.promptVersion + (proposal.provenance.model === undefined ? '' : t('punct.dot') + proposal.provenance.model) + t('punct.dot') + proposal.provenance.runId + t('punct.dot') + new Date(proposal.provenance.at).toLocaleString() + (proposal.provenance.promptHash === undefined ? '' : t('punct.dot') + '#' + proposal.provenance.promptHash.slice(0, 8)))),
            proposal.residual === undefined || proposal.residual.trim() === '' ? null : createElement('p', { 'data-role': 'proposal-kept' },
              t('proposal.kept') + t('punct.colon') + proposal.residual.trim().slice(0, 160)),
            (proposal.parts ?? []).length === 0 ? null : createElement('p', { 'data-role': 'proposal-reusable' },
              t('proposal.reusable') + t('punct.colon') + (proposal.parts ?? []).map(part => part.heading).join(t('punct.list'))),
            (proposal.warnings ?? []).length === 0 ? null : createElement('p', { 'data-role': 'proposal-warnings' },
              t('proposal.warnings') + t('punct.colon') + (proposal.warnings ?? []).join(t('punct.warning'))),
          )
        }),
      )
      : null,
    (() => {
      const Tabs = platformSegmentedTabs()
      const items = [
        { value: 'skills', label: t('group.bySkill'), id: 'evo-health-tab-skills', panelId: 'evo-health-skills' },
        { value: 'rules', label: t('group.byRule'), id: 'evo-health-tab-rules', panelId: 'evo-health-rules' },
      ] as const
      if (Tabs !== undefined) {
        return createElement(Tabs as never, { items, value: viewMode, onChange: (next: string) => { setViewMode(next === 'rules' ? 'rules' : 'skills') }, label: t('group.byRule') })
      }
      return createElement('div', { role: 'tablist', 'data-role': 'view-tabs' },
        items.map(item => createElement('button', {
          key: item.value, type: 'button', role: 'tab', 'aria-selected': viewMode === item.value ? 'true' : 'false',
          'aria-controls': item.panelId, id: item.id,
          onClick: () => { setViewMode(item.value === 'rules' ? 'rules' : 'skills') },
        }, item.label)))
    })(),
    viewMode === 'skills'
      ? failed !== undefined || scan?.status === 'unavailable' || view.loaded !== true
        ? null
        : createElement('div', { id: 'evo-health-skills', role: 'tabpanel' }, skillQueue(shown, t, healthViewModel(shown.rows)))
      : createElement('div', { id: 'evo-health-rules', role: 'tabpanel' },
        createElement('h3', { 'data-role': 'group-title' }, t('ruleTable.title')), ruleTable(shown, t)),
  )
}
