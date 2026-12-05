/**
 * The pending card's state machine, kept OUT of the component so the three states the review asked for
 * can be asserted without a browser (and so a second rendering of the same data cannot invent a fourth).
 *
 * The one rule worth naming: LOADING and EMPTY are different states with different copy. The skill
 * history panel shipped them merged once and a reader could not tell "nothing is staged" from "the
 * answer has not arrived" (E7).
 * @module @deepseek-ai/dsh-evolution-ui/panels/settings/client/pending-state
 */
import type { PendingRow, PreviewAnswer } from './api.ts'
import type { RouteFailure } from '@deepseek-ai/dsh-evolution-client-kit/generated/route-client'

/** What one row's preview is showing while it is open. */
export type PreviewView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly answer: Extract<PreviewAnswer, { available: true }> }
  | { readonly kind: 'unavailable'; readonly reason: string; readonly code?: string | undefined }
  | { readonly kind: 'failed'; readonly failure: RouteFailure }

/** What the card is showing right now. */
export type PendingView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly rows: readonly PendingRow[] }
  | { readonly kind: 'empty' }
  | { readonly kind: 'failed'; readonly failure: RouteFailure }

/** The whole card state: the view, the ids with an action in flight, and the last refusal line. */
export interface PendingState {
  readonly view: PendingView
  readonly busy: readonly string[]
  readonly notice: string | null
  /** A background re-read is in flight; the previous rows stay on screen. */
  readonly refreshing: boolean
  /** The row whose preview is open, or null. One at a time: a preview is a thing being read. */
  readonly open: string | null
  readonly preview: PreviewView | null
  /**
   * Rows the host reported as STALE_VERSION: their staged bytes no longer match
   * the target, so the card offers "re-stage" (rebuild the plan in place) — the
   * recovery path issue #29 2b asks for, instead of only reject-and-lose.
   */
  readonly stale: readonly string[]
}

/** The state a card mounts in: still loading, nothing in flight, nothing said yet. */
export const INITIAL_PENDING_STATE: PendingState = { view: { kind: 'loading' }, busy: [], notice: null, refreshing: false, open: null, preview: null, stale: [] }

/** Open one row's preview: the row is now the open one and its answer is on the way. */
export function expanded(state: PendingState, id: string): PendingState {
  return { ...state, open: id, preview: { kind: 'loading' } }
}

/** Close whatever preview is open. */
export function collapsed(state: PendingState): PendingState {
  return { ...state, open: null, preview: null }
}

/**
 * A preview answer arrived. An answer for a row the reader has already left is DROPPED: it would
 * otherwise paint one row's diff under another row's heading.
 */
export function previewArrived(state: PendingState, id: string, view: PreviewView): PendingState {
  return state.open === id ? { ...state, preview: view } : state
}

/** The first load, or a refresh after a decision: back to loading, keeping no stale rows. */
export function loading(state: PendingState): PendingState {
  // A refresh keeps the rows already read: only the FIRST read may own the loading view.
  if (state.view.kind === 'ready' || state.view.kind === 'empty') return { ...state, refreshing: true }
  return { ...state, view: { kind: 'loading' }, refreshing: true }
}

/**
 * A list arrived. An empty list is its OWN state — the reader is told the window is clear rather than
 * being shown the same line a slow answer shows.
 */
export function loaded(state: PendingState, rows: readonly PendingRow[]): PendingState {
  // The host reads the pending and executing windows separately; a record can
  // cross the claim between the two reads and appear in both. One id renders
  // one card; the executing copy is the newer truth (P1-07).
  const byId = new Map<string, PendingRow>()
  for (const row of rows) {
    const previous = byId.get(row.id)
    if (previous === undefined || row.status === 'executing') byId.set(row.id, row)
  }
  const unique = [...byId.values()]
  // Stale markers describe rows; a row that left the window takes its marker with it.
  const live = new Set(unique.map(row => row.id))
  return {
    ...state,
    refreshing: false,
    stale: state.stale.filter(id => live.has(id)),
    view: unique.length === 0 ? { kind: 'empty' } : { kind: 'ready', rows: unique },
  }
}

/** The list could not be read: the classified failure stays on screen next to a retry control. */
export function failed(state: PendingState, failure: RouteFailure): PendingState {
  return { ...state, refreshing: false, view: { kind: 'failed', failure } }
}

/** Mark one record as having an action in flight (its buttons are disabled until it ends). */
export function beginAction(state: PendingState, id: string): PendingState {
  return state.busy.includes(id) ? state : { ...state, busy: [...state.busy, id] }
}

/** The action ended, whatever it answered. */
export function endAction(state: PendingState, id: string): PendingState {
  return { ...state, busy: state.busy.filter(candidate => candidate !== id) }
}

/** One refusal or failure line under the list; `null` clears it (a later success does). */
export function noticed(state: PendingState, message: string | null): PendingState {
  return { ...state, notice: message }
}

/** Mark one row stale: the host said its staged bytes no longer match the target. */
export function markedStale(state: PendingState, id: string): PendingState {
  return state.stale.includes(id) ? state : { ...state, stale: [...state.stale, id] }
}

/** The row was re-staged: its plan is fresh, so the stale marker no longer applies. */
export function clearedStale(state: PendingState, id: string): PendingState {
  return state.stale.includes(id) ? { ...state, stale: state.stale.filter(candidate => candidate !== id) } : state
}
