/** Host command adapter: registers the single `evolution` command group. */

import type { EvolutionRuntime } from '../runtime/runtime.ts'
import type { CommandLocale } from './locale.ts'
import { renderCommandResult } from './render.ts'

export interface CommandDispatchLike {
  dispatch(group: string, rawInput: string): Promise<{ readonly operation: string; readonly result: unknown }>
}

export interface CommandInvocationLike {
  readonly rawInput: string
}

export type CommandResultLike =
  | { readonly kind: 'success'; readonly text?: string }
  | { readonly kind: 'error'; readonly text: string }

export interface CommandRuntimeLike {
  register(definition: {
    readonly name: string
    readonly description: string
    readonly input?: { readonly hint: string }
    readonly handler: (invocation: CommandInvocationLike) => CommandResultLike | Promise<CommandResultLike>
  }): () => void
}

/**
 * Register one platform command (`evolution`) whose rawInput is dispatched by the
 * operation table's CommandRouter. Returns the registry disposer.
 */
export function registerEvolutionCommand(
  commands: CommandRuntimeLike,
  router: CommandDispatchLike,
  options: { readonly name?: string; readonly description?: string; readonly locale?: CommandLocale } = {},
): () => void {
  return commands.register({
    name: options.name ?? 'evolution',
    description: options.description ?? 'Evolution skills, merge, curation and data commands',
    input: { hint: 'skills list | skills show <name> | merge status | merge queue | curation list' },
    async handler(invocation) {
      try {
        const result = await router.dispatch(options.name ?? 'evolution', invocation.rawInput)
        return { kind: 'success', text: renderCommandResult(result.operation, result.result, options.locale ?? 'en') }
      } catch (error) {
        return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
      }
    },
  })
}

/** Convenience for the normal runtime composition. */
export function registerRuntimeCommand(commands: CommandRuntimeLike, runtime: EvolutionRuntime): () => void {
  return registerEvolutionCommand(commands, runtime.commands)
}
