/** Per-session trailing aux review queue: boundaries are never dropped and at most one run executes at a time. */
import { deliverAuxReview } from './aux-delivery.ts'
import type { DeliveryPlan } from './model.ts'
import type { ReviewService } from './service.ts'
import type { ReviewPorts } from './executor.ts'

interface PendingAux {
  plan: DeliveryPlan
  turn: number
  messages: unknown[]
}

export function createAuxQueue(deps: {
  readonly review: ReviewService
  readonly get: (service: string) => unknown
  readonly diagnostics: (code: string, detail: string) => void
  readonly signal: AbortSignal
  readonly createPorts?: (llm: unknown, agent: unknown, tools?: unknown) => ReviewPorts | undefined
  readonly deliver?: typeof deliverAuxReview
}): { push(sessionId: string, plan: DeliveryPlan, turn: number, messages: unknown[]): Promise<void> } {
  const pending = new Map<string, PendingAux>()
  const flushing = new Set<string>()
  const deliver = deps.deliver ?? deliverAuxReview
  const MAX_ACTIVE = 8
  let active = 0
  const waiters: Array<() => void> = []
  const acquire = async (): Promise<void> => {
    if (active < MAX_ACTIVE) { active += 1; return }
    await new Promise<void>(resolve => { waiters.push(resolve) })
  }
  const release = (): void => {
    const next = waiters.shift()
    if (next === undefined) active -= 1
    else next()
  }
  const flush = async (sessionId: string): Promise<void> => {
    if (flushing.has(sessionId)) return
    flushing.add(sessionId)
    try {
      for (;;) {
        const item = pending.get(sessionId)
        if (item === undefined) break
        if (deps.signal.aborted) { pending.clear(); break }
        pending.delete(sessionId)
        if (deps.review.isReviewRunActive(sessionId)) { pending.set(sessionId, item); break }
        await acquire()
        try {
          if (deps.signal.aborted) { pending.clear(); break }
          try {
            await deliver({ review: deps.review, plan: item.plan, sessionId, turn: item.turn, messages: item.messages, get: deps.get, diagnostics: deps.diagnostics, signal: deps.signal, ...(deps.createPorts === undefined ? {} : { createPorts: deps.createPorts }) })
            if (deps.signal.aborted) { pending.clear(); break }
          } catch { /* advisory: a failed trailing review does not break the boundary loop */ }
        } finally { release() }
      }
    } finally { flushing.delete(sessionId) }
  }
  return {
    async push(sessionId, plan, turn, messages) {
      pending.set(sessionId, { plan, turn, messages: [...messages] })
      await flush(sessionId)
    },
  }
}
