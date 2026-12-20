/**
 * Tolerant adapters from the contract's passthrough payloads to the review / curator / maintenance
 * page models. The shared contract freezes the wrapper keys (`review.view` = `{feedback, view}`,
 * `curator.view` = `{status, suppressed}`, `maintenance.view` = `{status, report, facts,
 * reachability}`); the nested payloads are the G3 rows' real shapes (review view = enabled/mode/
 * lastRun/findings/quality/warnings; curator status = lastRunAt/runCount/lastSummary/paused/runs
 * and suppressed = `{names}`; maintenance status = run state, report = wrapped report with
 * findings/failed/noIssues/handoff, facts = health + counts, reachability = readings).
 * Everything here is pure and defensive: a missing field reads as "unknown" (`undefined`), never
 * as a fabricated empty/healthy result. Health/merge adapters live in `adapters-pages.ts`.
 */
import type { CuratorViewData, FeedbackView, MaintenanceViewData, MutationAck, ReviewViewData } from '../shared/contract.ts'

export type JsonRecord = Record<string, unknown>

export function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonRecord) : undefined
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

export const firstString = (source: JsonRecord | undefined, keys: readonly string[]): string | undefined => {
  if (source === undefined) return undefined
  for (const key of keys) {
    const value = asString(source[key])
    if (value !== undefined) return value
  }
  return undefined
}

export const firstNumber = (source: JsonRecord | undefined, keys: readonly string[]): number | undefined => {
  if (source === undefined) return undefined
  for (const key of keys) {
    const value = asNumber(source[key])
    if (value !== undefined) return value
  }
  return undefined
}

