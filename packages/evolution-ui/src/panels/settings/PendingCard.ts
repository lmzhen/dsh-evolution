/**
 * The "writes awaiting approval" card: the staged write window, with the two decisions on each row.
 *
 * It is a card in the SAME section and wears the SAME shell as the parameter cards (header with title,
 * count and chevron; body of field blocks; a button row per block), so nothing here invents a second
 * visual language. Two things differ on purpose: the data comes from the host's approval routes rather
 * than the settings transport, and its three states are distinct — "reading", "nothing staged" and "the
 * read failed" each say so in their own words (E7: merging the first two is what made an empty panel
 * look like lost data).
 *
 * Every decision re-reads the window instead of predicting the outcome: the host owns the state, and a
 * refusal is shown with the host's own sentence.
 * @module @deepseek-ai/dsh-evolution-ui/panels/settings/client/PendingCard
 */
import { createElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { hunkRows } from '../hunk-lines.ts'
import type { FallbackHint } from '@deepseek-ai/dsh-evolution-client-kit/generated/contracts'
import { FailureBlock, failureText } from '@deepseek-ai/dsh-evolution-client-kit/generated/states'
import { DecisionFrame, EmptyState } from '@deepseek-ai/dsh-evolution-client-kit'
import type { ApprovalApi, PendingRow } from './api.ts'
import type { MessageKey } from './messages.ts'
import {
  beginAction, clearedStale, collapsed, endAction, expanded, failed, INITIAL_PENDING_STATE, loaded, loading, markedStale, noticed, previewArrived,
  type PendingState, type PreviewView,
} from './pending-state.ts'

/** Injected face: the copy seat and the host calls. No hook compartment — this card keeps its own state. */
export interface PendingCardFace {
  t: (key: MessageKey, values?: Readonly<Record<string, string | number>>) => string
  api: ApprovalApi
  /**
   * U-6 (registry `approvalConfirm`): read PER RENDER, like the entry's own seat probe — a value
   * captured once would pin the gate for the life of the fiber. Absent ⇒ the safe default `ask` (only
 * an explicit `auto` skips the confirmation).
   */
  confirmMode?: () => 'auto' | 'ask'
  /** Subscribe to settings changes; the card re-reads the effective value after each change. */
  subscribeConfirmMode?: (listener: () => void) => () => void
  /** G5/W7 S4: the command-face fallback rendered with an unreachable/unauthenticated failure. */
  fallback?: FallbackHint | undefined
  /** Empty-state next step: open the skill history view when the workbench supplies it. */
  onHistory?: (() => void) | undefined
}


/**
 * U-6: the registry's gate word, read out of a section's user layer. ONE definition, exported so the
 * mapping itself is judgeable: the entry does the wiring, this does the reading. Anything that is not
 * one of the two explicit words falls back to the shipped default (`ask`) — a document written by a
 * future version must not silently turn the confirmation ON, and a typo must not turn it off. The
 * independent review flagged that this reader had no case at all (P2-11).
 */
export function confirmModeFrom(section: unknown): 'auto' | 'ask' {
  const value = typeof section === 'object' && section !== null ? (section as Record<string, unknown>).approvalConfirm : undefined
  // Only an explicit `auto` may execute without a confirmation. Unknown, unloaded or
  // legacy `timeout` all take the safe branch; a legacy timeout must not auto-execute.
  return value === 'auto' ? 'auto' : 'ask'
}

/** Which word one age bucket gets; an unknown bucket falls back to the count form. */
const AGE_KEYS: Readonly<Record<string, MessageKey>> = Object.freeze({
  now: 'approvalAgeNow',
  minutes: 'approvalAgeMinutes',
  hours: 'approvalAgeHours',
  days: 'approvalAgeDays',
  months: 'approvalAgeMonths',
  years: 'approvalAgeYears',
})

/** Which word one staged kind gets. */
/** Verbs the host can report; unknown verbs fall back to the raw word. */
const VERB_KEYS: Readonly<Record<string, MessageKey>> = Object.freeze({
  add: 'approvalVerbAdd',
  create: 'approvalVerbCreate',
  update: 'approvalVerbUpdate',
  replace: 'approvalVerbUpdate',
  patch: 'approvalVerbUpdate',
  remove: 'approvalVerbRemove',
  delete: 'approvalVerbDelete',
  archive: 'approvalVerbArchive',
  restore: 'approvalVerbRestore',
  merge: 'approvalVerbMerge',
})

const KIND_KEYS: Readonly<Record<PendingRow['kind'], MessageKey>> = Object.freeze({
  memory: 'approvalKindMemory',
  skill: 'approvalKindSkill',
  capability: 'approvalKindCapability',
})

/**
 * Render the pending window.
 * @param props - the copy seat and the host calls.
 * @returns the card.
 */
export function PendingCard(props: PendingCardFace): ReactNode {
  const { t, api } = props
  // The shared failure renderer speaks key-STRING; this card's keys stay typed at this one boundary.
  const translate = (key: string, values?: Readonly<Record<string, string | number>>): string => t(key as MessageKey, values)
  // U-6: which entry is ARMED for a second click. Only an explicit `auto` never arms: an approval batch
  // must not be interrupted by a confirmation nobody asked for (31 号 §U-6 的风险行).
  const readConfirmMode = (): 'auto' | 'ask' => props.confirmMode?.() ?? 'ask'
  const [confirmMode, setConfirmMode] = useState<'auto' | 'ask'>(readConfirmMode)
  useEffect(() => {
    const sync = (): void => { setConfirmMode(readConfirmMode()) }
    sync()
    return props.subscribeConfirmMode?.(sync)
  }, [props.confirmMode, props.subscribeConfirmMode])
  const [armed, setArmed] = useState<string | null>(null)
  const [state, setState] = useState<PendingState>(INITIAL_PENDING_STATE)
  const [open, setOpen] = useState(true)
  // P2-3: both an empty window and a window that gains rows open, so the state/decision is visible.
  const viewKind = state.view.kind
  const rowCount = state.view.kind === 'ready' ? state.view.rows.length : 0
  useEffect(() => {
    if (viewKind === 'empty') setOpen(true)
    else if (viewKind === 'ready' && rowCount > 0) setOpen(true)
  }, [viewKind, rowCount])
  // The card reads the LATEST state from a holder rather than through an update function: the ambient
  // React surface this package carries has no updater form, and an action's answer arrives after an
  // await, when the render that started it is long gone.
  const latest = useRef(state)
  const apply = (next: (previous: PendingState) => PendingState): void => {
    const value = next(latest.current)
    latest.current = value
    setState(value)
  }

  /**
   * Read the window the card is about: the writes WAITING and the writes RUNNING.
   *
   * T4-05/A47: the route has always taken `?status=` — the CLI asks for both lists — but this card
   * asked for neither, so a record whose approve died between the claim and the decision showed as
   * "nothing is waiting for a decision" while `/evolution pending` and doctor listed it. The two
   * answers are ordered the way the CLI orders them (waiting first); either one failing fails the
   * read, because a half-list would read as a complete window.
   */
  // G4/4.1 (second half): the read ticket skill-history/Panel.ts already uses for the same hazard.
  // Without it a slow read that lands after a newer one writes its stale window over the fresh one
  // (measured: the focused re-read resolved first, then the mount read landed and replaced the rows).
  const readTicket = useRef(0)
  const previewTicket = useRef(0)
  const actionTickets = useRef(new Map<string, number>())

  const load = async (): Promise<void> => {
    apply(loading)
    const ticket = readTicket.current + 1
    readTicket.current = ticket
    const [waiting, running] = await Promise.all([api.pending(), api.pending('executing')])
    // Only the newest read may write state: an older answer is a fact about a window that has
    // already been replaced.
    if (readTicket.current !== ticket) return
    if (!waiting.ok) {
      apply(current => failed(current, waiting.failure))
      return
    }
    if (!running.ok) {
      apply(current => failed(current, running.failure))
      return
    }
    apply(current => loaded(current, [...waiting.data, ...running.data]))
  }

  useEffect(() => {
    void load()
    // T5-04/A59: the window is owned by the host and changes WHILE this card is mounted (an agent
    // stages a write mid-session). Reading exactly once left the empty sentence standing after a
    // write had been staged — "nothing is waiting" when something was — and the only way out was
    // leaving the partition. Deliberately not a timer (the family has no polling precedent): a
    // window focus re-read, plus the explicit refresh control in the header.
    const onFocus = (): void => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { window.removeEventListener('focus', onFocus) }
  }, [])

  const decide = (id: string, action: 'approve' | 'reject' | 'release'): void => {
    if (latest.current.busy.includes(id)) return
    const ticket = (actionTickets.current.get(id) ?? 0) + 1
    actionTickets.current.set(id, ticket)
    apply(current => beginAction(current, id))
    void (async () => {
      const answer = action === 'approve' ? await api.approve(id) : action === 'reject' ? await api.reject(id) : await api.release(id)
      if (actionTickets.current.get(id) !== ticket) return
      if (!answer.ok) {
        // The host's own sentence, never a generic summary: the service now
        // returns a structured code, and STALE_VERSION is the one refusal with a
        // recovery action (issue #29 2a/2b).
        const stale = answer.failure.kind === 'refused' && answer.failure.code === 'STALE_VERSION'
        apply(current => {
          const ended = endAction(current, id)
          return noticed(stale ? markedStale(ended, id) : ended, failureText(answer.failure, translate))
        })
        return
      }
      apply(current => noticed(endAction(current, id), null))
      // The decision landed: re-read rather than removing the row locally, so the list always shows
      // what the host actually holds.
      await load()
    })()
  }

  /**
   * Re-stage one stale record: the host rebuilds its plan from the CURRENT bytes
   * and updates the same row in place (no new id, no approval). A success reloads
   * the window and opens the fresh preview, so the operator reviews the new bytes
   * before the decision is theirs again.
   */
  const restage = (id: string): void => {
    if (latest.current.busy.includes(id)) return
    const ticket = (actionTickets.current.get(id) ?? 0) + 1
    actionTickets.current.set(id, ticket)
    apply(current => beginAction(current, id))
    void (async () => {
      const answer = await api.restage(id)
      if (actionTickets.current.get(id) !== ticket) return
      if (!answer.ok) {
        apply(current => noticed(endAction(current, id), failureText(answer.failure, translate)))
        return
      }
      apply(current => previewArrived(expanded(clearedStale(endAction(current, id), id), id), id, { kind: 'loading' }))
      await loadPreview(id)
      await load()
    })()
  }

  const age = (row: PendingRow): string => {
    const key = AGE_KEYS[row.age.unit]
    if (key === undefined) return String(row.age.n)
    return t(key, { n: row.age.n })
  }

  /** Ask the host what this record would store; the answer lands only if the row is still open. */
  const loadPreview = async (id: string): Promise<void> => {
    const ticket = ++previewTicket.current
    const answer = await api.preview(id)
    if (ticket !== previewTicket.current || latest.current.open !== id) return
    const view: PreviewView = answer.ok
      ? answer.data.available ? { kind: 'ready', answer: answer.data } : { kind: 'unavailable', reason: answer.data.reason, ...(answer.data.code === undefined ? {} : { code: answer.data.code }) }
      : { kind: 'failed', failure: answer.failure }
    apply(current => {
      const next = previewArrived(current, id, view)
      // A stale preview is the same recovery signal as a stale approve.
      return view.kind === 'unavailable' && view.code === 'STALE_VERSION' ? markedStale(next, id) : next
    })
  }

  const togglePreview = (id: string): void => {
    if (state.open === id) {
      apply(collapsed)
      return
    }
    apply(current => expanded(current, id))
    void loadPreview(id)
  }

  /** The facts line, then the source view: the same shape the history panel's diff uses. */
  const preview = (view: PreviewView): ReactNode => {
    if (view.kind === 'loading') return createElement('p', { className: 'evolution-param-note', role: 'status' }, t('approvalPreviewReading'))
    if (view.kind === 'failed') return createElement('p', { className: 'evolution-param-error', role: 'status' }, failureText(view.failure, translate))
    if (view.kind === 'unavailable') return createElement('p', { className: 'evolution-param-error', role: 'status' }, t('approvalPreviewNone') + view.reason)
    const facts: ReactNode[] = [
      createElement('span', { className: 'evolution-param-fact', key: 'path' }, t('approvalPreviewPath', { path: view.answer.path })),
      createElement('span', { className: 'evolution-param-fact', key: 'added' }, t('approvalDiffAdded', { n: view.answer.linesAdded })),
      createElement('span', { className: 'evolution-param-fact', key: 'removed' }, t('approvalDiffRemoved', { n: view.answer.linesRemoved })),
      ...view.answer.truncated ? [createElement('span', { className: 'evolution-param-fact', key: 'cut' }, t('approvalDiffCut'))] : [],
    ]
    const lines: ReactNode[] = []
    // hunkRows() scopes the row key to its HUNK, exactly as document.ts does it.
    const multiHunk = view.answer.hunks.length > 1 || view.answer.hunks.some(hunk => hunk.path !== view.answer.path)
    for (const [hunkIndex, hunk] of view.answer.hunks.entries()) {
      if (multiHunk) lines.push(createElement('div', { key: 'hunk-' + String(hunkIndex), className: 'evolution-param-hunk-path', 'data-role': 'hunk-path' }, hunk.path))
      for (const row of hunkRows(hunk, hunkIndex)) {
        lines.push(createElement('div', {
          key: row.key,
          className: row.side === 'del' ? 'evolution-param-line-del' : 'evolution-param-line-add',
        }, (row.side === 'del' ? '- ' : '+ ') + row.text))
      }
    }
    return createElement('div', null,
      createElement('p', { className: 'evolution-param-facts' }, ...facts),
      // T5-02/A57: `.evolution-param-source` was TWO rules (the row's chip and this diff block) under
      // one selector in one stylesheet, so the later rule won every shared property: the chip grew a
      // 12/16px padding inside a 20px box, and these diff lines became flex items laid out in a ROW.
      createElement('pre', { className: 'evolution-param-diff' }, ...lines.length === 0 ? ['±'] : lines))
  }

  const summaryLine = (entry: PendingRow): string => entry.verb === undefined || entry.target === undefined
    ? entry.summary
    : t(VERB_KEYS[entry.verb] ?? 'approvalVerbUpdate') + ' ' + entry.target + (entry.operationCount !== undefined && entry.operationCount > 1 ? ' ×' + String(entry.operationCount) : '')
  const row = (entry: PendingRow): ReactNode => {
    const busy = state.busy.includes(entry.id)
    const executing = entry.status === 'executing'
    const confirming = armed === entry.id
    const title = summaryLine(entry)
    const facts = [
      { label: t('approvalFactKind'), value: t(KIND_KEYS[entry.kind]) },
      { label: t('approvalFactAge'), value: age(entry) },
      ...(entry.target === undefined ? [] : [{ label: t('approvalFactTarget'), value: entry.target }]),
    ]
    const raw = title === entry.summary ? undefined : createElement('details', { className: 'evolution-param-details' },
      createElement('summary', null, t('approvalRawSummary')),
      createElement('p', { className: 'evolution-param-hint' }, entry.summary))
    const previewAction = {
      id: 'preview-' + entry.id,
      label: state.open === entry.id ? t('approvalPreviewClose') : t('approvalPreview'),
      onSelect: () => { togglePreview(entry.id) },
    }
    // A stale row's staged bytes no longer match the target: approving would fail
    // identically every time, so the ONE useful action is re-staging the plan
    // against today's bytes (issue #29 2b). Reject stays available to close it.
    const stale = state.stale.includes(entry.id)
    const restageAction = {
      id: 'restage-' + entry.id,
      label: busy ? t('approvalRestaging') : t('approvalRestage'),
      disabled: busy,
      onSelect: () => { restage(entry.id) },
    }
    const primary = executing
      ? {
        id: 'release-' + entry.id,
        label: busy ? t('approvalReleasing') : t('approvalRelease'),
        disabled: busy,
        onSelect: () => { decide(entry.id, 'release') },
      }
      : confirming
        ? {
          id: 'confirm-' + entry.id,
          label: t('approvalConfirmYes'),
          attributes: { 'data-confirm': 'yes' },
          onSelect: () => { setArmed(null); decide(entry.id, 'approve') },
        }
        : stale
          ? restageAction
          : {
            id: 'approve-' + entry.id,
            label: busy ? t('approvalApproving') : t('approvalApprove'),
            disabled: busy,
            onSelect: () => {
              // The gate sits on the destructive side only, and only when the registry says ask.
              if (confirmMode === 'ask') { setArmed(entry.id); return }
              decide(entry.id, 'approve')
            },
          }
    const secondary = executing
      ? []
      : confirming
        ? [{ id: 'cancel-' + entry.id, label: t('approvalConfirmNo'), onSelect: () => { setArmed(null) } }]
        : [
          { id: 'reject-' + entry.id, label: busy ? t('approvalRejecting') : t('approvalReject'), disabled: busy, onSelect: () => { decide(entry.id, 'reject') } },
          previewAction,
        ]
    const summary = executing
      ? t('approvalExecuting')
      : confirming
        ? t('approvalConfirmNamed', { n: title })
        : stale ? t('approvalStale') : undefined
    return createElement('div', { className: 'evolution-approval-item', key: entry.id },
      createElement(DecisionFrame, { className: 'evolution-approval-decision', decision: {
        title,
        ...(summary === undefined ? {} : { summary }),
        facts,
        primary,
        ...(secondary.length === 0 ? {} : { secondary }),
        ...(raw === undefined ? {} : { details: raw }),
      } }),
      state.open === entry.id && state.preview !== null ? preview(state.preview) : null)
  }

  const body = (): ReactNode => {
    if (state.view.kind === 'loading') return createElement('p', { className: 'evolution-param-note', role: 'status' }, t('approvalLoading'))
    if (state.view.kind === 'empty') {
      const primary = props.onHistory === undefined ? undefined : {
        id: 'approval-history', label: t('approvalHistory'), onSelect: props.onHistory,
      }
      return createElement('div', { role: 'status' }, createElement(EmptyState, {
        title: t('approvalEmpty'),
        description: t('approvalEmptyDescription'),
        tone: 'ok',
        variant: 'centered',
        className: 'evo-pending-empty',
        ...(primary === undefined ? {} : { primary }),
        secondary: {
          id: 'approval-refresh',
          label: state.refreshing ? t('diagRefreshing') : t('approvalRefresh'),
          busy: state.refreshing,
          onSelect: () => { void load() },
        },
      }))
    }
    if (state.view.kind === 'failed') {
      // G5/W7 S4: the shared four-state failure block (401/403/404 sentence + command fallback when the
      // data plane is absent), then the card's own retry control.
      return createElement('div', { className: 'evolution-param-actions' },
        FailureBlock({ failure: state.view.failure, t: translate, fallback: props.fallback }),
        createElement('button', { className: 'evolution-param-button', type: 'button', onClick: () => { void load() } }, t('approvalRetry')))
    }
    return createElement('div', null,
      ...state.view.rows.map(row),
      state.notice === null ? null : createElement('p', { className: 'evolution-param-error', role: 'status' }, state.notice))
  }

  // The two windows are counted apart: a running record is not "waiting", and one number over both
  // would tell the reader the wrong thing about each.
  const rows = state.view.kind === 'ready' ? state.view.rows : []
  const waiting = rows.filter(entry => entry.status !== 'executing').length
  const running = rows.length - waiting
  return createElement('section', { className: 'evolution-param-card', 'data-confirm-mode': confirmMode },
    createElement('button', {
      className: 'evolution-param-head',
      type: 'button',
      onClick: () => { setOpen(!open) },
      'aria-expanded': open,
    },
    createElement('span', { className: 'evolution-param-card-title' }, t('approvalTitle')),
    waiting === 0 ? null : createElement('span', { className: 'evolution-param-count' }, t('approvalCount', { n: waiting })),
    running === 0 ? null : createElement('span', { className: 'evolution-param-count' }, t('approvalRunningCount', { n: running })),
    createElement('span', { className: 'evolution-param-chevron' }, open ? '▲' : '▼')),
    // Empty uses the empty-state's own secondary refresh; a populated/collapsed window keeps the
    // header control so it can pick up a write staged elsewhere.
    state.view.kind === 'empty' ? null : createElement('div', { className: 'evolution-param-actions' },
      createElement('button', {
        className: 'evolution-param-button',
        type: 'button',
        disabled: state.refreshing,
        onClick: () => { void load() },
      }, state.refreshing ? t('diagRefreshing') : t('approvalRefresh'))),
    open
      ? createElement('div', { className: 'evolution-param-body' }, body())
      : null)
}
