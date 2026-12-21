/**
 * One curator pass body, split out of `curator/service.ts` to respect the file/function budgets:
 * quality write-back → archive/consolidate TxPlans (apply or propose by the shared approval gate)
 * → suppressed bookkeeping → `curator.report` artifact + `curator.action` run event +
 * `curator.state`/`curator.suppressed` meta in one B tx. Every content change is a validated
 * kernel plan; this module never writes files or SQL.
 */
import { isEvolutionError } from '../../shared/errors.ts'
import type { Actor, EventDraft, TxPlan } from '../../kernel/plan.ts'
import type { DomainHost } from '../policy/ports.ts'
import { ArchiveService, type PlanArchiveInput } from '../skills/archive-service.ts'
import { isSkillName } from '../skills/skill-identity.ts'
import type { WriteOrigin } from '../skills/plan-common.ts'
import { SUPPRESSED_META_KEY } from '../skills/usage-model.ts'
import { writeQualityScores, type QualityScore } from '../review/quality.ts'
import { buildConsolidateTxPlan } from './consolidate.ts'
import {
  curatorArtifactId, curatorResultRef, emptyCuratorState, normalizeCuratorState, type CuratorArchivedEntry, type CuratorConsolidatedEntry, type CuratorFailedEntry,
  type CuratorNominations, type CuratorReport, type CuratorStateRecord,
} from './report.ts'
import type { CuratorScan } from './service.ts'

export interface CuratorPassInput {
  host: DomainHost
  archive: ArchiveService
  actor: Actor
  origin: WriteOrigin
  dryRun: boolean
  runId: string
  startedAt: number
  scan: CuratorScan
  archiveCandidates: readonly string[]
  nominations: CuratorNominations
  llm?: CuratorReport['llm'] | undefined
  persisted: CuratorStateRecord
  now: () => number
  assertLease?: () => Promise<void>
}

export interface CuratorPassResult {
  archived: CuratorArchivedEntry[]
  pending: CuratorArchivedEntry[]
  consolidated: CuratorConsolidatedEntry[]
  failed: CuratorFailedEntry[]
  report: CuratorReport
  reportId: string
  resultRef: string
  wroteState: boolean
  scanWarnings: string[]
}

function errorReason(error: unknown): { reason: string } {
  if (isEvolutionError(error)) {
    const detail = error.params.reason ?? error.params.skillId ?? error.params.path
    return { reason: `${error.code}${detail === undefined ? '' : `: ${String(detail)}`}` }
  }
  return { reason: error instanceof Error ? error.message : String(error) }
}

/** `TxPlan` with one `curator.action` audit event appended (archive plans keep their `skill.changed`). */
function withCuratorAction(plan: TxPlan, payload: Record<string, unknown>): TxPlan {
  const event: EventDraft = { type: 'curator.action', payload }
  if (plan.events.length >= 63) return plan
  return { ...plan, events: [...plan.events, event] }
}

type SettleOutcome = { kind: 'applied'; txId: string } | { kind: 'pending'; proposalId: string }

async function settlePlan(host: DomainHost, plan: TxPlan, runId: string): Promise<SettleOutcome> {
  const stamped: TxPlan = { ...plan, meta: { ...(plan.meta ?? {}), editRound: { kind: 'run', source: 'curator', runId } } }
  if (stamped.policy.requiresApproval) {
    const proposal = await host.home.propose(stamped)
    return { kind: 'pending', proposalId: proposal.proposalId }
  }
  const receipt = await host.home.apply(stamped, { runId })
  return { kind: 'applied', txId: receipt.txId }
}

function archiveDirOf(plan: TxPlan): string {
  const raw = plan.meta?.archive
  if (typeof raw !== 'object' || raw === null) return ''
  const dir = (raw as { archiveDir?: unknown }).archiveDir
  return typeof dir === 'string' ? dir : ''
}

