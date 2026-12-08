/**
 * The two governance-subagent commands: `offload` and `condense`.
 *
 * SYS-G12-DISPATCH: both were inline `switch` cases reaching into the command
 * body's registration closure; they now live beside each other and are wired
 * through the ONE handler table.
 *
 * @module evolution-commands/src/host-commands/governance-commands
 */
import { join } from 'node:path'
import type { CommandResult } from '@deepseek-ai/dsh-evolution-platform/contract'
import {
  DEFAULT_SKILL_LIMITS,
  GOVERNANCE_PROMPT_TEMPLATE,
  authorityFrom,
  createSubagentChannel,
  evolutionHome,
  mutationLockFrom,
  policyStageLimits,
  withReviewContext,
  type EvolutionIoLike,
  type PolicyStageFields,
  type RunRegistry,
} from '@deepseek-ai/dsh-evolution-core'
import { newSkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import type { CommandHandlerContext } from './handlers.ts'
import { missingAgentResult } from './support.ts'

/** What the governance group reads from the command body. */
export interface GovernanceCommandContext extends CommandHandlerContext {
  /** The run registry this row owns; absent until its injection settles. */
  readonly registry?: RunRegistry | undefined
}

const GOVERNANCE_DISPOSE_TIMEOUT_MS = 5_000
const GOVERNANCE_REPORT_TIMEOUT_MS = 10_000

/** The invocation's agent as the subagent channel needs it. */
type InvocationAgent = { followup?: unknown; inject?: unknown }

/** The channel with the open primitive narrowed away (`openChannel` checked it). */
type OpenChannel = ReturnType<typeof createSubagentChannel> & { open: NonNullable<ReturnType<typeof createSubagentChannel>['open']> }

/** The model channel shared by both commands: availability + a prepared child. */
async function openChannel(context: GovernanceCommandContext, allow: readonly string[]): Promise<{ ok: true; channel: OpenChannel } | { ok: false; result: CommandResult }> {
  const channel = createSubagentChannel(context.host)
  if (channel.state.kind !== 'available') return { ok: false, result: context.err(context.t('command.governanceUnavailable', { reason: channel.state.reason })) }
  if (channel.open === undefined) return { ok: false, result: context.err(context.t('command.governanceChannelUnsupported')) }
  const prepared = await channel.prepare({ kind: 'governance', allow: [...allow] })
  if (prepared.kind !== 'available') return { ok: false, result: context.err(context.t('command.governanceUnavailable', { reason: prepared.reason })) }
  return { ok: true, channel: channel as OpenChannel }
}

/**
 * `offload <name> [--heading] [--dry-run]` — hand one skill's restructure to a
 * model channel and return its answer (no run record; the platform owns the
 * child's lifetime).
 */
export async function runOffloadCommand(context: GovernanceCommandContext): Promise<CommandResult> {
  const target = context.args[0] ?? ''
  if (target === '') return context.err(context.t('command.offloadUsage'))
  const headingFlag = context.command.flags.get('heading')
  const heading = typeof headingFlag === 'string' && headingFlag.trim() !== '' ? headingFlag.trim() : undefined
  const dryRun = context.command.flags.has('dry-run')
  if (!dryRun && context.approval !== undefined && context.approval.isEnabled !== false) {
    return context.err(context.t('command.offloadApproval'))
  }
  const missing = missingAgentResult(context.invocation.agent, 'offload subagent', context.err, context.hostError)
  if (missing) return missing
  const allow = dryRun ? ['skill', 'read', 'glob', 'grep'] : ['skill', 'read', 'glob', 'grep', 'skill_manage']
  const opened = await openChannel(context, allow)
  if (!opened.ok) return opened.result
  const channel = opened.channel
  const prompt = GOVERNANCE_PROMPT_TEMPLATE
    .replace('%SKILL%', target)
    .replace('%MODE%', 'offload')
    .replace('%HEADING%', heading ?? 'whole skill')
    .replace('%DRY%', dryRun ? 'yes (no writes)' : 'no')
  const runId = 'offload-' + Date.now().toString(36)
  // Model channel only: the child decides/reads/calls restructure; the
  // platform agent loop owns timeout, and the command's abort signal is
  // linked so a cancelled request also cancels the child. No governance run/status.
  const agent = context.invocation.agent as InvocationAgent
  const result = await withReviewContext({ reviewId: runId, runId, reads: new Set<string>() }, async () => await channel.open!({
    parent: agent as never,
    label: `offload:${target}`,
    promptText: prompt,
    kind: 'governance',
    allow: [...allow],
    ...(context.invocation.signal === undefined ? {} : { signal: context.invocation.signal }),
    timeoutMs: 15 * 60 * 1000,
  }))
  if (result.kind === 'ok') {
    await channel.dispose?.(result.childId).catch(() => { /* platform cleanup */ })
    return context.ok(result.turn.text)
  }
  if (result.kind === 'unavailable') return context.err(context.t('command.offloadUnavailable', { reason: result.reason }))
  return context.err(context.t('command.offloadCancelled'))
}

/**
 * `condense <name> [--dry-run]` — the tidy/condense governance run. Writes as a
 * background origin, so an enabled approval queue would stage them; the command
 * refuses honestly instead of reporting a run with no historical unit.
 */
export async function runCondenseCommand(context: GovernanceCommandContext): Promise<CommandResult> {
  const target = context.args[0] ?? ''
  if (target === '') return context.err(context.t('command.condenseUsage'))
  const mode = 'condense'
  const heading: string | undefined = undefined
  const dryRun = context.command.flags.has('dry-run')
  // P1-3: the child writes as a background origin. Any enabled approval
  // queue stages those writes regardless of `stageForeground`, so a run
  // would report success with no historical unit. Refuse honestly;
  // dry-run has no writes and stays available.
  if (!dryRun && context.approval !== undefined && context.approval.isEnabled !== false) {
    return context.err(context.t('command.condenseApproval'))
  }
  const missing = missingAgentResult(context.invocation.agent, 'governance subagent', context.err, context.hostError)
  if (missing) return missing
  // The child is a write-capable subagent; its origin is not the review
  // channel, so the store's pinned guard cannot see it. Refuse the
  // explicitly pinned target before spending a child session on it.
  const ioRegistry = context.ctx?.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
  if (ioRegistry !== undefined) {
    const policy = (context.ctx?.get('evolutionPolicy') as { get?(): PolicyStageFields } | undefined)?.get?.()
    const mutationLock = mutationLockFrom(context.host)
    const preflight = newSkillLibrary({
      authority: authorityFrom({ origin: 'foreground' }),
      config: { root: context.skillsRoot },
      io: ioRegistry.provider(),
      ctx: context.host,
      ...(mutationLock === undefined ? {} : { mutationLock }),
      threatExemptLabels: context.config.threatExemptLabels ?? [],
      limits: {
        ...DEFAULT_SKILL_LIMITS,
        ...policyStageLimits(policy),
      },
    })
    if (await preflight.isPinned(target)) {
      return context.err(context.t('command.condensePinned', { name: target }))
    }
  }
  const allow = dryRun ? ['skill', 'read', 'glob', 'grep'] : ['skill', 'read', 'glob', 'grep', 'skill_manage']
  const opened = await openChannel(context, allow)
  if (!opened.ok) return opened.result
  const channel = opened.channel
  const runs = context.registry
  if (runs === undefined) return context.err(context.t('command.ioUnavailable.governance'))
  // P1-2: `open` resolves only after the child has been started, so a
  // preset/allow failure would otherwise be reported as "started" and
  // only surface in the report. `prepare` is the same preflight kernel
  // uses; answer before promising a run.
  const active = await runs.findActive('governance')
  if (active !== undefined) return context.err(context.t('command.governanceActive', { id: active.id }))
  let run: Awaited<ReturnType<typeof runs.begin>>
  try {
    run = await runs.begin('governance', { exclusive: true })
  } catch {
    const current = runs.inFlight('governance')
    return context.err(current === undefined
      ? context.t('command.governanceActiveUnknown')
      : context.t('command.governanceActive', { id: current.id }))
  }
  await runs.stage(run.id, 'author', { done: 0, total: 1 })
  const prompt = GOVERNANCE_PROMPT_TEMPLATE
    .replace('%SKILL%', target)
    .replace('%MODE%', mode)
    .replace('%HEADING%', heading ?? 'whole skill')
    .replace('%DRY%', dryRun ? 'yes (no writes)' : 'no')
  const io = (context.ctx?.get('evolutionIo') as { provider?(name?: string): { writeText(path: string, content: string): Promise<void> } } | undefined)?.provider?.()
  const reportPath = join(evolutionHome(), 'reports', `governance-${run.id}.json`)
  const writeReport = async (state: 'succeeded' | 'failed' | 'cancelled', text: string, failure?: string): Promise<boolean> => {
    if (io === undefined) return false
    try {
      const write = io.writeText(reportPath, JSON.stringify({
        version: 1,
        runId: run.id,
        target,
        mode,
        ...(heading === undefined ? {} : { heading }),
        dryRun,
        state,
        startedAt: run.startedAt,
        finishedAt: new Date().toISOString(),
        text,
        ...(failure === undefined ? {} : { failure }),
      }, null, 2) + '\n').then(() => true).catch(() => false)
      return await Promise.race([
        write,
        new Promise<boolean>(resolve => setTimeout(() => resolve(false), GOVERNANCE_REPORT_TIMEOUT_MS)),
      ])
    } catch (error) {
      context.host.logger.warn(`dsh-evolution-commands: tidy ${target} report write failed: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }
  const open = channel.open.bind(channel)
  const agent = context.invocation.agent as InvocationAgent
  void (async () => {
    try {
      const result = await withReviewContext({ reviewId: run.id, runId: run.id, reads: new Set<string>() }, async () => await open({
        parent: agent as never,
        label: `governance:${target}`,
        promptText: prompt,
        kind: 'governance',
        allow: [...allow],
        timeoutMs: 15 * 60 * 1000,
        signal: run.signal,
      }))
      if (result.kind === 'ok') {
        const dispose = channel.dispose?.(result.childId)
        if (dispose !== undefined) {
          await Promise.race([
            dispose.catch(() => { /* best-effort activation cleanup */ }),
            new Promise<void>(resolve => setTimeout(resolve, GOVERNANCE_DISPOSE_TIMEOUT_MS)),
          ])
        }
        const wrote = await writeReport('succeeded', result.turn.text)
        await runs.stage(run.id, 'settle', { done: 1, total: 1 })
        await runs.settle(run.id, { state: 'succeeded', ...(wrote ? { resultRef: reportPath } : {}) })
        return
      }
      const state = result.kind === 'aborted' ? 'cancelled' : 'failed'
      const failure = result.kind === 'aborted' ? 'cancelled' : result.reason
      const wrote = await writeReport(state, '', failure)
      await runs.settle(run.id, { state, ...(wrote ? { resultRef: reportPath } : {}), ...(failure === undefined ? {} : { failure }) })
    } catch (error) {
      const failure = error instanceof Error ? error.message : String(error)
      context.host.logger.warn(`dsh-evolution-commands: tidy ${target} failed: ${failure}`)
      const wrote = await writeReport('failed', '', failure)
      try {
        await runs.settle(run.id, { state: 'failed', ...(wrote ? { resultRef: reportPath } : {}), failure })
      } catch (settleError) {
        // The run index is already failing; a settle rejection here must
        // not become an unhandled rejection from this detached task.
        context.host.logger.warn(`dsh-evolution-commands: tidy ${target} settle failed: ${settleError instanceof Error ? settleError.message : String(settleError)}`)
      }
    }
  })()
  return context.ok(context.t('command.governanceStarted', { target, mode, dryRun: dryRun ? context.t('command.governanceDryRun') : '', runId: run.id, reportPath }))
}
