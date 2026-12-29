/**
 * Turn routing/accumulator state machine (domain; zero platform imports). The rows listener feeds the
 * platform-normalized `{kind,data}` stream; route attribution comes from assistant message.source only.
 * Notice messages are filtered here (never observed, never claimed here: inbox owns claimed/discarded).
 */
import { normalizeRoute, type ModelRoute } from '../../shared/model-whitelist.ts'
import type { TurnSignals } from './auto-delivery.ts'
import { isReviewNotice, isReviewResultNotice, type NoticeMessage } from './model.ts'

export interface TurnState {
  readonly started: boolean
  readonly routes: ModelRoute[]
  last?: ModelRoute | undefined
  routeUnknown: boolean
  readonly turn: number
  reasonKind?: string | undefined
  readonly messages: unknown[]
  readonly signals: { toolCalls: number; userChars: number; assistantChars: number; memorySignal: boolean; skillSignal: boolean }
  noticeObserved: boolean
  userObserved: boolean
  noticeTurn?: boolean
  /** Cache-read tokens of the latest parent assistant message usage (baseline for the aux cache-miss metric). */
  parentCacheReadTokens?: number
}
export interface TurnFeedRaw { readonly kind: string; readonly data?: unknown }
export interface TurnFeedEvent {
  readonly sessionId: string
  readonly kind: 'turn-start' | 'assistant-message' | 'user' | 'tool-call' | 'tool-result' | 'turn-end'
  readonly turn?: number
  readonly raw?: unknown
  readonly evidence?: unknown
  readonly usage?: unknown
  readonly reasonKind?: string
}
export interface TurnPipeline {
  feed(sessionId: string, raw: TurnFeedRaw): TurnState | undefined
  observe(ev: TurnFeedEvent): TurnState | undefined
  peek(sessionId: string): TurnState | undefined
  discard(sessionId: string): void
  sweep(now?: number): void
  dispose(): void
}

const TTL_MS = 30 * 60_000
const CAP = 512

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function messageTextChars(message: unknown): number {
  const record = recordOf(message)
  if (record === null) return typeof message === 'string' ? message.length : 0
  const content = record.content
  if (typeof content === 'string') return content.length
  if (!Array.isArray(content)) return 0
  let chars = 0
  for (const block of content) {
    if (typeof block === 'string') chars += block.length
    else {
      const item = recordOf(block)
      if (item?.type === 'text' && typeof item.text === 'string') chars += item.text.length
    }
  }
  return chars
}
function messageSourceOf(raw: unknown): Record<string, unknown> | null {
  const record = recordOf(raw)
  const candidate = recordOf(record?.message) ?? record
  return recordOf(candidate?.source)
}
/** Platform-injected user-role context (catalog/time/runtime snapshots) is not human input. */
function isPlatformContext(raw: unknown): boolean {
  const source = messageSourceOf(raw)
  if (source === null) return false
  if (typeof source.form === 'string') return true
  return source.kind === 'runtime-context' || source.kind === 'skill-catalog' || source.kind === 'time-context'
}
function fresh(turn: number): TurnState {
  return { started: true, routes: [], routeUnknown: false, turn, messages: [], signals: { toolCalls: 0, userChars: 0, assistantChars: 0, memorySignal: false, skillSignal: false }, noticeObserved: false, userObserved: false }
}
function emptyTurn(turn: number): TurnState { return { ...fresh(turn), started: false } }
function noticeMessage(raw: unknown, data?: unknown): NoticeMessage | null {
  const subject = recordOf(data) ?? recordOf(raw)
  if (subject === null) return null
  const message = recordOf(subject.message)
  const candidate = recordOf(message) ?? subject
  const source = recordOf(candidate.source)
  const id = candidate.id
  if (typeof id !== 'string' || id === '') return null
  return { id, source: source as { kind?: string; form?: string; summary?: string } | undefined }
}
function routeFromAssistant(message: unknown): { route?: ModelRoute; unknown: boolean } {
  const record = recordOf(message)
  const source = recordOf(record?.source)
  if (source?.kind !== 'model') return { unknown: true }
  const route = normalizeRoute(source)
  return route === undefined ? { unknown: true } : { route, unknown: false }
}

