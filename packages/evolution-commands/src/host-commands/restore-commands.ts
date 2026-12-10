/** The two whole/single-tree restore commands, both behind the same replayability refusal. */
import { optionalPortFrom } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { HostLocale } from '@deepseek-ai/dsh-evolution-core'
import type { CommandResult } from '@deepseek-ai/dsh-evolution-platform/contract'
import { hostCommandText, hostErrorText } from '../host-locale.ts'

/** What the restore handlers need. */
import type { ParsedCommand } from '../parse.ts'

export interface RestoreCommandContext {
  readonly command: ParsedCommand & { readonly kind?: never }
  readonly ctx: { get(name: string): unknown }
  readonly locale: HostLocale
  readonly refusal: (what: string) => CommandResult | undefined
}

const ok = (text: string): CommandResult => ({ kind: 'success', text })
const err = (text: string): CommandResult => ({ kind: 'error', text })

/** The whole-tree restore. A tail is refused so a missing `skill ` prefix cannot roll back everything. */
export async function runRestoreCommand(context: RestoreCommandContext): Promise<CommandResult | undefined> {
  const { command, ctx, locale, refusal } = context
  // P1-2: the parser keeps the words; the tail now comes from positionals.
  const tail = command.positionals.join(' ').trim()
  if (tail !== '') return err(hostCommandText(locale, 'command.restoreNoArgs', { tail }))
  const blocked = refusal('restore')
  if (blocked !== undefined) return blocked
  const curator = optionalPortFrom(ctx, 'evolutionCurator') as { restoreSnapshot(): Promise<{ ok: boolean; message: string }> } | undefined
  if (curator === undefined) return err(hostErrorText(locale, 'e-302-curator-service-not-mounted'))
  const outcome = await curator.restoreSnapshot()
  return outcome.ok ? ok(outcome.message) : err(outcome.message)
}

/** One skill restore. */
export async function runSkillRestoreCommand(context: RestoreCommandContext): Promise<CommandResult | undefined> {
  const { command, ctx, locale, refusal } = context
  const name = command.positionals[command.positionals.length - 1] ?? ''
  if (!name) return err(hostCommandText(locale, 'command.skillRestoreUsage'))
  const blocked = refusal('skill restore')
  if (blocked !== undefined) return blocked
  const curator = optionalPortFrom(ctx, 'evolutionCurator') as { restore(name: string): Promise<{ ok: boolean; message: string }> } | undefined
  if (curator === undefined) return err(hostErrorText(locale, 'e-302-curator-service-not-mounted'))
  const result = await curator.restore(name)
  return result.ok ? ok(result.message) : err(result.message)
}
