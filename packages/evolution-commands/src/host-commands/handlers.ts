/** Extracted command handlers; the legacy chain answers whatever is not here. */
import type { CommandResult } from '@deepseek-ai/dsh-evolution-platform/contract'
import type { SettingsProviderLike } from '@deepseek-ai/dsh-evolution-core'
import { runParamsCommand } from './params-command.ts'
import { runCuratorCommand, runMutationsCommand } from './curator-command.ts'
import { runDoctorCommand, type DoctorCommandContext } from './doctor-command.ts'
import { runRestoreCommand, runSkillRestoreCommand } from './restore-commands.ts'
import { runSkillHistoryCommand, runSkillUndoCommand } from './skill-history-commands.ts'
import { runMigrateStateCommand } from './migrate-state.ts'
import {
  runDecisionCommand,
  runPendingCommand,
  type ApprovalCommandContext,
} from './approval-commands.ts'

/** What every extracted handler receives. */
export interface CommandHandlerContext extends ApprovalCommandContext {
  readonly input: string
  readonly provider?: SettingsProviderLike | undefined
  readonly ctx?: { get(name: string): unknown } | undefined
  readonly runs?: (() => { running: number; orphaned: number }) | undefined
  readonly refusal?: ((what: string) => CommandResult | undefined) | undefined
}

export type CommandHandler = (context: CommandHandlerContext) => Promise<CommandResult | undefined> | CommandResult | undefined

export const HOST_COMMAND_HANDLERS: Readonly<Record<string, CommandHandler>> = {
  pending: context => runPendingCommand(context),
  // P1-2: the parser has already enforced one required positional and the
  // declared flags; handlers read the parsed shape, never the raw prefix.
  approve: context => runDecisionCommand('approve', context.command.positionals[0] ?? '', context),
  reject: context => runDecisionCommand('reject', context.command.positionals[0] ?? '', context),
  release: context => runDecisionCommand('release', context.command.positionals[0] ?? '', context),
  params: context => runParamsCommand({ command: context.command, provider: context.provider, locale: context.locale }),
  curator: context => context.ctx === undefined
    ? undefined
    : runCuratorCommand({ input: context.input, ctx: context.ctx, locale: context.locale }),
  mutations: context => context.ctx === undefined
    ? undefined
    : runMutationsCommand({ input: context.input, ctx: context.ctx, locale: context.locale }),
  'migrate.state': context => context.ctx === undefined
    ? undefined
    : runMigrateStateCommand({ input: context.input, command: context.command, ctx: context.ctx, locale: context.locale }),
  doctor: context => context.ctx === undefined || context.runs === undefined
    ? undefined
    : runDoctorCommand({
        input: context.input,
        ctx: context.ctx as DoctorCommandContext['ctx'],
        runs: context.runs,
        locale: context.locale,
      }),
  restore: context => context.ctx === undefined || context.refusal === undefined
    ? undefined
    : runRestoreCommand({ command: context.command, ctx: context.ctx, locale: context.locale, refusal: context.refusal }),
  'skill.restore': context => context.ctx === undefined || context.refusal === undefined
    ? undefined
    : runSkillRestoreCommand({ command: context.command, ctx: context.ctx, locale: context.locale, refusal: context.refusal }),
  'skill.history': context => context.ctx === undefined || context.refusal === undefined
    ? undefined
    : runSkillHistoryCommand({ command: context.command, ctx: context.ctx, locale: context.locale, refusal: context.refusal }),
  'skill.undo': context => context.ctx === undefined || context.refusal === undefined
    ? undefined
    : runSkillUndoCommand({ command: context.command, ctx: context.ctx, locale: context.locale, refusal: context.refusal }),
}
