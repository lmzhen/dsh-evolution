/**
 * SYS-G11-DELIVERY (review P1-3): ONE delivery plan for the turn-end matrix.
 *
 * The four real review deliveries (aux cadence, aux completion, inject cadence,
 * inject completion) each used to pick their prompt, summary, emitted channel,
 * latch rollback and counting-window action inline, in four separate blocks of
 * `runOnTurnEnd`. `planDelivery` is now the only place that decision is made:
 * (mode, trigger, debt, boundary) → `DeliveryPlan`, which the plugin's one
 * executor applies. The plan is pure, so the table can be asserted without a
 * host.
 *
 * Product decision (SYS-G11-DELIVERY, 2026-12-08): `inject` STAYS. It is not
 * deleted because (a) the README documents it as the fallback for a route that
 * does not reuse a branch/background prefix (`cacheReadTokens≈0`), (b) the
 * configuration surface (`reviewMode` on the policy row and the row schema) is
 * owned outside this package, and (c) the mutation probe
 * `beh-review-inject-fallback` pins the mode's presence. It is a compatibility
 * delivery mode, no longer described as debug-only: it remains a supported
 * second row of the same plan table and is covered by tests.
 * @module @deepseek-ai/dsh-evolution-review/delivery
 */

import { INJECT_COMPLETION_SKILL_REVIEW_PROMPT, reviewPrompt, type ReviewDebt, type ReviewKind } from '@deepseek-ai/dsh-evolution-core'
import { hasDebt, kindOfDebt, type DebtDomain } from './debt-book.ts'

/** How the turn-end flush delivers the review. */
export type DeliveryMode = 'inject' | 'aux'
/** Which channel fired the delivery. */
export type DeliveryTrigger = 'cadence' | 'completion'
/** The emitted `review-scheduled.channel` value. */
export type DeliveryChannel = 'inject' | 'aux' | 'completion'

/** One delivery the executor must perform. */
export interface DeliveryPlan {
  readonly mode: DeliveryMode
  readonly trigger: DeliveryTrigger
  /** The review kind the delivery reports (combined when one prompt covers both domains). */
  readonly kind: ReviewKind
  /** Aux task kinds, in execution order; a single task for inject/notice rows. */
  readonly tasks: readonly DebtDomain[]
  /** Foreground prompt text (inject rows only; aux builds its own prompt per task). */
  readonly prompt: string
  /** Queue summary (inject rows only). */
  readonly summary: string
  /** Emitted schedule channel. */
  readonly channel: DeliveryChannel
  /**
   * What the executor settles when the delivery is accepted / refused:
   * `cadence-debt` consumes the planned domains on delivery (inject) or lets the
   * background review consume them when it settles (aux); `completion` rolls the
   * session's completion one-shot back when the delivery is refused.
   */
  readonly oneShot: 'cadence-debt' | 'completion'
  /** The summary a deferred-cadence inject row carries (the kind, for the queue). */
  readonly cadenceSummary?: string
}

/** The queue summary that names the review kind (v43 audit P1-4/FLOW1). */
export function cadenceSummary(kind: ReviewKind): string {
  return `auto-review:${kind}`
}

/** The summary the completion inject row carries (existing historical text). */
export const COMPLETION_REVIEW_SUMMARY = 'completion review'

/** The four delivery rows, as a plan table: mode × trigger → (kind/tasks/prompt/summary/channel). */
export function planDelivery(input: {
  readonly mode: DeliveryMode
  readonly trigger: DeliveryTrigger
  readonly debt: ReviewDebt | null | undefined
}): DeliveryPlan | undefined {
  if (input.trigger === 'completion') {
    if (input.mode === 'inject') {
      return {
        mode: 'inject',
        trigger: 'completion',
        kind: 'skill',
        tasks: ['skill'],
        prompt: INJECT_COMPLETION_SKILL_REVIEW_PROMPT,
        summary: COMPLETION_REVIEW_SUMMARY,
        channel: 'completion',
        oneShot: 'completion',
      }
    }
    return {
      mode: 'aux',
      trigger: 'completion',
      kind: 'skill',
      tasks: ['skill'],
      prompt: '',
      summary: '',
      channel: 'aux',
      oneShot: 'completion',
    }
  }
  if (!hasDebt(input.debt)) return undefined
  const kind = kindOfDebt(input.debt)
  if (kind === null) return undefined
  const tasks: readonly DebtDomain[] = [...(input.debt.memory ? ['memory' as const] : []), ...(input.debt.skill ? ['skill' as const] : [])]
  if (input.mode === 'inject') {
    return {
      mode: 'inject',
      trigger: 'cadence',
      kind,
      tasks,
      prompt: reviewPrompt(kind),
      summary: cadenceSummary(kind),
      channel: 'inject',
      oneShot: 'cadence-debt',
      cadenceSummary: cadenceSummary(kind),
    }
  }
  return {
    mode: 'aux',
    trigger: 'cadence',
    kind,
    tasks,
    prompt: '',
    summary: '',
    channel: 'aux',
    oneShot: 'cadence-debt',
  }
}
