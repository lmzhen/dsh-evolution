/**
 * Health and merge render-model projections from the authoritative shared DTOs.
 */
import type { HealthDriftSignalData, HealthDimsData, HealthFindingData, HealthRowData, HealthRowsData, MaintenanceHealthData, MergeRow, MergeViewData } from '../shared/contract.ts'

export interface HealthFindingView {
  readonly rule: string
  readonly severity?: string
  readonly message?: string
  readonly count?: number
  readonly countIsMeaningful: boolean
}

export interface HealthDimsView {
  readonly bodyChars?: number
  readonly bodyTokens?: number
  readonly supportFiles?: number
  readonly stampDensityPerKb?: number
}

export interface HealthRowView {
  readonly name: string
  readonly verdict: 'healthy' | 'warn' | 'error' | 'unreadable' | 'needs-restructure'
  readonly findings: readonly HealthFindingView[]
  readonly dims?: HealthDimsView
  readonly protection?: string
}

export interface HealthSignalView {
  readonly name: string
  readonly status: string
  readonly detail?: string
  readonly count?: string
}

export interface HealthView {
  readonly rows: readonly HealthRowView[]
  readonly signals: readonly HealthSignalView[]
  readonly truncated: boolean
  readonly readAt: number
  readonly scan: { readonly status: 'complete' | 'partial' | 'unavailable'; readonly unreadable: readonly string[]; readonly reasons: readonly string[] }
}

/** The 13 probe/health signals, in the fixed order the store signs them. */
export const PROBE_SIGNALS = [
  'dedup_group', 'prefix_cluster', 'usage_observed', 'stamp_density', 'body_size', 'dup_heading', 'overlong_line', 'pointer_missing',
  'citation_resolution', 'demand', 'narrow_name', 'description_chars', 'quality_low',
] as const

function healthFindingView(finding: HealthFindingData): HealthFindingView {
  return { rule: finding.rule, countIsMeaningful: finding.countIsMeaningful, count: finding.count,
    ...(finding.severity === undefined ? {} : { severity: finding.severity }), ...(finding.message === undefined ? {} : { message: finding.message }) }
}

function dimsView(dims: HealthDimsData | null | undefined): HealthDimsView | undefined {
  if (dims === null || dims === undefined) return undefined
  return {
    ...(dims.bodyChars === null ? {} : { bodyChars: dims.bodyChars }), ...(dims.bodyTokens === null ? {} : { bodyTokens: dims.bodyTokens }),
    ...(dims.supportFiles === null ? {} : { supportFiles: dims.supportFiles }), ...(dims.stampDensityPerKb === null ? {} : { stampDensityPerKb: dims.stampDensityPerKb }),
  }
}

function healthRowView(row: HealthRowData): HealthRowView {
  const dims = dimsView(row.dims)
  return { name: row.name, verdict: row.verdict, findings: row.findings.map(healthFindingView),
    ...(dims === undefined ? {} : { dims }), ...(row.protection === null || row.protection === undefined ? {} : { protection: row.protection }) }
}

/** Project the 13 signals from the authoritative health library; absent signals are not-run. */
export function normalizeSignals(library: readonly HealthDriftSignalData[] = []): HealthSignalView[] {
  const byName = new Map(library.map(signal => [signal.id, { name: signal.id, status: signal.verdict, count: signal.value, ...(signal.detail === undefined ? {} : { detail: signal.detail }) }]))
  return PROBE_SIGNALS.map(name => byName.get(name) ?? { name, status: 'not-run' })
}

/** Project skillHealth.rows plus the richer maintenance health facts into the health page model. */
export function normalizeHealth(data: HealthRowsData, healthFacts?: MaintenanceHealthData): HealthView {
  const scan = healthFacts?.scan ?? data.scan
  return {
    rows: data.rows.map(healthRowView), signals: normalizeSignals(healthFacts?.library), truncated: data.truncated, readAt: data.readAt,
    scan: { status: scan.status, unreadable: [...scan.unreadable], reasons: [...scan.reasons] },
  }
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

export interface MergeRowView {
  readonly id: string
  readonly queue: string
  readonly state?: string
  readonly stage?: string
  readonly a?: string
  readonly b?: string
  readonly names: readonly string[]
  readonly target?: string
  readonly mode?: string
  readonly summary?: string
  readonly rationale?: string
  readonly confidence?: number
  readonly createdAt?: number
  readonly expiresAt?: number | null
  readonly expired: boolean
  readonly failure?: string
  readonly reason?: string
  readonly runId?: string
}

/** Project one authoritative contract MergeRow into the rendering model (no legacy aliases). */
export function mergeRowView(row: MergeRow): MergeRowView {
  const a = row.a === '' ? undefined : row.a
  const b = row.b === '' ? undefined : row.b
  const summary = row.summary === '' ? undefined : row.summary
  return {
    id: row.id, queue: row.queue, state: row.state, ...(row.stage === null ? {} : { stage: row.stage }),
    ...(a === undefined ? {} : { a }), ...(b === undefined ? {} : { b }), names: [...row.names], ...(row.target === '' && row.targetName === '' ? {} : { target: row.targetName !== '' ? row.targetName : row.target }),
    mode: row.mode, ...(summary === undefined ? {} : { summary }), ...(row.rationale === '' || row.rationale === row.summary ? {} : { rationale: row.rationale }),
    ...(row.confidence === undefined ? {} : { confidence: row.confidence }), createdAt: row.createdAt, expiresAt: row.expiresAt, expired: row.expired,
    ...(row.reason === null ? {} : { reason: row.reason }), ...(row.runId === null ? {} : { runId: row.runId }),
  }
}

export interface MergeView {
  readonly counts: { readonly verify: number; readonly pending: number; readonly fuse: number; readonly skipped: number }
  readonly active: readonly MergeRowView[]
  readonly expired: readonly MergeRowView[]
  readonly degraded: readonly string[]
  readonly notes: readonly string[]
  readonly readAt: number
}

/** Normalize `merge.view` into the page model (counts are the flat four queues per MG-17). */
export function normalizeMergeView(data: MergeViewData): MergeView {
  return {
    counts: { verify: data.counts.verify, pending: data.counts.pending, fuse: data.counts.fuse, skipped: data.counts.skipped },
    active: data.active.map(mergeRowView), expired: data.expired.map(mergeRowView),
    degraded: [...(data.degraded ?? [])], notes: [...data.notes], readAt: data.readAt,
  }
}

/** The expired-only toolbar is reachable whenever pending rows or expired history exist. */
export function showExpiredToggle(queue: 'verify' | 'pending' | 'fuse' | 'skipped', pending: number, expired: number): boolean {
  return queue === 'pending' && (pending > 0 || expired > 0)
}
