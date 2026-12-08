/**
 * The ONE dispatch table of the `/evolution` host surface.
 *
 * SYS-G12-DISPATCH: the old body answered the same ids TWICE — a `switch` over
 * `HOST_COMMAND_DEFS` ids plus a parallel `HOST_COMMAND_HANDLERS` record — and
 * whatever neither matched fell through to a regex tail. Every declared id now
 * has exactly one entry here; the command body only resolves the id and calls
 * it. The tail answers the inputs that are NOT a declared id (help, the retired
 * `consolidate` answer, unknown maintain arguments, parse failures) and is kept
 * separate on purpose: it is the unknown-input contract, not a second id table.
 *
 * @module evolution-commands/src/host-commands/handlers
 */
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-evolution-platform/contract'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type { HostLocale, PolicyStageFields, SettingsProviderLike, EvolutionErrorId } from '@deepseek-ai/dsh-evolution-core'
import { DEFAULT_SKILL_LIMITS, appendEvolutionEvent, authorityFrom, buildLearnPrompt, emitEvolution, eventsFile, evolutionRoot, markReviewChannel, mutationLockFrom, policyStageLimits, reviewPrompt } from '@deepseek-ai/dsh-evolution-core'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { newSkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import type { ApprovalLike } from '@deepseek-ai/dsh-evolution-approval'
import { createUserMessage } from '@deepseek-ai/dsh-evolution-platform/values'
import type { HostCommandKey } from '../generated/host-commands.ts'
import type { ParsedCommand } from '../parse.ts'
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
import { runMaintainCommand, type MaintainCommandContext } from './maintain-commands.ts'
import { runCondenseCommand, runOffloadCommand, type GovernanceCommandContext } from './governance-commands.ts'
import { deliverHandoff, missingAgentResult } from './support.ts'

/** The config fields the command surface reads (the row Config, structurally). */
export interface CommandConfigView {
  readonly maintainCooldownMs?: number | undefined
  readonly maintainTimeoutMs?: number | undefined
  readonly maintainHandoffOnSettle?: boolean | Volatile<boolean> | undefined
  readonly threatExemptLabels?: string[] | undefined
}

/** What every handler receives: the parsed command plus the body's live views. */
export interface CommandHandlerContext extends ApprovalCommandContext {
  /** The whitespace-collapsed input (the fallback answers quote it). */
  readonly input: string
  /** The parsed command; only present when the caller dispatch reached here. */
  readonly command: ParsedCommand
  /** The positionals AFTER the resolved declaration's `words` (curator → run). */
  readonly args: readonly string[]
  readonly approval: ApprovalLike | undefined
  readonly locale: HostLocale
  readonly provider?: SettingsProviderLike | undefined
  readonly ctx?: { get(name: string): unknown } | undefined
  readonly runs?: (() => { running: number; orphaned: number }) | undefined
  readonly refusal?: ((what: string) => CommandResult | undefined) | undefined
  readonly config: CommandConfigView
  readonly skillsRoot: string
  readonly invocation: CommandInvocation
  /** The plugin's own Context (service probes, event emit, library construction). */
  readonly host: Context
  readonly ok: (text: string) => CommandResult
  readonly err: (text: string) => CommandResult
  readonly t: (key: HostCommandKey, values?: Readonly<Record<string, string | number>>) => string
  readonly hostError: (id: EvolutionErrorId, args?: Record<string, string | number>) => string
}

export type CommandHandler = (context: CommandHandlerContext) => Promise<CommandResult | undefined> | CommandResult | undefined

/** The invocation's agent, structurally narrowed to the two delivery primitives. */
type InvocationAgent = { followup?: unknown; inject?: unknown; session?: { id?: string } }

const agentOf = (context: CommandHandlerContext): InvocationAgent | undefined =>
  context.invocation.agent as unknown as InvocationAgent | undefined

/** The one E-305 answer for the branches that require an agent. */
const agentMissing = (context: CommandHandlerContext, need: string): CommandResult | undefined =>
  missingAgentResult(context.invocation.agent, need, context.err, context.hostError)

/** The write-side skill library, built exactly like every other write branch. */
function skillLibraryOf(context: CommandHandlerContext, exemptLabels?: string[]): ReturnType<typeof newSkillLibrary> | undefined {
  const ioRegistry = context.ctx?.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
  if (ioRegistry === undefined) return undefined
  const policy = (context.ctx?.get('evolutionPolicy') as { get?(): PolicyStageFields } | undefined)?.get?.()
  const mutationLock = mutationLockFrom(context.host)
  return newSkillLibrary({
    authority: authorityFrom({ origin: 'foreground' }),
    config: { root: context.skillsRoot },
    io: ioRegistry.provider(),
    ctx: context.host,
    ...(mutationLock === undefined ? {} : { mutationLock }),
    ...(exemptLabels === undefined ? {} : { threatExemptLabels: exemptLabels }),
    limits: {
      ...DEFAULT_SKILL_LIMITS,
      ...policyStageLimits(policy),
    },
  })
}

/** `params` — the read-only parameter catalogue. */
const params: CommandHandler = context => runParamsCommand({ command: context.command, provider: context.provider, locale: context.locale })

/** `curator` — run/pause/resume/status/report/scope over the curator service. */
const curator: CommandHandler = context => context.ctx === undefined
  ? undefined
  : runCuratorCommand({ command: context.command, ctx: context.ctx, locale: context.locale })

/** `mutations` — the read-only curator mutation log. */
const mutations: CommandHandler = context => context.ctx === undefined
  ? undefined
  : runMutationsCommand({ command: context.command, ctx: context.ctx, locale: context.locale })

/** `migrate state` — the explicit legacy→v2 state migration. */
const migrateState: CommandHandler = context => context.ctx === undefined
  ? undefined
  : runMigrateStateCommand({ command: context.command, ctx: context.ctx, locale: context.locale })

/** `doctor` — the diagnostics view. */
const doctor: CommandHandler = context => context.ctx === undefined || context.runs === undefined
  ? undefined
  : runDoctorCommand({
      input: context.input,
      ctx: context.ctx as DoctorCommandContext['ctx'],
      runs: context.runs,
      locale: context.locale,
    })

/** `restore` — the whole-tree restore. */
const restore: CommandHandler = context => context.ctx === undefined || context.refusal === undefined
  ? undefined
  : runRestoreCommand({ command: context.command, ctx: context.ctx, locale: context.locale, refusal: context.refusal })

/** `skill restore <name>` — one skill's restore from the archive. */
const skillRestore: CommandHandler = context => context.ctx === undefined || context.refusal === undefined
  ? undefined
  : runSkillRestoreCommand({ command: context.command, ctx: context.ctx, locale: context.locale, refusal: context.refusal })

/** `skill history <name>` — the recorded content versions. */
const skillHistory: CommandHandler = context => context.ctx === undefined || context.refusal === undefined
  ? undefined
  : runSkillHistoryCommand({ command: context.command, ctx: context.ctx, locale: context.locale, refusal: context.refusal })

/** `skill undo <name> [--to vN] [--unit id]` — one recorded version/unit undone. */
const skillUndo: CommandHandler = context => context.ctx === undefined || context.refusal === undefined
  ? undefined
  : runSkillUndoCommand({ command: context.command, ctx: context.ctx, locale: context.locale, refusal: context.refusal })

/** `skill pin|unpin <name>` — the lifecycle-flag flip (outside the approval seam by design).
 * The DECLARATION id decides the direction: with two-word `words`, the second
 * word is consumed before `args`, so the handler cannot re-derive it. */
const skillPin = (pinned: boolean): CommandHandler => async context => {
  const name = context.args[0] ?? ''
  if (name === '') return context.err(context.t('command.skillPinUsage', { action: pinned ? 'pin' : 'unpin' }))
  const library = skillLibraryOf(context)
  if (library === undefined) return context.err(context.t('command.ioUnavailable.pin'))
  const result = await library.setPinned(name, pinned)
  return result.ok ? context.ok(result.message) : context.err(result.message)
}

/** `skills health` — the curator's health view with the observation banner. */
const skillsHealth: CommandHandler = async context => {
  const curator = context.ctx?.get('evolutionCurator') as {
    healthView(): Promise<Array<{
      name: string
      verdict: string
      findings?: Array<{ rule: string; severity: string; count: number }>
    }>>
    usageObserved(): Promise<boolean>
  } | undefined
  if (!curator) return context.err(context.hostError('e-302-curator-service-not-mounted'))
  const [rows, observed] = await Promise.all([curator.healthView(), curator.usageObserved()])
  // C observation window: before ANY observed read exists, view_count
  // zero is not evidence — say so instead of silently showing a clean
  // (or churn-skewed) verdict.
  const banner = observed ? '' : context.t('command.health.banner')
  // G2: aggregate by RULE ID first (the same rule biting five skills is one problem, not five),
  // then list the rows. Findings are the ONLY text channel now — the free-text `reasons` list
  // was deleted with the engine switch (G2 ③).
  const line = (row: {
    verdict: string
    name: string
    findings?: Array<{ rule: string; severity: string; count: number }>
  }): string => {
    const detail = (row.findings ?? []).map(f => f.rule + ' x' + String(f.count)).join(', ')
    return row.verdict.padEnd(18) + ' ' + row.name + (detail === '' ? '' : ' — ' + detail)
  }
  const tally = new Map<string, { count: number; severity: string }>()
  for (const row of rows) for (const f of row.findings ?? []) {
    const hit = tally.get(f.rule)
    if (hit === undefined) tally.set(f.rule, { count: 1, severity: f.severity })
    else hit.count += 1
  }
  const aggregate = tally.size === 0
    ? []
    : [context.t('command.health.mainCauses', { causes: [...tally.entries()].sort((a, b) => b[1].count - a[1].count).map(([rule, v]) => `${rule} (${v.severity}) x${v.count}`).join(', ') })]
  // Never claim health from an empty row list: an empty list means NO DEGRADED ROW WAS
  // REPORTED, which is not the same as every skill being readable and healthy.
  if (rows.length === 0) return context.ok([context.t('command.health.noDegraded'), banner].filter(Boolean).join(' '))
  return context.ok([context.t('command.health.degradedHeader', { count: rows.length }) + (banner ? ' ' + banner : ''), ...aggregate, ...rows.map(line)].join('\n'))
}

/** `review [memory|skill|combined]` — inject the review prompt into the session. */
const review: CommandHandler = context => {
  const requested = context.args[0] ?? 'combined'
  if (requested !== 'memory' && requested !== 'skill' && requested !== 'combined') {
    return context.err(context.t('command.reviewUsage'))
  }
  const missing = agentMissing(context, 'review')
  if (missing) return missing
  const agent = agentOf(context)
  const message = createUserMessage({
    content: [{ type: 'text', text: reviewPrompt(requested, 'inject') }],
    source: { kind: 'evolution-commands', form: 'notice', summary: 'manual evolution review' },
  })
  // K1-06: the waking-vs-next-step choice lives in ONE helper; review had
  // hand-written the same followup-first probe as learn/handoff.
  const woke = agent === undefined ? undefined : deliverHandoff(agent, message)
  if (woke === undefined) return context.err(context.hostError('e-305-the-invocation-agent-exposes', { a1: 'this review request' }))
  const reviewSession = agent?.session
  if (reviewSession?.id !== undefined) markReviewChannel(String(reviewSession.id))
  return context.ok(context.t('command.reviewInjected', { requested, wake: woke ? context.t('command.reviewWakeNow') : context.t('command.reviewWakeNext') }))
}

/** `learn [request]` — inject the learn prompt and record the timeline event. */
const learn: CommandHandler = context => {
  // V25-08 (v25): the free-text request keeps the user's original
  // spacing (only trim) — the whitespace collapse is dispatch-only.
  const request = context.input === 'learn' ? '' : context.input.slice(6).trim()
  // rc.67: command results never enter model history, so an echo can
  // never reach the agent. The prompt is injected as a first-class user
  // message (same pattern as the auto-review inject path).
  // rc.70 F-2: always via createUserMessage — UserMessage requires
  // role:'user' plus the minted id; a bare object only works because
  // the DeepSeek adapter routes undefined-role into the user branch.
  // V27 G0.5 (U-1): delivered through the WAKING channel. `agent.inject`
  // is `send(input, 'next-step', wakeup=false)` — it queues the prompt
  // but never starts a turn, and a slash command does not open one, so
  // `/evolution learn` reported "Follow it now" while nothing happened
  // until the user happened to send another message. `agent.followup`
  // (send 'next-turn', wakeup=true) is the waking primitive; a host that
  // does not expose it degrades to inject — the same followup-first
  // contract evolution-review already ships (V7-03).
  const message = createUserMessage({
    content: [{ type: 'text', text: buildLearnPrompt(request) }],
    source: { kind: 'evolution-commands', form: 'notice', summary: 'learn request' },
  })
  // 0.3.73: call the wake primitive ON the agent. Reading it into a local
  // (the 0.3.68 form) detaches the receiver, and the platform Agent's
  // `followup` is a prototype method that calls `this.send(...)` — every
  // detached call threw, nothing was queued, and the command still
  // reported "Follow it now". Bound arrow stubs in tests cannot show it.
  const missing = agentMissing(context, 'learn')
  if (missing) return missing
  const agent = agentOf(context)
  // K1-06: same ONE handoff helper as review/handoff.
  const woke = agent === undefined ? undefined : deliverHandoff(agent, message)
  if (woke === undefined) return context.err(context.hostError('e-305-the-invocation-agent-exposes', { a1: 'this learn request' }))
  // rc.68: the learn action joins the event timeline (the loop
  // substrate). Soft probe: without the io registry the log is
  // skipped and the inject is never blocked.
  const registry = context.ctx?.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
  const eventIo = registry?.provider()
  if (eventIo) {
    const home = evolutionRoot()
    void appendEvolutionEvent(eventIo, eventsFile(home), { type: 'learn', source: 'manual', ...(request ? { request } : {}) }).catch(() => {
      // The event is optional telemetry; a failed append is not a failed command.
    })
  }
  return context.ok(woke ? context.t('command.learnWoke') : context.t('command.learnQueued'))
}

/** `merge ...` — forwards the raw line to merge's own parser (G5.3). */
const merge: CommandHandler = async context => {
  const mergeService = context.ctx?.get('evolutionMerge') as undefined | { run(input: string, invocation?: { agent?: unknown }): Promise<{ ok: boolean; text: string }> }
  if (mergeService === undefined) return context.err(context.t('command.mergeNotMounted'))
  const result = await mergeService.run(context.input, { agent: context.invocation.agent })
  return result.ok ? context.ok(result.text) : context.err(result.text)
}

/** `propose` — the curator's keep-proposal pass. */
const propose: CommandHandler = async context => {
  const curator = context.ctx?.get('evolutionCurator') as { proposeKeeps(): Promise<{ ok: boolean; count: number; message: string }> } | undefined
  if (!curator) return context.err(context.hostError('e-302-curator-service-not-mounted'))
  const result = await curator.proposeKeeps()
  return result.ok ? context.ok(result.message) : context.err(result.message)
}

/** `skills refresh` — the discovery refresh event. */
const skillsRefresh: CommandHandler = context => {
  emitEvolution(context.host, 'evolution/skills-refresh')
  return context.ok(context.t('command.skillsRefresh'))
}

/** `replay` — the activity replay comparison report. */
const replay: CommandHandler = context => {
  const replayService = context.ctx?.get('evolutionReplay') as { compare(): { report: string } } | undefined
  if (!replayService) return context.err(context.hostError('e-303-replay-service-not-mounted'))
  return context.ok(replayService.compare().report)
}

/** `pending` — the approval queue snapshot. */
const pending: CommandHandler = context => runPendingCommand(context)

/** `approve|reject|release <id>` — one approval decision. */
const decision = (action: 'approve' | 'reject' | 'release'): CommandHandler =>
  context => runDecisionCommand(action, context.args[0] ?? '', context)

/** The maintain group needs the registry/config views the body owns. */
const maintain = (id: 'maintain' | 'maintain.status' | 'maintain.report' | 'maintain.cancel' | 'maintain.handoff'): CommandHandler =>
  context => runMaintainCommand(id, context as MaintainCommandContext)

/** The two governance subagent commands. */
const offload: CommandHandler = context => runOffloadCommand(context as GovernanceCommandContext)
const condense: CommandHandler = context => runCondenseCommand(context as GovernanceCommandContext)

/**
 * The ONE id→handler table. Every `HOST_COMMAND_DEFS` id must appear here;
 * `handlers.spec.ts` pins the two sets equal, so a new declaration cannot ship
 * without its answer (and an entry cannot outlive its declaration).
 */
export const HOST_COMMAND_HANDLERS: Readonly<Record<string, CommandHandler>> = {
  pending,
  approve: decision('approve'),
  reject: decision('reject'),
  release: decision('release'),
  params,
  curator,
  mutations,
  'migrate.state': migrateState,
  doctor,
  restore,
  'skill.restore': skillRestore,
  'skill.history': skillHistory,
  'skill.undo': skillUndo,
  'skill.pin': skillPin(true),
  'skill.unpin': skillPin(false),
  propose,
  'skills.health': skillsHealth,
  'skills.refresh': skillsRefresh,
  learn,
  review,
  maintain: maintain('maintain'),
  'maintain.status': maintain('maintain.status'),
  'maintain.report': maintain('maintain.report'),
  'maintain.handoff': maintain('maintain.handoff'),
  'maintain.cancel': maintain('maintain.cancel'),
  offload,
  condense,
  merge,
  replay,
}
