/** Row-to-service glue for an aux review delivery: live ports, trigger/kind passthrough, one-shot rollback, advisory result notice. */
import { REVIEW_RESULT_SUMMARY, reviewNoticeAllowed, type DeliveryPlan } from './model.ts'
import type { ReviewService } from './service.ts'
import type { ReviewPorts } from './executor.ts'

interface ReviewAgentLike {
  model?: { current?: () => { provider?: string; model?: string } | undefined }
  inject?: (message: unknown) => void
  followup?: (message: unknown) => void
}
interface ReviewAgentsLike { get?: (sessionId: string) => ReviewAgentLike | undefined }

export async function deliverAuxReview(input: {
  readonly review: ReviewService
  readonly plan: DeliveryPlan
  readonly sessionId: string
  readonly turn: number
  readonly messages: unknown[]
  readonly get: (service: string) => unknown
  readonly diagnostics: (code: string, detail: string) => void
  readonly createPorts?: (llm: unknown, agent: unknown, tools?: unknown) => ReviewPorts | undefined
  readonly signal?: AbortSignal
}): Promise<void> {
  const { review, plan, sessionId, turn } = input
  const aborted = (): boolean => input.signal?.aborted === true
  if (aborted()) return
  const agents = input.get('agents') as ReviewAgentsLike | undefined
  const agent = agents?.get?.(sessionId)
  const ports = input.createPorts?.(input.get('llm'), agent, input.get('tools'))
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
    boundary: { sessionId, boundarySeq: 0, turn, messages: input.messages, toolAllow: (ports.toolsCatalog ?? []).map((tool) => tool.name).filter((name) => allow.has(name)) },
    ports,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  }).catch((error: unknown) => {
    review.ackDelivery(sessionId, plan, false)
    input.diagnostics('aux-review-failed', `THROWN: ${error instanceof Error ? error.message : String(error)}`)
    return null
  })
  if (run === null) return
  if (aborted()) return
  if (!run.ok) {
    const failed = run as { code?: string; detail?: string }
    input.diagnostics('aux-review-failed', `${failed.code ?? 'ERROR'}: ${failed.detail ?? ''}`)
  }
  const settings = review.settings()
  if ('execution' in run && reviewNoticeAllowed(settings.reviewNotice, run.status)) {
    const message = { id: crypto.randomUUID(), role: 'user', content: [{ type: 'text', text: `self-improvement review finished (${run.kind}): ${run.status}.` }], source: { kind: 'evolution-review', form: 'notice', summary: REVIEW_RESULT_SUMMARY } }
    try {
      if (settings.reviewWakeInject && typeof agent?.followup === 'function') agent.followup(message)
      else agent?.inject?.(message)
    } catch { /* advisory */ }
  }
}
