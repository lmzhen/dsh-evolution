/**
 * Test-side provider for the promote-before-consume handshake (R-P1-1).
 *
 * In production `@deepseek-ai/dsh-evolution-core/state/store-plugin` owns
 * `evolutionActivationReady` and provides it only after a staged v2 promotion
 * finished and both state providers are registered. A suite that mounts a
 * medium consumer on a bare context (no store row) provides the same settled
 * answer here, so the consumer is not left PENDING and keeps the suite's existing
 * semantics. The first-start regression suite mounts the real store row instead,
 * so the promotion itself is exercised.
 *
 * This is not a mock of the activation oracle: `isStoreV2Active` still reads the
 * real marker. Only the "the store row has finished deciding" signal is supplied.
 * @module test-support/activation
 */
import { Context } from '@deepseek-ai/cordis'
import type { EvolutionActivationReady } from '@deepseek-ai/dsh-evolution-core'

/** The answer a bare test context reports when no store row will promote. */
const LEGACY_SETTLED: EvolutionActivationReady = Object.freeze({ mode: 'legacy', generation: 0 })

/** Contexts this helper already provided the migration marker for (idempotent without a service probe). */
const READY_PROVIDED = new WeakSet<object>()

/**
 * Provide the settled activation answer on a test context.
 * @param ctx - the context the consumer rows are mounted on.
 * @param ready - activation answer; defaults to the no-promotion (legacy) one.
 * @returns nothing; the service lives until the context/fiber is disposed.
 */
/**
 * Provide the completed skill-root migration marker on a test context. The
 * production bootstrap row provides this before any skill consumer row.
 * @param ctx - the context the consumer rows are mounted on.
 * @returns nothing; the marker lives until the context/fiber is disposed.
 */
export function provideSkillRootReady(ctx: Context): void {
  if (READY_PROVIDED.has(ctx)) return
  ctx.provide('evolutionSkillRootReady', { oldRoot: '', newRoot: '', moved: 0, skipped: true })
  READY_PROVIDED.add(ctx)
}

export function provideActivationReady(ctx: Context, ready: EvolutionActivationReady = LEGACY_SETTLED): void {
  ctx.provide('evolutionActivationReady', ready)
  provideSkillRootReady(ctx)
}

/**
 * Create a context that already carries the settled activation answer.
 *
 * Suites that mount a medium consumer row directly (no state-store row) use this
 * instead of `new Context()`; the row then applies exactly as it would in a
 * process where the store row finished before it.
 * @returns a fresh context with `evolutionActivationReady` provided.
 */
export function activationReadyContext(): Context {
  const ctx = new Context()
  provideActivationReady(ctx)
  return ctx
}
