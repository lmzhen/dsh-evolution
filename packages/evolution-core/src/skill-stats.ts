/**
 * Skill statistics: the read-only domain model shared by the host projection and the browser table.
 *
 * WHY THIS FILE EXISTS: the panel used to carry a probe response, raw health rows, a serialized
 * usage map and a feedback score map as separate ad-hoc shapes. A table needs one row model and one
 * sorting/totals rule; putting it here keeps that rule out of React and out of the HTTP handler.
 *
 * Null semantics are part of the contract: `null` means "not measured / service absent"; `0` means
 * "measured as zero". A sorter or formatter must never collapse the two.
 *
 * @module @deepseek-ai/dsh-evolution-core
 */

import type { SkillOperationId } from './skill-operations.ts'
import { asRecord } from './guards.ts'

/** One health dimension the aggregate view exposes for a skill. */
export interface SkillHealthFacts {
  readonly verdict: string
  readonly bodyChars: number | null
  readonly bodyTokens: number | null
  readonly supportFiles: number | null
  readonly stampDensityPerKb: number | null
  readonly churnPatches: number | null
  readonly churnReads: number | null
  readonly hardCapHits: number | null
  readonly findings: number
}

/** One bounded negative-report explanation shown in the skill page's report history. */
export interface SkillErrorNote {
  readonly at: string
  readonly note: string
}

/** One usage fact set; every field stays null when the usage store did not answer for this skill. */
export interface SkillUsageFacts {
  readonly useCount: number | null
  readonly viewCount: number | null
  /** Loads inside the last 30 days; null when the record predates per-day buckets. */
  readonly viewCount30d: number | null
  readonly patchCount: number | null
  readonly lastUsedAt: string | null
  readonly lastViewedAt: string | null
  readonly lastPatchedAt: string | null
  readonly state: string | null
  readonly pinned: boolean | null
}

/** Human-facing "最近使用" window; one constant so host and tests cannot drift. */
export const RECENT_USE_WINDOW_DAYS = 30

/** Newest model load / external use timestamp, or null when neither was measured. */
export function latestActivityAt(usage: SkillUsageFacts | null): string | null {
  let best: string | null = null
  let bestMs = Number.NEGATIVE_INFINITY
  for (const value of [usage?.lastUsedAt ?? null, usage?.lastViewedAt ?? null]) {
    if (value === null) continue
    const ms = Date.parse(value)
    if (!Number.isFinite(ms)) continue
    if (ms > bestMs) {
      best = value
      bestMs = ms
    }
  }
  return best
}

/** Whether an activity timestamp is inside the use window; null when no activity was measured. */
export function recentlyUsedAt(lastActivityAtValue: string | null, now: Date = new Date()): boolean | null {
  if (lastActivityAtValue === null) return null
  const ms = Date.parse(lastActivityAtValue)
  if (!Number.isFinite(ms)) return null
  return ms >= now.getTime() - RECENT_USE_WINDOW_DAYS * 86_400_000
}

/** One row of the full skill table. */
export interface SkillStatsRow {
  readonly name: string
  readonly description: string
  readonly versions: number
  /** Canonical last content change. */
  readonly lastChangedAt: string | null
  /** Newest model load / external use; null when neither timestamp was measured. */
  readonly lastActivityAt: string | null
  /** True when lastActivityAt is inside the 30-day use window; null when no activity was measured. */
  readonly recentlyUsed: boolean | null
  /** Server-derived actionable verdict; the browser must not re-derive it. */
  readonly needsAttention: boolean
  readonly health: SkillHealthFacts | null
  readonly usage: SkillUsageFacts | null
  readonly feedback: number | null
  /** Feedback events inside the last 30 days; null means the rolling window was not measured. */
  readonly feedback30d: number | null
  /** Negative feedback events inside the last 30 days; the rate denominator is loads. */
  readonly negativeFeedback30d: number | null
  /** negativeFeedback30d / loads30d; null when loads30d is null or zero (no denominator). */
  readonly feedbackRate30d: number | null
  /** Negative-report notes in the window, newest first; null when the window was not measured. */
  readonly errorNotes: readonly SkillErrorNote[] | null
}

/** Successful operation counts, as the panel's aggregate read reports them. */
export interface SkillStatsCounts {
  readonly offload: number
  readonly condense: number
  readonly extract: number
}

/** Totals the table strip shows; a null total means at least one contributing row was unmeasured. */
export interface SkillStatsTotals {
  readonly skills: number
  readonly needsAttention: number
  readonly bodyChars: number | null
  /** Sum of the health rows' estimated tokens; null when any contributing row was unmeasured. */
  readonly bodyTokens: number | null
  readonly supportFiles: number | null
  readonly successes: SkillStatsCounts | null
}

