/**
 * Helpers shared by the extracted host-command handlers.
 *
 * SYS-G12-DISPATCH: every declared command id is answered by ONE handler record
 * (see `handlers.ts`); these two primitives are the parts that more than one
 * handler group needs, so they live here instead of in the command body.
 *
 * @module evolution-commands/src/host-commands/support
 */

import type { CommandResult } from '@deepseek-ai/dsh-evolution-platform/contract'

/** Deliver one handoff message through the waking primitive, called ON the
 * receiver (family checklist new-consumer: N13b fails a wake primitive read
 * into a local — the 0.3.73 incident ate review prompts for six days). Falls
 * back to the non-waking `inject`, exactly like `/evolution learn`.
 * @returns true when the receiver woke, false when the message was only
 * queued, `undefined` when neither primitive exists. */
export function deliverHandoff(agent: { followup?: unknown; inject?: unknown }, message: unknown): boolean | undefined {
  if (typeof agent.followup === 'function') {
    (agent as unknown as { followup: (value: unknown) => void }).followup(message)
    return true
  }
  if (typeof agent.inject === 'function') {
    (agent as unknown as { inject: (value: unknown) => void }).inject(message)
    return false
  }
  return undefined
}

/**
 * The ONE "this invocation carries no agent" answer (E-305).
 * 0.3.80 functional check: branches that deliver into the session (or attribute
 * a write to it) dereferenced `invocation.agent` unguarded, so a session-less
 * caller (a script, a headless probe) got a raw TypeError while every sibling
 * branch answered with a documented E-3xx.
 * @param agent - the invocation's agent, when it carried one.
 * @param need - what the branch needs the agent for (interpolated into E-305).
 * @param err - the error-result builder of the calling surface.
 * @returns the E-305 result, or undefined when an agent is present.
 */
export function missingAgentResult(
  agent: unknown,
  need: string,
  err: (text: string) => CommandResult,
  hostError: (id: 'e-305-this-invocation-carries-no', args: Record<string, string | number>) => string,
): CommandResult | undefined {
  return agent === undefined ? err(hostError('e-305-this-invocation-carries-no', { a1: need })) : undefined
}
