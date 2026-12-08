/**
 * The maintenance command group: `maintain`, `maintain status|report|handoff|cancel`.
 *
 * SYS-G12-MAINTAIN: the five subcommands and the scan body used to be inlined in
 * the command body's 452-line switch case, reaching into the registration
 * closure. This is the mechanical move (text and index contract unchanged):
 * every helper the run/report path needs lives beside its only caller, and the
 * command body now answers through the ONE handler table
 * (`handlers.ts` → `HOST_COMMAND_HANDLERS`).
 *
 * @module evolution-commands/src/host-commands/maintain-commands
 */
import { join, relative } from 'node:path'
import type { CommandResult } from '@deepseek-ai/dsh-evolution-platform/contract'
import { createUserMessage } from '@deepseek-ai/dsh-evolution-platform/values'
import { toolsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import {
  DEFAULT_SKILL_LIMITS,
  MAX_TIMER_DELAY_MS,
  appendEvolutionEvent,
  authorityFrom,
  clampedNumber,
  createSubagentChannel,
  eventsFile,
  evolutionHome,
  evolutionRoot,
  homeFenceFrom,
  isPresent,
  isUnknown,
  liveBool,
  mutationLockFrom,
  policyStageLimits,
  probeMtime,
  probeText,
  reportsCodec,
  reportsSweepLockTarget,
  sweepReports,
  transactIo,
  type DomainCodec,
  type EvolutionIoLike,
  type PolicyStageFields,
  type RunRecord,
  type RunRegistry,
} from '@deepseek-ai/dsh-evolution-core'
import { newSkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { buildEnrichment, buildMaintainFacts, enrichmentSnapshotOptions, readSnapshotsOrExplain, runMaintain, type MaintainPlanItem } from '@deepseek-ai/dsh-evolution-maintenance'
import { deliverHandoff, missingAgentResult } from './support.ts'
import type { CommandHandlerContext } from './handlers.ts'

/** What the maintain group reads from the command body. */
export interface MaintainCommandContext extends CommandHandlerContext {
  /** The run registry this row owns; absent until its injection settles. */
  readonly registry?: RunRegistry | undefined
}

/** The ids this group answers (the declaration table's maintain rows). */
export type MaintainCommandId = 'maintain' | 'maintain.status' | 'maintain.report' | 'maintain.cancel' | 'maintain.handoff'

/** One maintenance run's durable record — the body of its report JSON (0.19.0 / S2). */
interface MaintainReportRecord {
  runId: string
  verdict?: 'issues' | 'no_issues' | undefined
  recommendationCount?: number | undefined
  /** G1 (0.20.0): the validated plan entries — the machine-readable ledger behind the
   * rendered `text`. Optional: every report written before 0.20.0 lacks them. */
  items?: MaintainPlanItem[] | undefined
  /** Of `items`, how many need the operator's confirmation (derived by the producer). */
  needsHumanCount?: number | undefined
  /** Skill names the quality_low gate force-marked as needs_human. */
  forcedHuman?: string[] | undefined
  /** The plan's notes, carried alongside `items` so no reader infers them from entries. */
  notes?: string[] | undefined
  failure?: string | undefined
  startedAt: number
  endedAt: number
  text: string
}

/** How one run reads in `maintain status` output. */
function renderRunRecord(record: RunRecord): string {
  const seconds = Math.max(1, Math.round(((record.endedAt ?? Date.now()) - record.startedAt) / 1000))
  const parts = [`${record.id}  ${record.state}  ${seconds}s`]
  if (record.failure !== undefined) parts.push(`— ${record.failure}`)
  if (record.resultRef !== undefined) parts.push(`→ ${record.resultRef}`)
  return parts.join(' ')
}

/** Sentence F, ONE wording for the three id-less forms (design `10` cell 13): an index that could
 * not be read must never answer as "there is no recent run" (G2/0.20.0). */
function unreadableIndex(note: string | undefined, t: MaintainCommandContext['t']): string {
  return t('command.runIndexUnreadable', { note: note ?? t('common.reasonUnknown') })
}

/** The explicit-id twin of {@link unreadableIndex}, worded like `maintain status` so the four
 * readers cannot drift (review P1-1). */
function unreadableForId(id: string, note: string | undefined, t: MaintainCommandContext['t']): string {
  return t('command.runNotInHistory', { id, note: note ?? t('common.reasonUnknown') })
}

/** The reader-facing report path: the `.md` digest beside the run's `.json` result. */
function reportDigestPath(record: { id: string; resultRef?: string | undefined }): string {
  const base = record.resultRef ?? join(evolutionHome(), 'reports', `maintain-${record.id}.json`)
  return base.replace(/\.json$/, '.md')
}

/** The model-facing handoff message (G2/0.20.0): a POINTER to the report plus the
 * report-only protocol. ONE builder shared by `maintain handoff` and the settle-time
 * automatic handoff, so the two cannot drift. Missing counts are omitted, never guessed. */
function handoffPrompt(input: {
  runId: string
  reportPath: string
  verdict?: 'issues' | 'no_issues' | undefined
  recommendationCount?: number | undefined
  needsHumanCount?: number | undefined
}): string {
  const counts = [
    input.verdict === undefined ? undefined : `verdict=${input.verdict}`,
    input.recommendationCount === undefined ? undefined : `${input.recommendationCount} recommendations`,
    input.needsHumanCount === undefined ? undefined : `${input.needsHumanCount} of them need your user's confirmation`,
  ].filter((part): part is string => part !== undefined)
  const head = `[evolution maintain] The maintenance report for run ${input.runId} is ready: ${input.reportPath}`
  return [
    `${head}${counts.length === 0 ? '' : ` (${counts.join(', ')}; each item has a stable [n] id)`}.`,
    '',
    'This turn is REPORT-ONLY. Read the file, then tell your user what it found and what it proposes — one line',
    'per item: [n] | what would change | which skills | why (the finding) | undo | needs-your-confirmation?',
    'Lead with the items that need confirmation. Do NOT edit, restructure, archive or rename anything in this',
    'turn, and start no other skill work: your user must approve which items to carry out. When they reply by [n]',
    "ids, carry out ONLY the approved items, one at a time, and read each item's undo line before you touch",
    'anything; if an item has no undo line, treat it as irreversible and ask first. Apply every change through',
    'the skill-writing tool (skill_manage) — never edit SKILL.md or its support files with generic file tools:',
    'an out-of-band edit leaves no version in skill history and no audit record.',
  ].join('\n')
}

/**
 * Write one run's result to its ONE home: `<evolutionHome>/reports/maintain-<id>.json`
 * plus the `.md` digest, then sweep that window.
 *
 * A write failure does not fail the run — because the run has no result then, and
 * `maintain report <id>` says exactly that instead of pretending otherwise.
 * @param io - the evolution io seam.
 * @param record - the run's outcome, as persisted.
 * @param warn - warn channel for retention notes.
 * @returns the report path, or `undefined` when nothing could be written.
 */
async function writeMaintainReport(
  io: EvolutionIoLike,
  record: MaintainReportRecord,
  warn: (message: string) => void,
  evolutionHomePath: string,
  fence?: { run<T>(body: () => Promise<T>): Promise<T> } | undefined,
  store?: StoreReportsQuery | undefined,
): Promise<{ resultRef?: string; fileWritten: boolean }> {
  // The home is bound when the RUN starts (passed in, not read here): a run belongs to
  // the home it was started in, and a later home change must not misfile its report.
  const dir = join(evolutionHomePath, 'reports')
  const path = join(dir, `maintain-${record.runId}.json`)
  let written = true
  // K1-04: the settle-time readability probe is a FILE claim. A store-backed
  // report has no file at `path`, so probing it settled successful runs failed.
  let fileWritten = false
  const body = async (): Promise<void> => {
    try {
      const jsonKey = relative(evolutionHomePath, path).replace(/\\/g, '/')
      const mdKey = relative(evolutionHomePath, join(dir, `maintain-${record.runId}.md`)).replace(/\\/g, '/')
      const markdown = record.text.trim() === '' ? `Maintenance run ${record.runId}: ${record.failure ?? 'no plan'}\n` : record.text
      if (store?.transact !== undefined) {
        await store.transact('reports', reportsCodec, current => pruneMaintainReportsDomain({ ...current, [jsonKey]: JSON.stringify(record, null, 2), [mdKey]: markdown }))
      } else if (store?.command !== undefined) {
        await store.command({
          commandId: 'reports.rw',
          domains: ['reports'],
          change: current => ({
            reports: pruneMaintainReportsDomain({ ...(current.domains.reports ?? {}), [jsonKey]: JSON.stringify(record, null, 2), [mdKey]: markdown }),
          }),
        })
      } else {
        await io.writeText(path, JSON.stringify(record, null, 2))
        await io.writeText(join(dir, `maintain-${record.runId}.md`), record.text.trim() === '' ? `Maintenance run ${record.runId}: ${record.failure ?? 'no plan'}\n` : record.text)
        fileWritten = true
        // One sweep for every kind (core/reports.ts): the file window keeps its
        // existing retention; the v2 domain path is compacted separately.
        await transactIo(io, reportsSweepLockTarget(), async () => {
          await sweepReports({ io, dir, buckets: [{ prefix: 'maintain-', keep: 20 }], owner: 'evolution-commands', warn })
          // The lock target itself is never written — the task exists to hold the lock.
          return null
        })
      }
    } catch (error) {
      // The report is the run's ONE result home: a write failure is WARNED about and
      // the run then answers "no result" — it must not disappear silently (P2-3).
      written = false
      warn(`evolution-commands: could not write the report for run ${record.runId} (${error instanceof Error ? error.message : String(error)}) — that run will answer "no result"`)
    }
  }
  if (fence !== undefined) await fence.run(body)
  else await body()
  return { ...(written ? { resultRef: path } : {}), fileWritten }
}

/** The reports-domain port shape the run/read paths use (v2 activation). */
interface StoreReportsQuery {
  query(commandId: string, domains: readonly string[]): Promise<{ snapshot: { domains: { reports?: Record<string, string> } } }>
  read?<T>(domain: 'reports', codec: DomainCodec<T>): Promise<{ value: T }>
  transact?<T>(domain: 'reports', codec: DomainCodec<T>, change: (current: T) => T | Promise<T>): Promise<unknown>
  command?(request: {
    readonly commandId: string
    readonly domains: readonly string[]
    readonly change: (current: { readonly domains: { readonly reports?: Record<string, string> } }) => { readonly reports: Record<string, string> }
  }): Promise<unknown>
}

/** Three-state read of a run's result: present, missing, or unreadable (never collapsed). */
async function readRunReport(io: EvolutionIoLike, record: RunRecord, store: StoreReportsQuery | undefined, t: MaintainCommandContext['t']): Promise<{ kind: 'present'; text: string; report: Partial<MaintainReportRecord> } | { kind: 'missing' } | { kind: 'unknown'; reason: string }> {
  // A report is read from the home it was WRITTEN in (the registry record was created
  // in this process's home); the fallback path exists for a record without resultRef.
  const path = record.resultRef ?? join(evolutionHome(), 'reports', `maintain-${record.id}.json`)
  const probed = await probeText(io, path)
  if (isUnknown(probed)) return { kind: 'unknown', reason: probed.reason }
  let text: string | null = isPresent(probed) ? probed.value : null
  // v2: merge/reports writes live in the reports domain; the legacy file is gone.
  if (text === null && store !== undefined) {
    // The reports domain keys are `reports/<name>` relative to the evolution home.
    const rel = relative(evolutionHome(), path).replace(/\\/g, '/')
    if (rel !== '' && !rel.startsWith('..')) {
      try {
        if (store.read !== undefined) {
          const domain = await store.read('reports', reportsCodec)
          const mapped = domain.value[rel]
          if (mapped !== undefined) text = mapped
        } else {
          const snapshot = await store.query('merge', ['reports'])
          const mapped = snapshot.snapshot.domains.reports?.[rel]
          if (mapped !== undefined) text = mapped
        }
      } catch (error) {
        return { kind: 'unknown', reason: `the reports domain could not be read (${error instanceof Error ? error.message : String(error)})` }
      }
    }
  }
  if (text === null) return { kind: 'missing' }
  try {
    const parsed = JSON.parse(text) as Partial<MaintainReportRecord>
    const header = t('command.maintainReportHeader', {
      id: record.id,
      state: record.state,
      failure: record.failure === undefined ? '' : t('common.wrapParens', { value: record.failure }),
    })
    const body = typeof parsed.text === 'string' && parsed.text.trim() !== '' ? parsed.text : renderRunRecord(record)
    // The parsed record rides along so a caller that needs the ledger's counts (handoff)
    // never re-reads the same file — the read stays single-sourced (G2/0.20.0).
    return { kind: 'present', text: `${header}\n${body}`, report: parsed }
  } catch (error) {
    return { kind: 'unknown', reason: `the report is not JSON (${error instanceof Error ? error.message : String(error)})` }
  }
}

/**
 * Re-read the run index before answering a command (review P1-1).
 *
 * One DSH_HOME is shared by both planes, so a scan the OTHER process started is
 * only visible after a refresh — without it the in-flight guard, the cooldown and
 * `status <id>` would all describe this process's memory alone. A read FAILURE is
 * not "no runs": the caller decides what to say.
 * @param registry - this row's registry.
 * @returns whether the history could be read, and the note to surface when there is one.
 */
async function syncRuns(registry: RunRegistry): Promise<{ ok: boolean; note?: string }> {
  try {
    return await registry.load()
  } catch (error) {
    return { ok: false, note: `the run index could not be read (${error instanceof Error ? error.message : String(error)})` }
  }
}

/** The newest run of one kind this home knows — the default when a subcommand omits its id.
 * The registry view is newest-first and already carries the cross-plane rows. The index is a file
 * a user can hand-edit, so a row with a blank id is skipped rather than answered from. */
function newestRun(registry: RunRegistry, kind: 'maintain' | 'merge' | 'governance' = 'maintain'): RunRecord | undefined {
  return registry.runs(kind).find(record => record.id.trim() !== '')
}

/** Prune only maintain reports in the reports domain; other report prefixes are untouched. */
export function pruneMaintainReportsDomain(reports: Record<string, string>, keep = 20): Record<string, string> {
  const next = { ...reports }
  const jsonKeys = Object.keys(next).filter(key => /^reports\/maintain-[^/]+\.json$/.test(key))
  const endedAt = (key: string): number => {
    try { return Number((JSON.parse(next[key] ?? '{}') as { endedAt?: unknown }).endedAt ?? 0) } catch { return 0 }
  }
  const kept = new Set(jsonKeys.sort((a, b) => endedAt(b) - endedAt(a)).slice(0, Math.max(1, keep)).map(key => key.slice(0, -'.json'.length)))
  for (const key of Object.keys(next)) {
    const match = /^(reports\/maintain-[^/]+)\.(?:json|md)$/.exec(key)
    if (match !== null && !kept.has(match[1]!)) delete next[key]
  }
  return next
}

/** K1-06: report/cancel/handoff share the same six-state lookup
 * (registry → sync → wanted/current → unreadable vs missing). One helper keeps
 * the three-state wording identical across the three. */
async function locateMaintainRun(
  context: MaintainCommandContext,
  wanted: string | undefined,
  unavailableKey: 'command.ioUnavailable.maintainStatus' | 'command.ioUnavailable.maintainReport' | 'command.ioUnavailable.maintainCancel' | 'command.ioUnavailable.handoff',
): Promise<{ readonly registry: RunRegistry; readonly record: RunRecord; readonly wanted: string | undefined; readonly synced: { readonly ok: boolean; readonly note?: string } } | CommandResult> {
  const registry = context.registry
  if (!registry) return context.err(context.t(unavailableKey))
  const synced = await syncRuns(registry)
  // P1-1: never answer from a stale in-memory view when the home index is unreadable.
  if (wanted === undefined && !synced.ok) return context.err(unreadableIndex(synced.note, context.t))
  const record = wanted === undefined ? newestRun(registry) : registry.find(wanted)
  if (!record) {
    if (wanted !== undefined) {
      if (!synced.ok) return context.err(unreadableForId(wanted, synced.note, context.t))
      return context.err(context.t('command.runMissing', { id: wanted }))
    }
    return context.err(context.t('command.maintainNone'))
  }
  return { registry, record, wanted, synced }
}

/** `maintain status [<id>]` — one run's state line, or the in-flight/recent window. */
async function runStatus(context: MaintainCommandContext): Promise<CommandResult> {
  const wanted = context.args[0]
  if (wanted !== undefined) return await statusOfRun(context, wanted)
  const registry = context.registry
  if (!registry) return context.err(context.t('command.ioUnavailable.maintainStatus'))
  return await statusWindow(context, registry)
}

async function statusOfRun(context: MaintainCommandContext, wanted: string): Promise<CommandResult> {
  const located = await locateMaintainRun(context, wanted, 'command.ioUnavailable.maintainStatus')
  if ('kind' in located) return located
  const { record, synced } = located
  return context.ok(synced.ok ? renderRunRecord(record) : renderRunRecord(record) + context.t('command.maintainStatusIndexNote', { note: synced.note ?? context.t('common.reasonUnknown') }))
}

async function statusWindow(context: MaintainCommandContext, registry: RunRegistry): Promise<CommandResult> {
  const synced = await syncRuns(registry)
  if (!synced.ok) {
    // P2-1: "the history is unknown" and "there is no run" must not look alike.
    return context.err(context.t('command.maintainHistoryUnreadable', { note: synced.note ?? context.t('common.reasonUnknown') }))
  }
  const all = registry.runs()
  if (all.length === 0) return context.ok(context.t('command.maintainNone'))
  const live = all.filter(record => record.state === 'running')
  const recent = all.filter(record => record.state !== 'running').slice(0, 5)
  return context.ok([
    live.length === 0 ? context.t('command.maintainInFlightNone') : context.t('command.maintainInFlight', { lines: live.map(renderRunRecord).join('\n') }),
    recent.length === 0 ? '' : context.t('command.maintainRecent', { lines: recent.map(renderRunRecord).join('\n') }),
  ].filter(part => part !== '').join('\n'))
}

/** `maintain report [<id>]` — the persisted report's rendered body. */
async function runReport(context: MaintainCommandContext): Promise<CommandResult> {
  const wanted = context.args[0]
  const located = await locateMaintainRun(context, wanted, 'command.ioUnavailable.maintainReport')
  if ('kind' in located) return located
  const { record } = located
  // Review P1-1: for the id-less form an unreadable index WINS over the in-memory view —
  // a stale record the process still holds must not answer as if the home were readable
  // (the posture `maintain status` already takes at its list branch).
  if (wanted === undefined && record.state === 'running') {
    return context.err(context.t('command.maintainLatestRunning', { id: record.id }))
  }
  const ioRegistry = context.ctx?.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
  if (!ioRegistry) return context.err(context.t('command.ioUnavailable.maintainReport'))
  const probed = await readRunReport(ioRegistry.provider(), record, context.ctx?.get('evolutionStore') as StoreReportsQuery | undefined, context.t)
  // "no result" and "an unreadable result" must not look alike (the
  // three-state rule the rest of the family follows).
  if (probed.kind === 'missing') {
    return context.err(context.t('command.maintainNoResult', { id: record.id, state: record.state, failure: record.failure === undefined ? '' : context.t('common.wrapParens', { value: record.failure }) }))
  }
  if (probed.kind === 'unknown') return context.err(context.t('command.maintainReportUnreadable', { id: record.id, reason: probed.reason }))
  return context.ok(probed.text)
}

/** `maintain cancel [<id>]` — cancel the ONE run this process owns. */
async function runCancel(context: MaintainCommandContext): Promise<CommandResult> {
  const wanted = context.args[0]
  const located = await locateMaintainRun(context, wanted, 'command.ioUnavailable.maintainCancel')
  if ('kind' in located) return located
  const { registry, record } = located
  // Omitting the id only ever cancels the ONE run this process is running: the
  // registry's owned-only cancel below refuses anything else, and the refusal is
  // worded for the id-less case with a pointer to the explicit form (G2/0.20.0).
  const idlessHint = wanted === undefined ? context.t('command.maintainCancelIdlessHint') : ''
  // ONE cancel call (review P1-1): a run another process owns cannot be stopped
  // from here, and a terminal one has nothing to cancel — the two answers differ.
  if (!registry.cancel(record.id)) {
    if (record.state === 'running') {
      // Review P2-4: an explicit id cannot cancel a foreign run either, so the id-less
      // hint pointed at a dead end here; the terminal branch below keeps it.
      return context.err(context.t('command.maintainCancelForeign', { id: record.id }))
    }
    return context.err(context.t('command.maintainCancelTerminal', { id: record.id, state: record.state, hint: idlessHint }))
  }
  return context.ok(context.t('command.maintainCancelled', { id: record.id }))
}

/** `maintain handoff [<id>]` — deliver the report pointer into the session. */
async function runHandoff(context: MaintainCommandContext): Promise<CommandResult> {
  const wanted = context.args[0]
  const located = await locateMaintainRun(context, wanted, 'command.ioUnavailable.handoff')
  if ('kind' in located) return located
  const { record } = located
  if (wanted === undefined && record.state === 'running') {
    return context.err(context.t('command.maintainLatestRunning', { id: record.id }))
  }
  const ioRegistry = context.ctx?.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
  if (!ioRegistry) return context.err(context.t('command.ioUnavailable.handoff'))
  const probed = await readRunReport(ioRegistry.provider(), record, context.ctx?.get('evolutionStore') as StoreReportsQuery | undefined, context.t)
  if (probed.kind === 'missing') {
    return context.err(context.t('command.maintainNoResult', { id: record.id, state: record.state, failure: record.failure === undefined ? '' : context.t('common.wrapParens', { value: record.failure }) }))
  }
  if (probed.kind === 'unknown') return context.err(context.t('command.maintainReportUnreadable', { id: record.id, reason: probed.reason }))
  // Deliver ONLY a pointer plus the report-only protocol: the report file stays
  // the one result home, and the injected text stays small (G2/0.20.0).
  const missing = missingAgentResult(context.invocation.agent, 'handoff', context.err, context.hostError)
  if (missing) return missing
  const message = createUserMessage({
    content: [{
      type: 'text',
      text: handoffPrompt({
        runId: record.id,
        reportPath: reportDigestPath(record),
        verdict: probed.report.verdict,
        recommendationCount: probed.report.recommendationCount,
        needsHumanCount: probed.report.needsHumanCount,
      }),
    }],
    source: { kind: 'evolution-commands', form: 'notice', summary: 'maintenance report handoff' },
  })
  // N13b: deliverHandoff calls the waking primitive ON the receiver; a host that
  // exposes neither primitive is a documented E-305, never a silent no-op.
  const woke = deliverHandoff(context.invocation.agent as { followup?: unknown; inject?: unknown }, message)
  if (woke === undefined) return context.err(context.hostError('e-305-the-invocation-agent-exposes', { a1: 'this maintenance handoff' }))
  return context.ok(woke
    ? context.t('command.maintainHandoffDelivered', { id: record.id, report: reportDigestPath(record) })
    : context.t('command.maintainHandoffQueued', { id: record.id }))
}

/** `maintain --facts` — the 0-token deterministic preview. */
async function runFacts(context: MaintainCommandContext): Promise<CommandResult> {
  // 0-token deterministic preview (011 §12-1 v12): facts block only,
  // no subagent call, no cooldown (the cooldown guards LLM calls).
  // PLAN S5.4 (2026-09-16, audit P2-22): the preview skipped the M-02
  // failure discrimination `runMaintain` runs (evolution-maintenance
  // orchestrate.ts), so a misconfigured or wholly unreadable root
  // rendered a CLEAN facts block and returned success while the full
  // scan reported an error. Collect the same read-failure evidence,
  // run the same rootExists probe (wired exactly like the scan
  // runtime's, including the v30 LIST-02 empty-root rule), and give
  // orchestrate's three-cause conclusion — the preview must never
  // disagree with the scan it previews.
  const ioRegistry = context.ctx?.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
  if (!ioRegistry) return context.err(context.t('command.ioUnavailable.facts'))
  const policy = (context.ctx?.get('evolutionPolicy') as { get?(): PolicyStageFields } | undefined)?.get?.()
  const mutationLock = mutationLockFrom(context.host)
  const library = newSkillLibrary({ authority: authorityFrom({ origin: 'foreground' }), config: { root: context.skillsRoot }, io: ioRegistry.provider(), ctx: context.host, ...(mutationLock === undefined ? {} : { mutationLock }), limits: { ...DEFAULT_SKILL_LIMITS, ...policyStageLimits(policy) } })
  const enrichment = await buildEnrichment(context.host, library)
  const provider = ioRegistry.provider()
  const read = await readSnapshotsOrExplain(library, {
    snapshotOptions: enrichmentSnapshotOptions(enrichment),
    // V27 M-02 evidence, same sink as runMaintain's onReadError.
    onReadError: (name, error) => {
      context.host.logger.warn(`evolution-maintenance: skipping unreadable skill "${name}": ${error instanceof Error ? error.message : String(error)}`)
    },
    ...(context.skillsRoot === '' ? {} : { rootExists: async () => await provider.exists(context.skillsRoot), skillRoot: context.skillsRoot }),
  })
  if (!read.ok && read.cause === 'read-failures') {
    const names = read.readFailures.slice(0, 10).join(', ') + (read.readFailures.length > 10 ? ', …' : '')
    return context.err(context.t('command.maintainFactsReadFailures', { count: read.readFailures.length, names }))
  }
  if (!read.ok) return context.err(context.t('command.maintainFactsRootMissing', { root: read.root ?? context.skillsRoot }))
  if (read.snapshots.length === 0) return context.ok(context.t('command.maintainFactsEmpty'))
  const { facts } = buildMaintainFacts(read.snapshots, enrichment.usageObservedValue, undefined)
  return context.ok(context.t('command.maintainFactsPreview', { facts }))
}

/** `maintain [--timeout=<ms>]` — start one detached maintenance scan. */
async function runScan(context: MaintainCommandContext): Promise<CommandResult> {
  // User-command maintenance RUN (design 011; async since 0.19.0 / S2).
  // Deterministic facts + one-shot subagent → a validated plan that is
  // PERSISTED as this run's report; the command only points at it. No
  // writes to the skill tree, no auto execution, fail-closed when a
  // dependency is missing. `--timeout <ms>` overrides the deadline for
  // THIS run — no file edit, no restart.
  const timeoutFlag = context.command.flags.get('timeout')
  const runTimeoutMs = typeof timeoutFlag === 'string' ? Number(timeoutFlag) : (context.config.maintainTimeoutMs ?? 600_000)
  // V6-29 (0.3.36): AbortSignal.timeout throws a RangeError above 2^32-1
  // — reject the domain explicitly instead of surfacing the platform
  // error from a `--timeout` typo.
  // P2-10 (v19): the real ceiling is 2^31-1. Node accepts [2^31, 2^32-1]
  // without throwing, warns, and silently sets 1ms — a "legal" value
  // that aborts the scan immediately. V27 G2.4: the messages interpolate
  // MAX_TIMER_DELAY_MS, so the number has ONE definition (constants.ts).
  if (!Number.isSafeInteger(runTimeoutMs) || runTimeoutMs <= 0 || runTimeoutMs > MAX_TIMER_DELAY_MS) {
    // P2-20 (F3, v11): name the ACTUAL source — a bad config value used
    // to be reported as a `--timeout` CLI typo and permanently
    // deadlock maintain (the user had no CLI flag to fix).
    return context.err(timeoutFlag !== undefined
      ? context.t('command.maintainTimeoutFlagInvalid', { max: MAX_TIMER_DELAY_MS })
      : context.t('command.maintainTimeoutConfigInvalid', { max: MAX_TIMER_DELAY_MS }))
  }
  const registry = context.registry
  if (!registry) return context.err(context.t('command.ioUnavailable.maintain'))
  // Review P1-1: one DSH_HOME, two planes — re-read the index so the in-flight
  // guard and the cooldown cover a scan the OTHER plane started. A read failure
  // is not "no runs": the guard proceeds fail-open and says so out loud.
  const synced = await syncRuns(registry)
  if (!synced.ok) context.host.logger.warn(`evolution-commands: ${synced.note ?? 'run index unreadable'} — the in-flight guard cannot see other processes' runs`)
  else if (synced.note !== undefined) context.host.logger.warn(`evolution-commands: ${synced.note}`)
  const ioRegistry = context.ctx?.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
  if (!ioRegistry) return context.err(context.t('command.ioUnavailable.maintain'))
  // W5 G3-S4: the channel owns the capability probe/restricted preset/timeout-dispose; a
  // missing capability surfaces as an explicit unavailable outcome (settled failed with the
  // E-323 reason) instead of a command-level pre-check duplicating the probe.
  const channel = createSubagentChannel(context.host)
  // 0.19.0 (S2): the registry IS the concurrency guard — one owner for
  // "is a scan running" and "when did the last one settle", instead of the
  // three module globals that also lost the answer on a restart.
  const running = registry.inFlight()
  if (running) {
    const elapsed = Math.max(1, Math.round((Date.now() - running.startedAt) / 1000))
    // V10-08 (F-04): a refused scan is NOT a successful scan — the
    // rejection returns kind:'error' so a consumer can distinguish
    // "ran" from "refused" by the result type instead of matching prose.
    return context.err(context.t('command.maintainRunningRefusal', { id: running.id, elapsed }))
  }
  // V8-07 (0.3.47): the cooldown joins the clampedNumber family — a
  // NaN used to disable the cooldown silently (`NaN > 0` is false,
  // exactly the repeated-model-call case this guards) and ±Infinity
  // made every resubmission cooldown-blocked forever.
  const cooldownMs = clampedNumber(context.config.maintainCooldownMs, 30_000, { min: 0 })
  const lastSettled = registry.lastSettledAt()
  const sinceLast = lastSettled === undefined ? Number.POSITIVE_INFINITY : Date.now() - lastSettled
  if (cooldownMs > 0 && sinceLast < cooldownMs) {
    const remaining = Math.ceil((cooldownMs - sinceLast) / 1000)
    // V10-08 (F-04): same contract as the in-flight refusal above.
    // P3-21 (v14): the newest TERMINAL run is named from the registry, so a
    // failed first scan no longer prints an empty id.
    // The registry tracks ONE kind today (RunKind = 'maintain'), so the kind
    // filter would be a comparison the type system already knows is true;
    // re-add it when a second kind arrives.
    const latest = registry.runs().find(record => record.state !== 'running')
    return context.err(context.t('command.maintainCooldown', { remaining, latest: latest === undefined ? '' : context.t('command.maintainCooldownLatest', { id: latest.id }) }))
  }
  // Bind the run's home ONCE, here: the report and the event are written
  // after the scan settles, and they must land in the home this run started
  // in (a DSH_HOME change in between used to misfile them — found by stressing
  // the event-count fixture, where the two events carried different runIds).
  const runHome = evolutionHome()
  const runRoot = evolutionRoot()
  // Captured when the run STARTS, like the home above: the automatic handoff (G2)
  // fires long after this command returned, and it must wake the session that
  // started the scan — not whatever the environment looks like by then.
  const runAgent = context.invocation.agent as { followup?: unknown; inject?: unknown } | undefined
  const handle = await registry.begin('maintain')
  // Detached on purpose. The command answers with a POINTER while the scan
  // keeps working: its lifetime is the handle's, and what stops it is
  // `cancel <id>` or this plugin's dispose — NOT the requesting invocation.
  // Measured: the desktop shell ends a request at ~305 s, which used to
  // abort a scan that was still working (and the family's own 600 s budget
  // could never fire first).
  void (async (): Promise<void> => {
    try {
      const policy = (context.ctx?.get('evolutionPolicy') as { get?(): PolicyStageFields } | undefined)?.get?.()
      const mutationLock = mutationLockFrom(context.host)
      const library = newSkillLibrary({ authority: authorityFrom({ origin: 'foreground' }), config: { root: context.skillsRoot }, io: ioRegistry.provider(), ctx: context.host, ...(mutationLock === undefined ? {} : { mutationLock }), limits: { ...DEFAULT_SKILL_LIMITS, ...policyStageLimits(policy) } })
      const enrichment = await buildEnrichment(context.host, library)
      const outcome = await runMaintain(
        {
          library,
          channel,
          parent: context.invocation.agent,
          // E-55 (0.3.18): same-source model routing — the maintain subagent
          // reads evolutionPolicy.get().curatorModel exactly like the curator.
          // F-02: the tools registry rides along as a soft probe so
          // the orchestrator can degrade the subagent toolFilter when the
          // host bundle's maintenance_probe row is not mounted.
          evolutionPolicy: { get: () => (context.ctx?.get('evolutionPolicy') as { get(): { curatorModel?: string | undefined } } | undefined)?.get() },
          tools: { get: (name: string) => toolsPort(context.host)?.get(name) },
          logger: { warn: (message: string) => { context.host.logger.warn(message) } },
          // V27 M-02: the io seam lists a missing directory as empty, so
          // the orchestrator needs this probe to tell a misconfigured root
          // (an unexpanded `~`, a typo) from a genuinely empty library.
          // v30 LIST-02: the probe runs ONLY when the operator CONFIGURED
          // a root — `exists('')` is ENOENT, which would report every default
          // deployment's empty library as "the root does not exist".
          rootExists: context.skillsRoot === '' ? undefined : () => ioRegistry.provider().exists(context.skillsRoot),
          skillRoot: context.skillsRoot,
        },
        {
          timeoutMs: runTimeoutMs,
          // 0.19.0 (S2): the run's OWN cancellation replaces
          // `invocation.signal` (E-6/v18) — a request that ends must not
          // end work that was started to outlive it.
          signal: handle.signal,
          // ONE id: the registry record, the persisted event and the
          // report file all name this run.
          runId: handle.id,
          // T3-02/A30: one object instead of a closure per field — the scan,
          // the preview and the probe read the SAME enrichment.
          enrichment: () => enrichment,
        },
      )
      const endedAt = Date.now()
      const writtenReport = await writeMaintainReport(ioRegistry.provider(), {
        runId: handle.id,
        ...(outcome.ok
          ? {
            verdict: outcome.verdict,
            recommendationCount: outcome.recommendationCount,
            // G1 (0.20.0): the ledger rides into the report verbatim; the count comes
            // from the producer so no reader re-derives "which need confirmation".
            items: outcome.items,
            notes: outcome.notes,
            forcedHuman: outcome.forcedHuman,
            needsHumanCount: outcome.needsHumanCount,
          }
          : {}),
        ...(outcome.ok ? {} : { failure: handle.signal.aborted ? 'cancelled: the scan was stopped before it settled' : (outcome.error ?? 'Maintenance scan failed.') }),
        startedAt: handle.startedAt,
        endedAt,
        text: outcome.text ?? '',
      }, (message) => { context.host.logger.warn(message) }, runHome, homeFenceFrom(context.host), context.ctx?.get('evolutionStore') as StoreReportsQuery | undefined)
      const resultRef = writtenReport.resultRef
      // W5 G3-S4: a settle that names a resultRef must be readable NOW — otherwise the
      // terminal record points at a file a reader/replay cannot open (write/io race).
      // K1-04: only a FILE-backed report can be probed at `resultRef`; a store-backed
      // one has no file there and the old condition settled successful runs failed.
      if (resultRef !== undefined && writtenReport.fileWritten) {
        const readable = isPresent(await probeMtime(ioRegistry.provider(), resultRef))
        if (!readable) {
          await registry.settle(handle.id, {
            state: 'failed',
            failure: 'the maintain report file is missing at settle time (write/io race) — the scan result was not persisted.',
          })
          return
        }
      }
      const state = outcome.ok ? 'succeeded' : (handle.signal.aborted ? 'cancelled' : 'failed')
      await registry.settle(handle.id, {
        state,
        ...(resultRef === undefined ? {} : { resultRef }),
        ...(outcome.ok ? {} : { failure: handle.signal.aborted ? 'cancelled: the scan was stopped before it settled' : (outcome.error ?? 'Maintenance scan failed.') }),
      })
      if (outcome.ok) {
        void appendEvolutionEvent(ioRegistry.provider(), eventsFile(runRoot), {
          type: 'maintain',
          source: 'manual',
          runId: handle.id,
          verdict: outcome.verdict,
          // V10-09 (F-05): the count comes from the structured outcome
          // field (validated plan length) — the rendered text is display-only.
          recommendations: outcome.recommendationCount,
        }).catch((error: unknown) => {
          context.host.logger.warn(`evolution-commands: failed to record maintain event: ${String(error)}`)
        })
        // G2 (0.20.0): the automatic handoff is opt-in (maintainHandoffOnSettle,
        // default false) and reuses the SAME prompt builder as `maintain handoff`
        // so the two can never drift. The receiver was captured when the run
        // STARTED; a delivery failure only warns — the run's terminal state and
        // its report are already committed above.
        if (liveBool(context.config.maintainHandoffOnSettle) && resultRef !== undefined && runAgent !== undefined) {
          try {
            const autoMessage = createUserMessage({
              content: [{
                type: 'text',
                text: handoffPrompt({
                  runId: handle.id,
                  reportPath: reportDigestPath({ id: handle.id, resultRef }),
                  verdict: outcome.verdict,
                  recommendationCount: outcome.recommendationCount,
                  needsHumanCount: outcome.needsHumanCount,
                }),
              }],
              source: { kind: 'evolution-commands', form: 'notice', summary: 'maintenance report handoff (auto)' },
            })
            const woke = deliverHandoff(runAgent, autoMessage)
            // Review P2-2: a receiver with neither primitive is NOT a silent case — the
            // run and its report are committed, but nobody was told the model was never
            // handed the pointer, so the operator has to see it.
            if (woke === undefined) {
              context.host.logger.warn(`evolution-commands: the automatic report handoff for run ${handle.id} could not be delivered — this host exposes neither followup nor inject; the report is at ${reportDigestPath({ id: handle.id, resultRef })}`)
            }
          } catch (error) {
            context.host.logger.warn(`evolution-commands: automatic report handoff failed (${String(error)})`)
          }
        }
      } else {
        context.host.logger.warn(`evolution-commands: maintenance run ${handle.id} produced no plan (${outcome.error ?? context.t('common.reasonUnknown')})`)
      }
    } catch (error) {
      // A throw is a settled run, not a stuck one: the registry gets the
      // failure and the operator can read it back after a restart.
      const aborted = handle.signal.aborted
      const failure = aborted
        ? 'cancelled: the scan was stopped before it settled'
        : `Maintenance scan failed: ${error instanceof Error ? error.message : String(error)}`
      try {
        await registry.settle(handle.id, { state: aborted ? 'cancelled' : 'failed', failure })
      } catch (settleError) {
        context.host.logger.warn(`evolution-commands: maintenance run ${handle.id} settle failed: ${settleError instanceof Error ? settleError.message : String(settleError)}`)
      }
      context.host.logger.warn(`evolution-commands: maintenance run ${handle.id} threw (${failure})`)
    }
  })()
  return context.ok(context.t('command.maintainStarted', { id: handle.id }))
}

/**
 * Answer one maintain id. The five ids share the run lookup and the report
 * reader; the branch is selected by the resolved DECLARATION id, never by
 * re-parsing the raw line (SYS-G12-PARSER).
 * @param id - the `maintain.*` declaration id, or `maintain` for the bare form.
 * @param context - the command body's live views.
 * @returns the command result.
 */
export async function runMaintainCommand(id: MaintainCommandId, context: MaintainCommandContext): Promise<CommandResult> {
  if (id === 'maintain.status') return runStatus(context)
  if (id === 'maintain.report') return runReport(context)
  if (id === 'maintain.handoff') return runHandoff(context)
  if (id === 'maintain.cancel') return runCancel(context)
  // Bare `maintain`: `--facts` is the preview; any stray positional keeps the
  // old "unknown maintain arguments" answer (the declaration's arity is open,
  // so the body is the one place that can reject a stray word).
  if (context.command.flags.get('facts') === true && context.args.length === 0) return runFacts(context)
  if (context.args.length > 0) return context.err(context.t('command.maintainUnknownArgs', { input: context.input }))
  return runScan(context)
}