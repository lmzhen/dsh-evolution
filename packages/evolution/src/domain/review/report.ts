/**
 * Review run report artifact + `review.completed`/`review.failed` event payloads (10 §6.6; old
 * `activity.json` review rows replaced by DB event + artifact, RT-12/RT-21: bounded, no text regex).
 *
 * The full report is stored as an `artifact` (kind `review.report`, id `review-<runId>`) and
 * referenced from the event payload as `reportId`/`resultRef` (`artifact:review-<runId>` — a
 * queryable resource, never a filesystem path). Event payloads are bounded (64 KiB kernel limit):
 * only the compact outcome + counts travel in the event; the full analyzer data stays in the
 * artifact.
 */
import type { AnalyzerReport, ReviewFinding } from './analyzers.ts'
import type { ReviewAction, ReviewExecutionResult, ReviewOutcomeStatus, ReviewReport, ReviewUsage } from './executor.ts'
import type { ReviewKind } from '../../shared/review-prompts.ts'
import type { ReviewTrigger } from './model.ts'

export interface ReviewRunReport {
  schemaVersion: 1
  runId: string
  sessionId: string
  kind: ReviewKind
  trigger: ReviewTrigger | 'manual'
  startedAt: number
  finishedAt: number
  status: ReviewOutcomeStatus
  reportId: string
  resultRef: string
  execution: {
    status: ReviewOutcomeStatus
    finalText: string
    actions: readonly ReviewAction[]
    usage?: ReviewUsage
    requests: number
    toolCalls: number
    done: boolean
    hitRoundLimit: boolean
    report?: ReviewReport
    partialReason?: string
    error?: string
    trace: ReviewExecutionResult['trace']
    cacheMiss: boolean
    /** Fraction of the first aux round's prompt tokens served from the parent prefix cache. */
    cacheReuseRatio: number
  }
  analyzers: AnalyzerReport
  findings: readonly ReviewFinding[]
  warnings: readonly string[]
}

/** Deterministic artifact id for one review run (kernel artifact-id grammar; `run_<...>` suffix). */
export function reviewArtifactId(runId: string): string {
  return `review-${runId}`
}

export function reviewResultRef(runId: string): string {
  return `artifact:${reviewArtifactId(runId)}`
}

/** Session-keyed meta key for the persisted review counters; unsafe session ids are hashed. */
export function reviewStateKey(sessionId: string, hash: (value: string) => string): string {
  if (/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,100}$/.test(sessionId)) return `review.state:${sessionId}`
  return `review.state:h.${hash(sessionId).slice(0, 32)}`
}

function compactActions(actions: readonly ReviewAction[]): ReviewAction[] {
  return actions.slice(0, 64).map((action) => ({
    type: action.type,
    action: action.action.slice(0, 80),
    target: action.target.slice(0, 120),
    status: action.status,
    ...(action.errorKind === undefined ? {} : { errorKind: action.errorKind }),
  }))
}

export function warningsOf(analyzers: AnalyzerReport): string[] {
  const out: string[] = []
  if (analyzers.health.scan !== null) for (const reason of analyzers.health.scan.reasons) out.push(reason)
  if (analyzers.threat.error !== undefined) out.push(`threat analyzer: ${analyzers.threat.error}`)
  if (analyzers.feedback.error !== undefined) out.push(`feedback analyzer: ${analyzers.feedback.error}`)
  if (analyzers.quality.error !== undefined) out.push(`quality analyzer: ${analyzers.quality.error}`)
  if (analyzers.health.error !== undefined) out.push(`health analyzer: ${analyzers.health.error}`)
  if (analyzers.learningGraph.error !== undefined) out.push(`learning-graph analyzer: ${analyzers.learningGraph.error}`)
  return out
}

