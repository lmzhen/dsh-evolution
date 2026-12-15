/**
 * The system-prompt implementation half of the family's platform boundary.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { PromptContext, SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import type { SystemPromptPort } from './contract/index.ts'

export type { SystemPromptPort } from './contract/index.ts'

/** Resolve the system-prompt port; undefined means the host has no such service. */
export function systemPromptPort(ctx: Context): SystemPromptPort | undefined {
  // platform-declaration anchor: systemPrompt is declared in core PLATFORM_SERVICE_PROBES.
  const service: SystemPrompt | undefined = ctx.get('systemPrompt')
  if (service === undefined || typeof service.section !== 'function' || typeof service.variable !== 'function') return undefined
  return {
    section: (section) => service.section(section),
    variable: (name, provider) => service.variable(name, provider),
    context: (context: PromptContext) => service.context(context),
    assemble: (context: unknown) => service.assemble(context as Parameters<SystemPrompt['assemble']>[0]),
  }
}