async function runArchivePhase(input: CuratorPassInput, archived: CuratorArchivedEntry[], pending: CuratorArchivedEntry[], failed: CuratorFailedEntry[]): Promise<void> {
  const { host, archive, actor, origin, scan } = input
  for (const name of input.archiveCandidates) {
    if (!isSkillName(name)) continue
    const transition = scan.transitions.transitions.find((item) => item.name === name && item.to === 'archived')
    const reason = transition?.reason ?? 'nominated for archive by curator review'
    const allowBundled = scan.settings.pruneBuiltins && scan.bundledNames.includes(name)
    const archiveInput: PlanArchiveInput = { actor, origin, skillId: name, reason, ...(allowBundled ? { allowBundled: true } : {}) }
    try {
      const build = archive.planArchive(archiveInput)
      if (build.plan === undefined) {
        failed.push({ name, reason: build.message })
        continue
      }
      const archiveDir = archiveDirOf(build.plan)
      const plan = withCuratorAction(build.plan, { action: 'archive', skillId: name, reason, ...(archiveDir === '' ? {} : { archiveDir }) })
      await input.assertLease?.()
      const outcome = await settlePlan(host, plan, input.runId)
      if (outcome.kind === 'pending') pending.push({ name, reason, ...(archiveDir === '' ? {} : { archiveDir }), proposalId: outcome.proposalId })
      else archived.push({ name, reason, ...(archiveDir === '' ? {} : { archiveDir }), txId: outcome.txId })
    } catch (error) {
      failed.push({ name, reason: errorReason(error).reason })
    }
  }
}

async function runConsolidatePhase(input: CuratorPassInput, consolidated: CuratorConsolidatedEntry[], pending: CuratorArchivedEntry[], failed: CuratorFailedEntry[]): Promise<void> {
  const { host, actor, origin, scan } = input
  for (const nomination of input.nominations.consolidations) {
    const from = nomination.from
    const into = nomination.into
    const mode = nomination.mode ?? 'append'
    const allowBundled = scan.settings.pruneBuiltins && scan.bundledNames.includes(from) && actor.type === 'system'
    const built = buildConsolidateTxPlan(host, { target: into, sources: [from], mode, actor, origin, allowBundled })
    if (!built.ok) {
      failed.push({ name: from, reason: `${built.code}: ${built.message}` })
      continue
    }
    try {
      await input.assertLease?.()
      const outcome = await settlePlan(host, built.plan, input.runId)
      if (outcome.kind === 'pending') {
        consolidated.push({ from, into, mode, proposalId: outcome.proposalId })
        pending.push({ name: from, reason: `consolidate into ${into}`, proposalId: outcome.proposalId })
      } else {
        consolidated.push({ from, into, mode, txId: outcome.txId })
      }
    } catch (error) {
      failed.push({ name: from, reason: errorReason(error).reason })
    }
  }
}

function summaryOf(report: Pick<CuratorReport, 'dryRun' | 'staleCandidates' | 'archived' | 'pending' | 'consolidated' | 'failed'>): string {
  return `${report.dryRun ? 'dry-run' : 'run'}: stale:${report.staleCandidates.length} archived:${report.archived.length} pending:${report.pending.length} consolidated:${report.consolidated.length} failed:${report.failed.length}`
}

/** Write the report artifact + run event (+ state/suppressed meta unless dry-run) in one B tx. */
async function persistPassReport(input: CuratorPassInput, report: CuratorReport, userState: CuratorStateRecord, suppressedAfter: ReadonlySet<string>, suppressedChanged: boolean): Promise<boolean> {
  const { host, actor, runId, dryRun } = input
  const reportText = JSON.stringify(report)
  const event: EventDraft = {
    type: 'curator.action',
    payload: {
      action: 'run',
      runId,
      dryRun,
      stale: report.staleCandidates.length,
      archived: report.archived.map((item) => item.name).slice(0, 64),
      pending: report.pending.map((item) => item.name).slice(0, 64),
      consolidated: report.consolidated.map((item) => `${item.from}->${item.into}`).slice(0, 64),
      failed: report.failed.length,
      reportId: report.reportArtifactId,
      reportArtifactId: report.reportArtifactId,
      resultRef: report.resultRef,
    },
  }
  const artifact = { id: report.reportArtifactId, kind: 'curator.report', content: { text: reportText } }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await input.assertLease?.()
    const prev = host.home.read((reader) => ({ state: reader.getMeta('curator.state'), suppressed: reader.getMeta(SUPPRESSED_META_KEY) }))
    let latest: CuratorStateRecord
    try { latest = prev.state === null ? emptyCuratorState() : normalizeCuratorState(JSON.parse(prev.state)) } catch { latest = emptyCuratorState() }
    const merged: CuratorStateRecord = {
      ...latest,
      ...(dryRun ? {} : { lastRunAt: userState.lastRunAt, runCount: latest.runCount + 1, lastSummary: userState.lastSummary }),
      ...(userState.reportRunId === undefined ? {} : { reportRunId: userState.reportRunId }),
      ...(userState.reportArtifactId === undefined ? {} : { reportArtifactId: userState.reportArtifactId }),
    }
    const meta = [
      ...(dryRun ? [] : [{ key: 'curator.state', value: JSON.stringify(merged), expect: prev.state }]),
      ...(suppressedChanged && !dryRun ? [{ key: SUPPRESSED_META_KEY, value: JSON.stringify({ version: 1, names: [...suppressedAfter].sort() }), expect: prev.suppressed }] : []),
    ]
    try {
      await host.home.state({ kind: 'curator.state', actor, runId, artifacts: [artifact], events: [event], meta })
      return true
    } catch (error) {
      if (isEvolutionError(error) && error.code === 'STALE' && attempt < 2) continue
      if (isEvolutionError(error) && error.code === 'STALE') {
        // A concurrent state write won: keep the audit artifact/event without clobbering meta.
        await host.home.state({ kind: 'curator.state', actor, runId, artifacts: [artifact], events: [event] })
        return true
      }
      throw error
    }
  }
  throw new Error('curator report persist retry exhausted')
}

