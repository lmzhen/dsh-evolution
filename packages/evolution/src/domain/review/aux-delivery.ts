/** Row-to-service glue for an aux review delivery: live ports, trigger/kind passthrough, one-shot rollback, advisory result notice. */
import { REVIEW_RESULT_SUMMARY, reviewNoticeAllowed, reviewNoticeText, type DeliveryPlan } from './model.ts'
import type { ReviewService } from './service.ts'
import type { ReviewPorts } from './executor.ts'
import type { ModelRoute } from '../../shared/model-whitelist.ts'
import { routeKey } from '../../shared/model-whitelist.ts'
import { whitelistFailureReason, type WhitelistSnapshot } from '../model-whitelist/snapshot.ts'

interface ReviewAgentLike {
  model?: { current?: () => { provider?: string; model?: string } | undefined }
  inject?: (message: unknown) => void
  followup?: (message: unknown) => void
}
interface ReviewAgentsLike { get?: (sessionId: string) => ReviewAgentLike | undefined }

interface PrefixView { readonly seq?: number; readonly messages: readonly unknown[]; readonly route?: ModelRoute }
function prefixView(prefix: unknown): PrefixView | undefined {
  if (typeof prefix !== 'object' || prefix === null) return undefined
  const record = prefix as { seq?: unknown; header?: { config?: unknown }; messages?: unknown }
  const config = record.header?.config
  if (typeof config !== 'object' || config === null || !Array.isArray(record.messages)) return undefined
  const cfg = config as { provider?: unknown; model?: unknown }
  const route: ModelRoute | undefined = typeof cfg.provider === 'string' && cfg.provider !== '' && typeof cfg.model === 'string' && cfg.model !== ''
    ? { provider: cfg.provider, model: cfg.model }
    : undefined
  return { ...(typeof record.seq === 'number' ? { seq: record.seq } : {}), messages: record.messages, ...(route === undefined ? {} : { route }) }
}

