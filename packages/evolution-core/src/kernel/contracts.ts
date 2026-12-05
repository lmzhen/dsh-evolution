/**
 * Pure contracts shared by every kernel implementation.
 *
 * These helpers are the only executable code G1 adds: a content digest, the
 * canonical `Expect` for a write, the stable Plan digest, and the one
 * Decision→Wire shape. They contain no business rules and no IO.
 */
import { contentHash } from '../mutations.ts'
import type { Decision, Expect, Plan, WireEnvelope } from './types.ts'

/** The canonical expectation for writing `content` (null = the target must be absent). */
export function expectOf(content: string | null): Expect {
  return content === null ? { kind: 'absent' } : { kind: 'present', digest: contentHash(content) }
}

/** Stable digest of the effect list; order is significant by contract. */
export function planDigest(plan: Pick<Plan, 'domain' | 'effects'>): string {
  return contentHash(JSON.stringify({
    domain: plan.domain,
    effects: plan.effects.map(effect => ({
      target: effect.target,
      expect: effect.expect,
      content: effect.content,
      mode: effect.mode ?? 'write',
    })),
  }))
}

/** The one Decision→HTTP/client envelope conversion. */
export function wireOf<T>(decision: Decision<T>): WireEnvelope<T> {
  if (decision.ok) return { ok: true, value: decision.value }
  return {
    ok: false,
    code: decision.error.code,
    message: decision.error.message,
    ...(decision.error.detail === undefined ? {} : { detail: decision.error.detail }),
  }
}