export const firstBoolean = (source: JsonRecord | undefined, keys: readonly string[]): boolean | undefined => {
  if (source === undefined) return undefined
  for (const key of keys) {
    const value = asBoolean(source[key])
    if (value !== undefined) return value
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

export interface ReviewFindingView {
  readonly key: string
  readonly area: string
  readonly level: 'error' | 'warn' | 'info'
  readonly code: string
  readonly skill?: string
  readonly detail?: string
}

export interface ReviewStateView {
  readonly enabled?: boolean
  readonly running?: boolean
  readonly lastAt?: number
  readonly nextAt?: number
}

export interface ReviewView {
  readonly state?: ReviewStateView
  readonly generatedAt?: number
  readonly findings: readonly ReviewFindingView[]
  readonly feedback: readonly FeedbackView[]
  readonly quality: readonly ReviewFindingView[]
  readonly warnings: readonly string[]
}

/** Project authoritative `review.view` payloads into the rendering model. */
export function normalizeReview(data: ReviewViewData): ReviewView {
  const view = data.view
  const findings: ReviewFindingView[] = view.findings.map((finding, index) => ({
    key: finding.area + ':' + finding.code + ':' + String(finding.skillId ?? '') + ':' + String(index),
    area: finding.area, level: finding.level, code: finding.code,
    ...(finding.skillId === undefined ? {} : { skill: finding.skillId }), ...(finding.detail === undefined ? {} : { detail: finding.detail }),
  }))
  const lastAt = typeof view.lastRun?.at === 'number' && Number.isFinite(view.lastRun.at) ? view.lastRun.at : undefined
  const state: ReviewStateView = {
    enabled: view.enabled,
    ...(view.lastRun?.status === 'running' ? { running: true } : {}),
    ...(lastAt === undefined ? {} : { lastAt }),
  }
  return {
    state, generatedAt: view.generatedAt, findings, feedback: [...data.feedback],
    quality: findings.filter(finding => finding.area === 'quality'), warnings: [...view.warnings],
  }
}

// ---------------------------------------------------------------------------
// Curator
// ---------------------------------------------------------------------------

export interface CuratorPlanItemView {
  readonly name: string
  readonly kind: string
  readonly reason?: string
  readonly target?: string
}

export interface CuratorSuppressedView {
  readonly name: string
  readonly reason?: string
  readonly at?: number
}

export interface CuratorLifecycleView {
  readonly name: string
  readonly state: string
  readonly staleDays?: number
  readonly idleDays?: number
}

export interface CuratorRunSummaryView {
  readonly runId: string
  readonly status?: string
  readonly at?: number
  readonly result?: string
}

export interface CuratorView {
  readonly paused?: boolean
  readonly lastRunAt?: number
  readonly runCount?: number
  readonly lastSummary?: string
  readonly runs: readonly CuratorRunSummaryView[]
  readonly plan: readonly CuratorPlanItemView[]
  readonly suppressed: readonly CuratorSuppressedView[]
  readonly lifecycle: readonly CuratorLifecycleView[]
}

/** Outcome of one `curator.run` call, read from the ack's returned lists. */
export interface CuratorRunResult {
  readonly skipped?: string
  readonly stale: readonly string[]
  readonly archived: readonly string[]
  readonly pending: readonly string[]
  readonly consolidated: readonly string[]
  readonly failed: readonly string[]
  readonly message?: string
  readonly runId?: string
}

function namesOf(raw: unknown): string[] {
  return asArray(raw).map((item): string | undefined => {
    if (typeof item === 'string') return item === '' ? undefined : item
    const record = asRecord(item)
    if (record === undefined) return undefined
    const name = firstString(record, ['name', 'skill', 'skillId'])
    const reason = firstString(record, ['reason'])
    if (name === undefined) return undefined
    return reason === undefined ? name : name + ' (' + reason + ')'
  }).filter((item): item is string => item !== undefined)
}

/** Normalize the `curator.run` ack: which skills were archived / staged / consolidated / skipped. */
export function normalizeCuratorRun(data: MutationAck): CuratorRunResult {
  const record = asRecord(data) ?? {}
  const consolidated = asArray(record.consolidated).map((item): string | undefined => {
    if (typeof item === 'string') return item
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const from = firstString(entry, ['from'])
    const into = firstString(entry, ['into'])
    if (from === undefined && into === undefined) return undefined
    return (from ?? '?') + ' → ' + (into ?? '?')
  }).filter((item): item is string => item !== undefined)
  const failed = asArray(record.failed).map((item): string | undefined => {
    if (typeof item === 'string') return item
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const name = firstString(entry, ['name', 'skill', 'skillId'])
    if (name === undefined) return undefined
    const reason = firstString(entry, ['reason'])
    return reason === undefined ? name : name + ' (' + reason + ')'
  }).filter((item): item is string => item !== undefined)
  const skipped = firstString(record, ['skipped'])
  const message = firstString(record, ['message'])
  const runId = firstString(record, ['runId'])
  return {
    ...(skipped === undefined ? {} : { skipped }),
    stale: namesOf(record.stale),
    archived: namesOf(record.archived),
    pending: namesOf(record.pending),
    consolidated,
    failed,
    ...(message === undefined ? {} : { message }),
    ...(runId === undefined ? {} : { runId }),
  }
}

/** Project authoritative `curator.view` status/suppressed DTOs into the rendering model. */
export function normalizeCurator(data: CuratorViewData): CuratorView {
  const status = data.status
  return {
    paused: status.paused,
    ...(status.lastRunAt === null ? {} : { lastRunAt: status.lastRunAt }),
    runCount: status.runCount,
    ...(status.lastSummary === null ? {} : { lastSummary: status.lastSummary }),
    runs: status.runs.map((run) => ({ runId: run.runId, status: run.status, at: run.at })),
    plan: (status.plan ?? []).map((item) => ({ name: item.name, kind: item.kind })),
    suppressed: data.suppressed.names.map((name) => ({ name })),
    lifecycle: (status.lifecycle ?? []).map((item) => ({ name: item.name, state: item.state })),
  }
}

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------

export interface MaintenanceFindingView {
  readonly signal: string
  readonly verdict: string
  readonly value?: number | string
  readonly skill?: string
  readonly detail?: string
}

export interface MaintenanceReachabilityView {
  readonly domain: string
  readonly unit?: string
  readonly total?: number
  readonly reachable?: number
  readonly unreachable?: number
  readonly detail?: string
}

export interface MaintenanceSignalView {
  readonly name: string
  readonly status?: string
  readonly value?: number | string
  readonly detail?: string
}

export interface MaintenanceReportView {
  readonly at?: number
  readonly runId?: string
  readonly resultRef?: string
  readonly noIssues: boolean
  readonly noIssuesReason?: string
  readonly findings: readonly MaintenanceFindingView[]
  readonly failed: readonly { readonly name: string; readonly reason?: string }[]
  readonly handoffEnabled?: boolean
}

export interface MaintenanceView {
  readonly state?: string
  readonly running?: boolean
  readonly lastAt?: number
  readonly reportId?: string
  readonly resultRef?: string
  readonly report: MaintenanceReportView | null
  readonly reachability: readonly MaintenanceReachabilityView[]
  readonly allMeasured?: boolean
  readonly signals: readonly MaintenanceSignalView[]
  readonly counts?: { readonly skills?: number; readonly warned?: number; readonly unreadable?: number; readonly findings?: number }
  readonly factsAt?: number
  readonly handoff?: boolean
}

/** Project the authoritative maintenance read-model DTOs into the rendering model. */
export function normalizeMaintenance(data: MaintenanceViewData): MaintenanceView {
  const status = data.status
  const report = data.report?.report
  const facts = data.facts
  return {
    ...(status === null ? {} : {
      state: status.status, running: status.active,
      ...(status.runs[0] === undefined ? {} : { lastAt: status.runs[0].at }),
      ...(status.reportId === null ? {} : { reportId: status.reportId }),
      ...(status.resultRef === null ? {} : { resultRef: status.resultRef }),
    }),
    report: report === undefined ? null : {
      at: report.finishedAt, runId: report.runId, resultRef: report.resultRef, noIssues: report.noIssues,
      ...(report.noIssuesReason === undefined ? {} : { noIssuesReason: report.noIssuesReason }),
      findings: report.findings.map((finding) => ({
        signal: finding.signal, verdict: finding.verdict, value: finding.value,
        ...(finding.skillId === undefined ? {} : { skill: finding.skillId }), ...(finding.detail === undefined ? {} : { detail: finding.detail }),
      })),
      failed: report.failed.map((failure) => ({ name: failure.name, reason: failure.reason })),
      handoffEnabled: report.handoff.enabled,
    },
    reachability: facts.reachability.readings.map((reading) => ({
      domain: reading.domain, unit: reading.unit, total: reading.total, reachable: reading.reachable, unreachable: reading.unreachable,
      ...(Object.keys(reading.detail).length === 0 ? {} : { detail: JSON.stringify(reading.detail) }),
    })),
    allMeasured: facts.reachability.allMeasured,
    signals: facts.health.library.map((signal) => ({
      name: signal.id, status: signal.verdict, value: signal.value, ...(signal.detail === undefined ? {} : { detail: signal.detail }),
    })),
    counts: { skills: facts.counts.skills, warned: facts.counts.warned, unreadable: facts.counts.unreadable, findings: facts.counts.findings },
    factsAt: facts.generatedAt,
    ...(report === undefined ? {} : { handoff: report.handoff.enabled }),
  }
}