/**
 * Execute one pass body over an already-claimed run: quality write-back, archive/consolidate
 * plans, suppressed bookkeeping, report artifact/event/state. Returns the report and per-skill
 * outcomes; throws only when the report write itself fails (the caller then finishes the run failed).
 */
export async function runCuratorPass(input: CuratorPassInput): Promise<CuratorPassResult> {
  const { host, actor, dryRun, scan, runId, now } = input
  const scanWarnings: string[] = []
  const archived: CuratorArchivedEntry[] = []
  const pending: CuratorArchivedEntry[] = []
  const consolidated: CuratorConsolidatedEntry[] = []
  const failed: CuratorFailedEntry[] = []
  if (!dryRun) {
    try {
      const scores = new Map<string, QualityScore>()
      for (const entry of scan.quality) scores.set(entry.skillId, { score: entry.score, factors: entry.factors, warn: entry.warn })
      if (scores.size > 0) await writeQualityScores(host.home, scores, { actor, nowMs: scan.at })
    } catch (error) {
      scanWarnings.push(`quality write-back failed: ${errorReason(error).reason}`)
    }
    await runArchivePhase(input, archived, pending, failed)
    await runConsolidatePhase(input, consolidated, pending, failed)
  }
  const suppressedBefore = new Set(scan.suppressed)
  const suppressedAfter = new Set(scan.suppressed)
  if (scan.settings.pruneBuiltins) {
    for (const entry of [...archived, ...pending]) if (scan.bundledNames.includes(entry.name)) suppressedAfter.add(entry.name)
  }
  const suppressedChanged = suppressedAfter.size !== suppressedBefore.size
  const reportId = curatorArtifactId(runId)
  const resultRef = curatorResultRef(runId)
  const finishedAt = now()
  const report: CuratorReport = {
    schemaVersion: 1,
    runId,
    startedAt: input.startedAt,
    finishedAt,
    dryRun,
    staleCandidates: [...scan.staleCandidates],
    markStale: [...scan.staleCandidates],
    archiveCandidates: [...input.archiveCandidates],
    llmNominations: [...input.nominations.prunings],
    archived: [...archived],
    pending: [...pending],
    failed: [...failed],
    consolidated: [...consolidated],
    wouldReactivate: [...scan.wouldReactivate],
    suppressed: [...suppressedAfter].sort(),
    llmReviewEnabled: scan.settings.llmReview,
    ...(input.llm === undefined ? {} : { llm: input.llm }),
    ...(scanWarnings.length === 0 ? {} : { scanWarnings }),
    reportArtifactId: reportId,
    resultRef,
  }
  const userState: CuratorStateRecord = {
    ...input.persisted,
    ...(dryRun ? {} : { lastRunAt: finishedAt, runCount: input.persisted.runCount + 1, lastSummary: summaryOf(report) }),
    reportRunId: runId,
    reportArtifactId: reportId,
  }
  const wroteState = await persistPassReport(input, report, userState, suppressedAfter, suppressedChanged)
  return { archived, pending, consolidated, failed, report, reportId, resultRef, wroteState, scanWarnings }
}