export interface BuildRunReportInput {
  runId: string
  sessionId: string
  kind: ReviewKind
  trigger: ReviewTrigger | 'manual'
  startedAt: number
  finishedAt: number
  execution: ReviewExecutionResult
  analyzers: AnalyzerReport
  findings: readonly ReviewFinding[]
}

/** Assemble the full report artifact body. */
export function buildRunReport(input: BuildRunReportInput): ReviewRunReport {
  const { execution } = input
  const first = execution.trace[0]
  const firstPromptTokens = first === undefined ? 0 : first.inputTokens + first.cacheReadTokens
  return {
    schemaVersion: 1,
    runId: input.runId,
    sessionId: input.sessionId,
    kind: input.kind,
    trigger: input.trigger,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    status: execution.status,
    reportId: reviewArtifactId(input.runId),
    resultRef: reviewResultRef(input.runId),
    execution: {
      status: execution.status,
      finalText: execution.finalText.slice(0, 8_000),
      actions: compactActions(execution.actions),
      ...(execution.usage === undefined ? {} : { usage: execution.usage }),
      requests: execution.requests,
      toolCalls: execution.toolCalls,
      done: execution.done,
      hitRoundLimit: execution.hitRoundLimit,
      ...(execution.report === undefined ? {} : { report: execution.report }),
      ...(execution.partialReason === undefined ? {} : { partialReason: execution.partialReason }),
      ...(execution.error === undefined ? {} : { error: execution.error }),
      trace: execution.trace,
      cacheMiss: execution.cacheMiss,
      cacheReuseRatio: firstPromptTokens === 0 || first === undefined ? 0 : Math.round((first.cacheReadTokens / firstPromptTokens) * 10_000) / 10_000,
    },
    analyzers: input.analyzers,
    findings: input.findings,
    warnings: warningsOf(input.analyzers),
  }
}

/** Whether a run counts as completed (`review.completed`); partial/timeout/aborted/failed never do. */
export function isCompletedRun(execution: Pick<ReviewExecutionResult, 'status' | 'done' | 'report'>): boolean {
  return execution.status === 'completed' && execution.done && execution.report !== undefined
}

/** Compact `review.completed` / `review.failed` event payload (bounded; full data in the artifact). */
export function runEventPayload(
  report: ReviewRunReport,
  runStatus: 'succeeded' | 'failed' | 'cancelled',
): { type: 'review.completed' | 'review.failed'; payload: Record<string, unknown> } {
  const completed = isCompletedRun(report.execution)
  const summary = report.execution.report?.summary.slice(0, 2_000) ?? report.execution.finalText.slice(0, 2_000)
  const base: Record<string, unknown> = {
    runId: report.runId,
    sessionId: report.sessionId,
    kind: report.kind,
    trigger: report.trigger,
    status: report.execution.status,
    reportId: report.reportId,
    resultRef: report.resultRef,
    summary,
    requests: report.execution.requests,
    toolCalls: report.execution.toolCalls,
    actions: compactActions(report.execution.actions),
    analyzerSummary: {
      threatFindings: report.analyzers.threat.findings.length,
      feedbackWarned: report.analyzers.feedback.warned.length,
      qualityWarned: report.analyzers.quality.warned.length,
      citationFindings: report.analyzers.citations.findings.length,
      healthUnreadable: report.analyzers.health.unreadable.length,
      healthScan: report.analyzers.health.scan?.status ?? 'unavailable',
      findings: report.findings.length,
    },
  }
  if (completed) {
    const parsed = report.execution.report as ReviewReport
    return {
      type: 'review.completed',
      payload: {
        ...base,
        memoryChanged: parsed.memoryChanged,
        skillsChanged: parsed.skillsChanged.slice(0, 64),
        unresolved: parsed.unresolved.slice(0, 64),
      },
    }
  }
  return {
    type: 'review.failed',
    payload: {
      ...base,
      partialReason: report.execution.partialReason ?? null,
      error: report.execution.error ?? null,
      done: report.execution.done,
      runStatus,
    },
  }
}
