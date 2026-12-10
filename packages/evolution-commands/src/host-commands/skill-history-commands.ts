/** The read-only skill history and its undo (the undo write stays behind the refusal seam). */
import { optionalPortFrom } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { HostLocale } from '@deepseek-ai/dsh-evolution-core'
import type { CommandResult } from '@deepseek-ai/dsh-evolution-platform/contract'
import { hostCommandText, hostErrorText } from '../host-locale.ts'
import { partitionVersions, type SkillVersion } from '@deepseek-ai/dsh-evolution-core/skills'

/** What the two handlers need. */
import type { ParsedCommand } from '../parse.ts'

export interface SkillHistoryCommandContext {
  readonly command: ParsedCommand & { readonly kind?: never }
  readonly ctx: { get(name: string): unknown }
  readonly locale: HostLocale
  readonly refusal: (what: string) => CommandResult | undefined
}

const ok = (text: string): CommandResult => ({ kind: 'success', text })
const err = (text: string): CommandResult => ({ kind: 'error', text })

/** `skill history <name>`: content versions and support-file versions, kept apart. */
export async function runSkillHistoryCommand(context: SkillHistoryCommandContext): Promise<CommandResult | undefined> {
  const { command, ctx, locale } = context
  const name = command.positionals[command.positionals.length - 1] ?? ''
  if (!name) return err(hostCommandText(locale, 'command.skillHistoryUsage'))
  const curator = optionalPortFrom(ctx, 'evolutionCurator') as { history(name: string): Promise<SkillVersion[]> } | undefined
  if (!curator) return err(hostErrorText(locale, 'e-302-curator-service-not-mounted'))
  const versions = await curator.history(name)
  if (versions.length === 0) return ok(hostCommandText(locale, 'command.skillHistoryEmpty', { name }))
  const groups = partitionVersions(versions)
  const row = (entry: SkillVersion): string => `v${entry.v}\t${entry.at}\t${entry.action}\t${entry.chars} chars\t${entry.hash.slice(0, 12)}${entry.unitId === undefined ? '' : `\tunit:${entry.unitId}`}${entry.summary === undefined ? '' : `\t${entry.summary}`}`
  const lines = [hostCommandText(locale, 'command.skillHistoryHeader', { name, count: groups.content.length }), ...groups.content.map(row)]
  if (groups.support.length > 0) {
    lines.push(hostCommandText(locale, 'command.skillHistorySupportHeader'), ...groups.support.map(row))
  }
  return ok(lines.join('\n'))
}

/** `skill undo <name> [--to vN | --unit <id>]`. */
export async function runSkillUndoCommand(context: SkillHistoryCommandContext): Promise<CommandResult | undefined> {
  const { command, ctx, locale, refusal } = context
  const name = command.positionals[command.positionals.length - 1] ?? ''
  const toFlag = command.flags.get('to')
  const unitFlag = command.flags.get('unit')
  if (!name) return err(hostCommandText(locale, 'command.skillUndoUsage'))
  if (toFlag !== undefined && unitFlag !== undefined) return err(hostCommandText(locale, 'command.skillUndoConflict'))
  const blocked = refusal('skill undo')
  if (blocked !== undefined) return blocked
  const curator = optionalPortFrom(ctx, 'evolutionCurator') as {
    undo(name: string, v?: number): Promise<{ ok: boolean; message: string }>
    undoUnit(name: string, unitId?: string): Promise<{ ok: boolean; message: string }>
  } | undefined
  const target = typeof toFlag === 'string' ? Number(toFlag.replace(/^v/, '')) : undefined
  const unitId = typeof unitFlag === 'string' ? unitFlag : undefined
  const result = curator === undefined
    ? { ok: false, message: hostErrorText(locale, 'e-302-curator-service-not-mounted') }
    : unitId !== undefined
      ? await curator.undoUnit(name, unitId)
      : target === undefined ? await curator.undo(name) : await curator.undo(name, target)
  return result.ok ? ok(result.message) : err(result.message)
}