/** One recent governance run, as the aggregate read reports it. */
export interface SkillStatsGovernance {
  readonly runId: string
  readonly state: string
  readonly startedAt: number
  readonly target: string | null
  readonly mode: string | null
  readonly resultRef: string | null
}

/** One recent automatic review, as the activity sidecar records it. */
export interface SkillStatsReview {
  readonly reviewId: string
  readonly kind: 'memory' | 'skill' | 'combined'
  readonly status: 'completed' | 'partial' | 'failed' | 'timeout' | 'aborted'
  readonly startedAt: number
  readonly finishedAt: number
  readonly partialReason?: string
  readonly hitRoundLimit?: boolean
  readonly requests?: number
  readonly toolCalls?: number
  readonly waitCount?: number
  readonly toolMode?: 'native' | 'ptc'
  readonly preset?: string
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number; readonly cacheReadTokens: number; readonly cacheWriteTokens: number }
  readonly cacheMiss?: boolean
  readonly trace?: readonly { readonly round: number; readonly durationMs: number; readonly toolWaitMs: number; readonly outcome: string }[]
  readonly report?: { readonly summary: string; readonly memoryChanged: boolean; readonly skillsChanged: readonly string[]; readonly unresolved: readonly string[] }
}

/** Library-wide automatic-review health summary; absent when no reviews are retained. */
export interface SkillStatsReviewSummary {
  readonly total: number
  readonly completed: number
  readonly partial: number
  readonly timeout: number
  readonly failed: number
  readonly aborted: number
  readonly hitRoundLimit: number
  readonly avgRequests: number | null
  readonly avgToolCalls: number | null
}

/** One optional object boundary: a record, or null for any other value.
 * The plain-object predicate itself is NOT re-spelled here (G7.1/A8: one home,
 * evolution-core/src/guards.ts); only the null-shaped projection stays local. */
function statsObjectOf(value: unknown): Record<string, unknown> | null {
  return asRecord(value) ?? null
}

/** A finite non-negative count, or undefined (`0` is a measured zero). */
function statsCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** The finite number one row field carries, or null when it is not a measurement. */
function statsNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** The bounded report a review row carries, or undefined when it states none. */
function statsReviewReportOf(value: unknown): SkillStatsReview['report'] | undefined {
  const source = statsObjectOf(value)
  if (source === null || typeof source.summary !== 'string') return undefined
  const strings = (input: unknown): string[] => Array.isArray(input) ? input.filter((item): item is string => typeof item === 'string') : []
  return { summary: source.summary, memoryChanged: source.memoryChanged === true, skillsChanged: strings(source.skillsChanged), unresolved: strings(source.unresolved) }
}

/**
 * SYS-G10-READSEAM: the ONE validation of the activity sidecar's review rows,
 * projected into the stats model.
 *
 * This lived in the UI host's stats projection, so every reader of the same
 * sidecar re-implemented the kind/status/startedAt/finishedAt rules (and the
 * browser guarded the payload one more time). A malformed row is SKIPPED — the
 * review record is out-of-band editable, and an unparsable row must never crash
 * the panel; the row that survives is typed.
 * @param value - the raw `reviews` array (or anything a route carried).
 * @returns the usable rows, in input order.
 */
export function normalizeSkillStatsReviews(value: unknown): SkillStatsReview[] {
  if (!Array.isArray(value)) return []
  const rows: SkillStatsReview[] = []
  for (const raw of value) {
    const source = statsObjectOf(raw)
    if (source === null) continue
    const reviewId = typeof source.reviewId === 'string' ? source.reviewId : ''
    const report = statsReviewReportOf(source.report)
    const kind = source.kind === 'memory' || source.kind === 'skill' || source.kind === 'combined' ? source.kind : undefined
    const status = source.status === 'completed' || source.status === 'partial' || source.status === 'failed' || source.status === 'timeout' || source.status === 'aborted' ? source.status : undefined
    const startedAt = statsNumberOrNull(source.startedAt)
    const finishedAt = statsNumberOrNull(source.finishedAt)
    if (reviewId === '' || kind === undefined || status === undefined || startedAt === null || finishedAt === null) continue
    const requests = statsCount(source.requests)
    const toolCalls = statsCount(source.toolCalls)
    const waitCount = statsCount(source.waitCount)
    const toolMode = source.toolMode === 'native' || source.toolMode === 'ptc' ? source.toolMode : undefined
    const preset = typeof source.preset === 'string' && source.preset !== '' ? source.preset : undefined
    rows.push({
      reviewId,
      kind,
      status,
      startedAt,
      finishedAt,
      ...(typeof source.partialReason === 'string' && source.partialReason !== '' ? { partialReason: source.partialReason } : {}),
      ...(source.hitRoundLimit === true ? { hitRoundLimit: true } : {}),
      ...(requests === undefined ? {} : { requests }),
      ...(toolCalls === undefined ? {} : { toolCalls }),
      ...(waitCount === undefined ? {} : { waitCount }),
      ...(toolMode === undefined ? {} : { toolMode }),
      ...(preset === undefined ? {} : { preset }),
      ...(report === undefined ? {} : { report }),
    })
  }
  return rows
}

