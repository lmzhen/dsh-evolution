/**
 * The subagents implementation half of the family's platform boundary.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SubagentRuntime } from '@deepseek-ai/dsh-subagent'
import type {
  SubagentSendOptions,
  SubagentsPort,
} from './contract/index.ts'

export type {
  SubagentActivationPort,
  SubagentSendOptions,
  SubagentsPort,
} from './contract/index.ts'

/** Resolve the subagents port; undefined means the host has no subagents service. */
export function subagentsPort(ctx: Context): SubagentsPort | undefined {
  // platform-declaration anchor: subagents is declared in core PLATFORM_SERVICE_PROBES.
  const subagents = ctx.get('subagents') as Partial<SubagentRuntime> | undefined
  if (subagents === undefined
    || typeof subagents.getProvider !== 'function'
    || typeof subagents.startActivation !== 'function') return undefined
  const getProvider = subagents.getProvider.bind(subagents)
  const startActivation = subagents.startActivation.bind(subagents)
  const sendMessage = subagents.sendMessage?.bind(subagents)
  return {
    getProvider: (name) => getProvider(name),
    start: (spec) => startActivation(spec as Parameters<SubagentRuntime['startActivation']>[0]),
    ...(sendMessage === undefined ? {} : {
      sendMessage: (sender: unknown, targetId: string, content: unknown, options: SubagentSendOptions) =>
        sendMessage(sender as Parameters<SubagentRuntime['sendMessage']>[0], targetId as Parameters<SubagentRuntime['sendMessage']>[1], content as Parameters<SubagentRuntime['sendMessage']>[2], options as Parameters<SubagentRuntime['sendMessage']>[3]),
    }),
  }
}
