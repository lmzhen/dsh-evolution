/** The deployment-default model seat, exposed through the one port table. */
import type { Context } from '@deepseek-ai/cordis'
import type { AgentDefaultModelPort, ModelRoute } from './contract/llm.ts'

/**
 * Resolve the `agentDefaultModel` seat as an optional port.
 *
 * Features must not `ctx.get('agentDefaultModel')` with hand-written, mutually
 * inconsistent types (API-4-01); this adapter owns the one shape.
 * @param ctx - the composition context.
 * @returns the port, or undefined when the deployment has no default-model seat.
 */
export function agentDefaultModelPort(ctx: Context): AgentDefaultModelPort | undefined {
  // platform-declaration anchor: agentDefaultModel is a host capability (AgentDefaultModelConfig).
  const seat = ctx.get('agentDefaultModel') as { currentSelection?(): ModelRoute | undefined } | undefined
  if (seat === undefined || typeof seat.currentSelection !== 'function') return undefined
  return { currentSelection: () => seat.currentSelection?.() }
}
