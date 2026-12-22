/**
 * Live execution-round tracker for `skill_manage` provenance.
 *
 * Subscribes to the platform `session/event` feed independently of the review
 * audit gate (PTC/unscoped sessions still resolve their native turn). It keeps:
 *  - session-scoped `rootCallId -> {turn, step}` entries from `tool/call` (the
 *    root `run_code` call covers nested PTC calls through `rootCallId`);
 *  - per-turn facts observed from `user/message` before a write: a real user
 *    message, an injected review prompt, or an aux review result notice.
 * Entries are live-only and cleared at `turn/end`/`tool/result`; no timestamps,
 * caller ids, or cross-session fallback are used.
 */
import type { EditRoundContext } from '../../shared/contract.ts'

export interface RoundFeedEvent { readonly kind: string; readonly data: Record<string, unknown> }

interface TurnFacts {
  prompt: boolean
  notice: boolean
  userMessage: boolean
}

interface SessionRoundState {
  origin: 'subagent' | undefined
  turn: number | undefined
  facts: Map<number, TurnFacts>
  calls: Map<string, { turn: number; step?: number }>
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function emptyFacts(): TurnFacts {
  return { prompt: false, notice: false, userMessage: false }
}

const REVIEW_KINDS = new Set(['evolution-review', 'plugin:dsh-evolution-review'])
const RESULT_NOTICE_SUMMARY = 'self-improvement review'
/** Bound sessions that never emit `turn/end` (abandoned/host-lost); normal sessions are removed at turn end. */
const MAX_TRACKED_SESSIONS = 4096

export class EditRoundTracker {
  readonly #sessions = new Map<string, SessionRoundState>()

  /** Feed one event already normalized by the platform session-feed normalizer. */
  handleFeed(session: unknown, feed: RoundFeedEvent): void {
    try {
      const sessionId = recordOf(session)?.id
      if (typeof sessionId !== 'string' || sessionId === '') return
      const state = this.#state(sessionId, session)
      const { kind, data } = feed
      if (kind === 'turn-start') {
        const turn = typeof data.turn === 'number' ? data.turn : undefined
        state.calls.clear()
        state.facts.clear()
        state.turn = turn
        if (turn !== undefined) state.facts.set(turn, emptyFacts())
        return
      }
      if (kind === 'user-message') {
        const turn = state.turn
        if (turn === undefined) return
        const facts = state.facts.get(turn) ?? emptyFacts()
        state.facts.set(turn, facts)
        const source = recordOf(data.source)
        const kindRaw = typeof source?.kind === 'string' ? source.kind : ''
        const form = typeof source?.form === 'string' ? source.form : ''
        const summary = typeof source?.summary === 'string' ? source.summary : ''
        if (REVIEW_KINDS.has(kindRaw) && form === 'notice') {
          if (summary.startsWith(RESULT_NOTICE_SUMMARY)) facts.notice = true
          else facts.prompt = true
        } else if (kindRaw === 'user') {
          facts.userMessage = true
        }
        return
      }
      if (kind === 'tool-call') {
        const callId = typeof data.callId === 'string' ? data.callId : ''
        if (callId === '') return
        const turn = typeof data.turn === 'number' ? data.turn : state.turn
        if (turn === undefined) return
        const step = typeof data.step === 'number' ? data.step : undefined
        state.calls.set(callId, { turn, ...(step === undefined ? {} : { step }) })
        if (!state.facts.has(turn)) state.facts.set(turn, emptyFacts())
        return
      }
      if (kind === 'tool-result') {
        const message = recordOf(data.message)
        // Platform ToolResultMessage carries `toolCallId`; older synthetic frames used `callId`.
        const callId = typeof message?.toolCallId === 'string' ? message.toolCallId
          : typeof message?.callId === 'string' ? message.callId
            : typeof data.callId === 'string' ? data.callId : ''
        if (callId !== '') state.calls.delete(callId)
        return
      }
      if (kind === 'turn-end') {
        const turn = typeof data.turn === 'number' ? data.turn : state.turn
        if (turn === undefined) return
        for (const [callId, call] of state.calls) if (call.turn === turn) state.calls.delete(callId)
        state.facts.delete(turn)
        if (state.turn === turn) state.turn = undefined
        if (state.turn === undefined && state.calls.size === 0 && state.facts.size === 0) this.#sessions.delete(sessionId)
      }
    } catch {
      // Advisory tracker: never let a malformed event break the tool/event feed.
    }
  }

  /**
   * Resolve the execution-round context for one tool call. `rootCallId` is the
   * model-direct root call (for PTC, nested calls inherit it); `callId` is the
   * native call id fallback. Missing session/call entries return undefined.
   */
  resolve(sessionId: string | undefined, rootCallId: string | undefined, callId: string | undefined): EditRoundContext | undefined {
    if (sessionId === undefined || sessionId === '') return undefined
    const state = this.#sessions.get(sessionId)
    if (state === undefined) return undefined
    const root = typeof rootCallId === 'string' && rootCallId !== '' ? rootCallId : undefined
    const own = typeof callId === 'string' && callId !== '' ? callId : undefined
    const call = (root === undefined ? undefined : state.calls.get(root)) ?? (own === undefined ? undefined : state.calls.get(own))
    if (call === undefined) return undefined
    const facts = state.facts.get(call.turn) ?? emptyFacts()
    return {
      kind: 'turn',
      source: state.origin === 'subagent' ? 'subagent' : 'agent-turn',
      sessionId,
      turn: call.turn,
      ...(facts.prompt ? { prompt: true } : {}),
      ...(facts.notice ? { notice: true } : {}),
      ...(facts.userMessage && (facts.prompt || facts.notice) ? { userMessage: true } : {}),
    }
  }

  /** Test/diagnostics helper: drop all tracked state. */
  clear(): void { this.#sessions.clear() }

  #state(sessionId: string, session: unknown): SessionRoundState {
    let state = this.#sessions.get(sessionId)
    if (state === undefined) {
      const header = recordOf(recordOf(session)?.header)
      const sessionRecord = recordOf(session)
      const origin = header?.origin === 'subagent' || sessionRecord?.origin === 'subagent' ? 'subagent' : undefined
      state = { origin, turn: undefined, facts: new Map(), calls: new Map() }
      this.#sessions.set(sessionId, state)
      if (this.#sessions.size > MAX_TRACKED_SESSIONS) {
        const oldest = this.#sessions.keys().next().value
        if (oldest !== undefined) this.#sessions.delete(oldest)
      }
    } else {
      // `turn/start` can arrive before any other event; keep origin fresh in case header is attached late.
      const header = recordOf(recordOf(session)?.header)
      const sessionRecord = recordOf(session)
      if (header?.origin === 'subagent' || sessionRecord?.origin === 'subagent') state.origin = 'subagent'
    }
    return state
  }
}
