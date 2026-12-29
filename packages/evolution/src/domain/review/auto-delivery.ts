/** Completed-turn delivery decision for whitelist mode + inject-notice delivery with exactly-once ack. */
import type { ModelRoute } from '../../shared/model-whitelist.ts'
import { evaluateDelivery, isForeground } from '../model-whitelist/policy.ts'
import { whitelistFailureReason, type WhitelistSnapshot } from '../model-whitelist/snapshot.ts'
import type { DeliveryPlan, TurnSignals } from './model.ts'
import type { ReviewService, TurnEndInput } from './service.ts'
export type { TurnSignals }

export interface DeliveryDeps {
  readonly review: ReviewService
  readonly auxQueue: { push(sessionId: string, plan: DeliveryPlan, turn: number, messages: unknown[], model?: ModelRoute, prefix?: unknown, parentCacheReadTokens?: number): Promise<void> }
  readonly diagnostics: (code: string, detail: string) => void
  readonly readWhitelist: () => WhitelistSnapshot
  readonly isForeground: (session: unknown) => boolean
  readonly injectNotice: (sessionId: string, plan: DeliveryPlan, onInserted: (message: { id: string; source: Record<string, unknown> }) => void) => Promise<boolean>
  readonly audited: (sessionId: string) => boolean
  readonly discard: (sessionId: string) => void
}

function clip(value: string): string { return value.length <= 80 ? value : value.slice(0, 77) + '...' }
function skipDetail(reason: string, snapshot: WhitelistSnapshot, routes: readonly ModelRoute[], disallowed: readonly ModelRoute[]): string {
  const round = routes.map((r) => `${r.provider}/${r.model}`).join(',')
  const dis = disallowed.map((r) => `${r.provider}/${r.model}`).join(',')
  return JSON.stringify({ reason: clip(reason), roundModels: clip(round), whitelist: clip(String(snapshot.count)), disallowed: clip(dis) })
}

export interface CompletedTurnInput {
  readonly sessionId: string
  readonly session: unknown
  readonly reasonKind: string
  readonly turn: number
  readonly messages: readonly unknown[]
  readonly signals: TurnSignals
  readonly routes: readonly ModelRoute[]
  readonly last?: ModelRoute | undefined
  readonly routeUnknown: boolean
  readonly started: boolean
  /** Frozen parent request prefix captured synchronously at this boundary (adapter-owned, opaque here). */
  readonly prefix?: unknown
  /** True when this turn was opened only by a review result notice (never triggers another review). */
  readonly noticeTurn?: boolean
  /** Cache-read tokens of the parent's final assistant message; baseline for the aux first-round cache metric. */
  readonly parentCacheReadTokens?: number
}

export async function deliverCompletedTurn(deps: DeliveryDeps, input: CompletedTurnInput): Promise<void> {
  const { sessionId, session, reasonKind, turn, messages, signals } = input
  if (!deps.audited(sessionId)) { deps.discard(sessionId); return }
  if (input.noticeTurn === true) return
  if (reasonKind !== 'completed') { await deps.review.turnEnd({ sessionId, turn, reasonKind, signals }); return }
  const snapshot = deps.readWhitelist()
  const legacyDeliver = async (): Promise<void> => {
    const result = await deps.review.turnEnd({ sessionId, turn, reasonKind, signals })
    if (result.plan === null) return
    if (result.plan.mode === 'aux') await deps.auxQueue.push(sessionId, result.plan, turn, [...messages], undefined, input.prefix, input.parentCacheReadTokens)
    else await deps.injectNotice(sessionId, result.plan, () => {})
  }
  if (snapshot.state === 'off' && !snapshot.readError) {
    await legacyDeliver()
    return
  }
  const foreground = deps.isForeground(session)
  if (!foreground) return
  if (snapshot.readError) {
    deps.diagnostics('review.model-whitelist-skip', skipDetail('read-error', snapshot, input.routes, []))
    return
  }
  let reviewEnabled = true
  let reviewMode: 'aux' | 'inject' = 'aux'
  try {
    const settings = deps.review.settings()
    reviewEnabled = settings.reviewEnabled; reviewMode = settings.reviewMode
  } catch {
    deps.diagnostics('review.model-whitelist-skip', skipDetail(whitelistFailureReason(snapshot, true), snapshot, input.routes, []))
    return
  }
  const decision = evaluateDelivery(snapshot, {
    started: input.started, routes: input.routes, last: input.last, routeUnknown: input.routeUnknown,
    foreground, audited: true, reviewEnabled, reviewMode,
  })
  if (decision.kind === 'off-by-switch' || decision.kind === 'legacy') {
    await legacyDeliver()
    return
  }
  if (decision.kind === 'skip') {
    if (decision.reason !== 'not-foreground') deps.diagnostics('review.model-whitelist-skip', skipDetail(decision.reason, snapshot, input.routes, decision.disallowed ?? []))
    return
  }
  const result = await deps.review.turnEnd({ sessionId, turn, reasonKind, signals })
  const plan = result.plan
  if (plan === null) return
  if (plan.mode === 'aux') { await deps.auxQueue.push(sessionId, plan, turn, [...messages], decision.pinned, input.prefix, input.parentCacheReadTokens); return }
  const latest = deps.readWhitelist()
  if (latest.state !== 'off' && !latest.readError) {
    deps.review.ackDelivery(sessionId, plan, false)
    deps.diagnostics('review.model-whitelist-skip', skipDetail('requires-aux', latest, input.routes, []))
    return
  }
  await deps.injectNotice(sessionId, plan, () => {})
}

export interface InjectNoticeDeps {
  readonly review: ReviewService
  readonly inject: (message: { id: string; role: 'user'; content: Array<{ type: 'text'; text: string }>; source: Record<string, unknown> }) => boolean | Promise<boolean>
  readonly diagnostics: (code: string, detail: string) => void
}
/**
 * Deliver an inject-mode review notice. Id/source are generated once; the returned `inserted` is the single
 * truth for ackDelivery (never inferred from an arbitrary truthy value). `inserted===false` still acks false.
 */
export async function deliverInjectNotice(deps: InjectNoticeDeps, sessionId: string, plan: DeliveryPlan): Promise<boolean> {
  let inserted = false
  let id = ''; let source: Record<string, unknown> = {}
  try {
    id = crypto.randomUUID()
    source = { kind: 'evolution-review', form: 'notice', summary: plan.summary }
    const message = { id, role: 'user' as const, content: [{ type: 'text' as const, text: plan.prompt }], source }
    inserted = (await deps.inject(message)) === true
    if (inserted) {
      try { await deps.review.noticeEvent(sessionId, { kind: 'inserted', message: { id, source } }) } catch { /* fire-and-forget; never rolls back a successful insert */ }
    }
  } catch {
    inserted = false
  }
  deps.review.ackDelivery(sessionId, plan, inserted)
  if (inserted) deps.diagnostics('review.notice-injected', JSON.stringify({ id: clip(id) }))
  return inserted
}

export function foregroundOf(session: { header?: { origin?: unknown } } | undefined, isJobChild: boolean): boolean {
  return isForeground(session, isJobChild)
}

export type { TurnEndInput }