export async function deliverAuxReview(input: {
  readonly review: ReviewService
  readonly plan: DeliveryPlan
  readonly sessionId: string
  readonly turn: number
  readonly messages: unknown[]
  readonly get: (service: string) => unknown
  readonly diagnostics: (code: string, detail: string) => void
  readonly createPorts?: (llm: unknown, agent: unknown, tools?: unknown, selection?: { readonly provider: string; readonly model: string }) => ReviewPorts | undefined
  readonly signal?: AbortSignal
  readonly model?: ModelRoute | undefined
  readonly prefix?: unknown
  readonly parentCacheReadTokens?: number
  readonly readWhitelist?: () => WhitelistSnapshot
}): Promise<void> {
  const { review, plan, sessionId, turn } = input
  const aborted = (): boolean => input.signal?.aborted === true
  if (aborted()) return
  const agents = input.get('agents') as ReviewAgentsLike | undefined
  const agent = agents?.get?.(sessionId)
  const snapshot = input.readWhitelist?.()
  let reviewMode: 'aux' | 'inject' = 'aux'
  if (snapshot !== undefined) {
    const skipAux = (reason: string): void => {
      input.diagnostics('review.model-whitelist-skip', JSON.stringify({ reason, roundModels: '', whitelist: String(snapshot.count), disallowed: '' }))
      review.ackDelivery(sessionId, plan, false)
    }
    if (snapshot.readError) { skipAux('read-error'); return }
    if (snapshot.state !== 'off') {
      try {
        const settings = review.settings()
        reviewMode = settings.reviewMode
        if (!settings.reviewEnabled) { skipAux('review-disabled'); return }
      } catch { skipAux(whitelistFailureReason(snapshot, true)); return }
      if (reviewMode === 'inject') { skipAux('requires-aux'); return }
      if (snapshot.state === 'on-empty') { skipAux('empty-list'); return }
      if (snapshot.state === 'on-invalid') { skipAux('config-invalid'); return }
      if (input.model === undefined) { skipAux('no-pinned'); return }
      if (!snapshot.models.some((route) => routeKey(route) === routeKey(input.model!))) {
        input.diagnostics('review.model-whitelist-skip', JSON.stringify({ reason: 'not-allowed', roundModels: String(plan.trigger ?? ''), whitelist: String(snapshot.count), disallowed: `${input.model.provider}/${input.model.model}` }))
        review.ackDelivery(sessionId, plan, false); return
      }
      const prefixRoute = prefixView(input.prefix)?.route
      if (prefixRoute === undefined) {
        input.diagnostics('review.model-whitelist-skip', JSON.stringify({ reason: 'route-unavailable', roundModels: String(plan.trigger ?? ''), whitelist: String(snapshot.count), disallowed: '' }))
        review.ackDelivery(sessionId, plan, false); return
      }
      if (routeKey(prefixRoute) !== routeKey(input.model!)) {
        input.diagnostics('review.model-whitelist-skip', JSON.stringify({ reason: 'route-mismatch', roundModels: String(plan.trigger ?? ''), whitelist: String(snapshot.count), disallowed: `${prefixRoute.provider}/${prefixRoute.model}` }))
        review.ackDelivery(sessionId, plan, false); return
      }
    }
  }
  const prefix = prefixView(input.prefix)
  if (prefix === undefined) {
    input.diagnostics('aux-review-unavailable', 'FROZEN_PREFIX: no frozen parent request prefix was captured at the completed-turn boundary')
    review.ackDelivery(sessionId, plan, false)
    return
  }
  const ports = input.createPorts?.(input.get('llm'), agent, input.get('tools'), input.model)
  if (ports === undefined) {
    input.diagnostics('aux-review-unavailable', 'NEEDS_LIVE_SESSION: platform parent boundary/model/tool ports are not mounted')
    review.ackDelivery(sessionId, plan, false)
    return
  }
  const allow = new Set(['memory', 'skill_manage', 'skill_search'])
  const run = await review.run({
    sessionId,
    trigger: plan.trigger,
    kind: plan.kind,
    boundary: {
      sessionId, boundarySeq: prefix.seq ?? 0, turn, messages: prefix.messages, prefix: input.prefix,
      toolAllow: (ports.toolsCatalog ?? []).map((tool) => tool.name).filter((name) => allow.has(name)),
      ...(input.parentCacheReadTokens === undefined ? {} : { parentCacheReadTokens: input.parentCacheReadTokens }),
    },
    ports,
    modelRoute: input.model,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  }).catch((error: unknown) => {
    review.ackDelivery(sessionId, plan, false)
    input.diagnostics('aux-review-failed', `THROWN: ${error instanceof Error ? error.message : String(error)}`)
    return null
  })
  if (run === null) return
  if (aborted()) return
  if (!run.ok) {
    const failed = run as { code?: string; detail?: string; status?: string; execution?: { error?: string; partialReason?: string } }
    const reason = failed.detail ?? failed.execution?.error ?? failed.execution?.partialReason ?? ''
    input.diagnostics('aux-review-failed', `${failed.code ?? failed.status ?? 'ERROR'}: ${reason}`)
  }
  const settings = review.settings()
  if ('execution' in run && reviewNoticeAllowed(settings.reviewNotice, run.status)) {
    const detail = typeof run.execution.error === 'string' && run.execution.error !== '' ? run.execution.error : run.execution.partialReason
    const message = { id: crypto.randomUUID(), role: 'user', content: [{ type: 'text', text: reviewNoticeText(run.kind, run.status, detail) }], source: { kind: 'evolution-review', form: 'notice', summary: REVIEW_RESULT_SUMMARY } }
    try {
      if (settings.reviewWakeInject && typeof agent?.followup === 'function') agent.followup(message)
      else agent?.inject?.(message)
    } catch { /* advisory */ }
  }
}
