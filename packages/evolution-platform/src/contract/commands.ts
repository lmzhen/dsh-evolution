/**
 * The commands half of the family's platform contract.
 *
 * Hand-written shape (the generated twin retired at 0.66): one Pick over the
 * platform service type keeps the family-facing surface explicit and reviewable.
 */
import type { CommandRuntime } from '@deepseek-ai/dsh-commands'

export type CommandsPort = Pick<CommandRuntime, 'register'>
