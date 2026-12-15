/**
 * The commands implementation half of the family's platform boundary.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { CommandDefinition, CommandRuntime } from '@deepseek-ai/dsh-commands'
import type { CommandsPort } from './contract/index.ts'

export type { CommandsPort } from './contract/index.ts'

/** Resolve the commands port; undefined means the host has no commands service. */
export function commandsPort(ctx: Context): CommandsPort | undefined {
  // platform-declaration anchor: commands is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('commands') as Partial<CommandRuntime> | undefined
  if (service === undefined || typeof service.register !== 'function') return undefined
  const register = service.register.bind(service)
  return { register: (definition: CommandDefinition) => register(definition) }
}