export function createTurnPipeline(deps: { readonly now?: () => number } = {}): TurnPipeline {
  const now = deps.now ?? (() => Date.now())
  const states = new Map<string, { state: TurnState; touchedAt: number }>()
  const put = (sessionId: string, state: TurnState): void => {
    states.delete(sessionId)
    if (states.size >= CAP) { const oldest = states.keys().next().value; if (oldest !== undefined) states.delete(oldest) }
    states.set(sessionId, { state, touchedAt: now() })
  }
  const read = (sessionId: string): TurnState | undefined => {
    const entry = states.get(sessionId)
    if (entry === undefined) return undefined
    entry.touchedAt = now()
    return entry.state
  }
  const observe = (ev: TurnFeedEvent): TurnState | undefined => {
    const sid = ev.sessionId
    if (ev.kind === 'turn-start') {
      const state = fresh(typeof ev.turn === 'number' ? ev.turn : 0)
      put(sid, state)
      return state
    }
    if (ev.kind === 'user' || ev.kind === 'assistant-message') {
      const state = read(sid) ?? fresh(0)
      if (ev.kind === 'user') {
        const notice = noticeMessage(ev.raw)
        if (notice !== null && isReviewResultNotice(notice)) { state.noticeObserved = true; put(sid, state); return undefined }
        if (notice !== null && isReviewNotice(notice)) return undefined
        if (!isPlatformContext(ev.raw)) state.userObserved = true
        state.signals.userChars += messageTextChars(ev.raw)
        state.messages.push(ev.raw)
      } else {
        state.signals.assistantChars += messageTextChars(ev.raw)
        state.messages.push(ev.raw)
        const usage = recordOf(ev.usage)
        if (typeof usage?.cacheReadTokens === 'number' && Number.isFinite(usage.cacheReadTokens) && usage.cacheReadTokens >= 0) {
          state.parentCacheReadTokens = usage.cacheReadTokens
        }
        const routed = routeFromAssistant(ev.raw)
        if (routed.route !== undefined) { state.routes.push(routed.route); state.last = routed.route }
        else state.routeUnknown = true
      }
      put(sid, state)
      return undefined
    }
    if (ev.kind === 'tool-call' || ev.kind === 'tool-result') {
      const state = read(sid) ?? fresh(0)
      if (ev.kind === 'tool-call') {
        const evidence = recordOf(ev.evidence)
        state.signals.toolCalls += 1
        state.messages.push(ev.evidence)
        const name = evidence?.name
        if (name === 'memory') state.signals.memorySignal = true
        if (name === 'skill_manage' || name === 'skill') state.signals.skillSignal = true
      } else {
        state.messages.push(ev.evidence)
      }
      put(sid, state)
      return undefined
    }
    if (ev.kind === 'turn-end') {
      const state = read(sid) ?? emptyTurn(typeof ev.turn === 'number' ? ev.turn : 0)
      states.delete(sid)
      const turn = typeof ev.turn === 'number' ? ev.turn : state.turn
      return { ...state, turn, reasonKind: ev.reasonKind ?? 'completed', noticeTurn: state.noticeObserved && !state.userObserved }
    }
    return undefined
  }
  const feed = (sessionId: string, raw: TurnFeedRaw): TurnState | undefined => {
    const data = raw.data
    const d = recordOf(data)
    switch (raw.kind) {
      case 'turn-start':
        return observe({ sessionId, kind: 'turn-start', turn: typeof d?.turn === 'number' ? d.turn : 0 })
      case 'user-message':
        return observe({ sessionId, kind: 'user', raw: data })
      case 'assistant-message':
        return observe({ sessionId, kind: 'assistant-message', raw: d?.message, ...(recordOf(d?.usage) === null ? {} : { usage: d?.usage }) })
      case 'tool-call': {
        const evidence = { role: 'tool-call', name: d?.name, id: d?.id ?? d?.callId, arguments: d?.arguments ?? d?.input ?? d?.args }
        return observe({ sessionId, kind: 'tool-call', evidence })
      }
      case 'tool-result':
        return observe({ sessionId, kind: 'tool-result', evidence: { role: 'tool-result', data } })
      case 'turn-end': {
        const reason = recordOf(d?.reason)
        const state = states.get(sessionId)?.state
        const turn = typeof d?.turn === 'number' ? d.turn : state?.turn
        return observe({ sessionId, kind: 'turn-end', ...(turn === undefined ? {} : { turn }), reasonKind: typeof reason?.kind === 'string' ? reason.kind : 'completed' })
      }
      default: return undefined
    }
  }
  const sweep = (at?: number): void => {
    const cut = (at ?? now()) - TTL_MS
    for (const [sid, entry] of states) if (entry.touchedAt < cut) states.delete(sid)
  }
  return { feed, observe, peek: read, discard: (sid) => { states.delete(sid) }, sweep, dispose: () => { states.clear() } }
}

/** Rewrite raw events into the evidence array shape consumed by the existing TurnEndInput messages. */
export function turnSignals(state: TurnState): TurnSignals {
  return { toolCalls: state.signals.toolCalls, userChars: state.signals.userChars, assistantChars: state.signals.assistantChars, memorySignal: state.signals.memorySignal, skillSignal: state.signals.skillSignal }
}