/**
 * Aggregate every retained review row into the snapshot's summary.
 * @param rows - normalized review rows.
 * @returns the summary, or undefined when no reviews are retained.
 */
export function summarizeSkillStatsReviews(rows: readonly SkillStatsReview[]): SkillStatsReviewSummary | undefined {
  if (rows.length === 0) return undefined
  const count = (status: SkillStatsReview['status']): number => rows.filter(row => row.status === status).length
  const averages = (pick: (row: SkillStatsReview) => number | undefined): number | null => {
    const values = rows.flatMap(row => { const value = pick(row); return value === undefined ? [] : [value] })
    return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length
  }
  return {
    total: rows.length,
    completed: count('completed'),
    partial: count('partial'),
    timeout: count('timeout'),
    failed: count('failed'),
    aborted: count('aborted'),
    hitRoundLimit: rows.filter(row => row.hitRoundLimit === true).length,
    avgRequests: averages(row => row.requests),
    avgToolCalls: averages(row => row.toolCalls),
  }
}

/** Library-wide facts. These never belong in a single-skill detail view. */
export interface SkillStatsGlobal {
  readonly totals: SkillStatsTotals
  readonly counts: SkillStatsCounts | null
  readonly governance: readonly SkillStatsGovernance[]
  /** Recent automatic reviews; absent means this deployment did not report them. */
  readonly reviews?: readonly SkillStatsReview[]
  /** Health summary over all retained reviews; absent when none are retained. */
  readonly reviewSummary?: SkillStatsReviewSummary
  /** Label keys for the three success counters; the browser never imports core runtime. */
  readonly operations?: readonly { readonly id: SkillOperationId; readonly labelKey: string }[]
}

/** One complete read of the skill library, as the host route returns it. */
export interface SkillStatsSnapshot {
  readonly rows: readonly SkillStatsRow[]
  /** Library-wide facts live here, never in a single-skill detail view. */
  readonly global: SkillStatsGlobal
  readonly generatedAt: string
}

/** Sortable columns the table exposes. */
export type SkillStatsSortKey =
  | 'name'
  | 'verdict'
  | 'bodyChars'
  | 'bodyTokens'
  | 'supportFiles'
  | 'versions'
  | 'useCount'
  | 'viewCount'
  | 'viewCount30d'
  | 'feedback'
  | 'feedback30d'
  | 'negativeFeedback30d'
  | 'feedbackRate30d'
  | 'lastAt'

export type SortDirection = 'asc' | 'desc'

/** Filter chips in the table header. */
export type SkillStatsFilter = 'all' | 'attention' | 'recent'

// G06/C2b-05: the browser-safe pure model is the single implementation; the
// host barrel re-exports it so every existing importer keeps one source.
export {
  needsAttention,
  verdictRank,
  sortValue,
  compareSkillStats,
  sortSkillStats,
  filterSkillStats,
} from './table-model.ts'

/**
 * Sum a nullable numeric column. A total is only a number when EVERY
 * contributing row measured the column: summing the measured subset would
 * present a partial sum as the whole (C2b-02).
 */
function sumNullable(values: readonly (number | null)[]): number | null {
  if (values.length === 0 || values.some((value) => value === null)) return null
  return values.reduce<number>((total, value) => total + (value as number), 0)
}

/** Compute the strip totals from the already-merged rows. */
export function computeSkillStatsTotals(rows: readonly SkillStatsRow[], counts: SkillStatsCounts | null): SkillStatsTotals {
  return {
    skills: rows.length,
    needsAttention: rows.filter(row => row.needsAttention).length,
    bodyChars: sumNullable(rows.map(row => row.health?.bodyChars ?? null)),
    bodyTokens: sumNullable(rows.map(row => row.health?.bodyTokens ?? null)),
    supportFiles: sumNullable(rows.map(row => row.health?.supportFiles ?? null)),
    successes: counts,
  }
}
