/**
 * Test-side provider for the promote-before-consume handshake (R-P1-1).
 *
 * In production `@deepseek-ai/dsh-evolution-core/state/store-plugin` owns
 * `evolutionActivationReady` and provides it only after a staged v2 promotion
 * finished and both state providers are registered. A suite that mounts a
 * medium consumer on a bare context (no store row) provides the same settled
 * answer here, so the consumer is not left PENDING and keeps the suite's existing
 * semantics. The first-start regression (`staged-promotion-first-start.spec.ts`)
 * deliberately does NOT use this helper: it mounts the real store row so the
 * promotion itself is exercised.
 *
 * This is not a mock of the activation oracle: `isStoreV2Active` still reads the
 * real marker. Only the "the store row has finished deciding" signal is supplied.
 * @module test-support/activation
 */
import { Context } from '@deepseek-ai/cordis'
import type { EvolutionActivationReady } from '@deepseek-ai/dsh-evolution-core'

/** The answer a bare test context reports when no store row will promote. */
const LEGACY_SETTLED: EvolutionActivationReady = Object.freeze({ mode: 'legacy', generation: 0 })

/**
 * Provide the settled activation answer on a test context.
 * @param ctx - the context the consumer rows are mounted on.
 * @param ready - activation answer; defaults to the no-promotion (legacy) one.
 * @returns nothing; the service lives until the context/fiber is disposed.
 */
export function provideActivationReady(ctx: Context, ready: EvolutionActivationReady = LEGACY_SETTLED): void {
  ctx.provide('evolutionActivationReady', ready)
  // 23-08: consumer rows built through `newSkillLibrary` fail closed without an
  // authority lock. A bare test context has no MutationAuthority row, so declare
  // its in-process semantics explicitly: the tests' root serial queue is the
  // ordering layer, and the lease is a no-op. Production composition provides the
  // real home-fence lock through this same service.
  ;(ctx.provide as unknown as (name: string, value: unknown) => void).call(ctx, 'evolutionMutationAuthority', {
    mutationLock: { keyed: true, acquire: async () => ({ release: async () => {} }) },
    lease: { acquire: async () => ({ ok: true, token: {} }), release: async () => {} },
  })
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
