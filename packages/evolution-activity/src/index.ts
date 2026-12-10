/**
 * Durable activity store for self-evolution plan outcomes.
 *
 * Adjudication (rc.42, A-line P0-1): plan outcomes are process events on the
 * cordis bus (a session log carrying `evolution/*` types is refused wholesale
 * at resume), so the retired session projection is replaced by this driver:
 * it subscribes to `evolution/plan-applied` (payload v2, with sessionId) and
 * persists every outcome to `$DSH_HOME/evolution/activity.json` through the
 * evolution IO seam — the same best-effort sidecar posture as
 * `feedback.json` and the curator reports. A storage-domain table is deferred
 * until a consumer needs domain routing (the domain spec version-gates its
 * media, so adding a table is not a free schema addition).
 *
 * The sidecar is append-merge (load → fold → save under an in-process queue),
 * so records survive host restarts and are readable without a session.
 * @module @deepseek-ai/dsh-evolution-activity
 */

import type { Context } from '@deepseek-ai/cordis'
import { onEvent } from '@deepseek-ai/dsh-evolution-platform/ports'
import z from '@deepseek-ai/schemastery'
import type { EvolutionIoLike, EvolutionPlanAppliedEvent, EvolutionReviewCompletedEvent } from '@deepseek-ai/dsh-evolution-core'
import { homeFenceFrom, evolutionHome, evolutionIoAdapter, transactIo, graphemeCount, truncateGraphemes, REVIEW_TEXT_PREVIEW_GRAPHEMES } from '@deepseek-ai/dsh-evolution-core'
import { normalizeSkillStatsReviews, summarizeSkillStatsReviews, type SkillStatsReview, type SkillStatsReviewSummary } from '@deepseek-ai/dsh-evolution-core/skills'
import { join } from 'node:path'

/** One persisted plan outcome (payload v2 of `evolution/plan-applied`). */
export interface EvolutionActivityRecord {
  sessionId: string
  planId: string
  policyFingerprint?: string | undefined
  memoryApplied: number
  skillApplied: number
  rejectedOps: number
  /** Ops staged for approval rather than applied; a separate dimension from rejected. */
  stagedOps?: number | undefined
  /** R-03: ops skipped because the session never read the named skill — a third
   * "not done" cause that is neither a validation reject nor a failure. Optional
   * so payloads/sidecars without it keep parsing (absent = none recorded). */
  skippedUnread?: number | undefined
  /** V6-10 (0.3.36): execution-layer failures (not validation rejections) —
   * optional so pre-0.3.36 sidecars keep parsing (missing = none recorded). */
  executionFailures?: number | undefined
  executionError?: string | undefined
  evidenceQuotes?: number | undefined
  estimatedInputChars?: number | undefined
  /** Batch D (2026-09-27): ops whose whole evidence list cites a turn/step boundary
   * (the plan path's report-only phase-1 dimension). NOT a "work not done" cause —
   * those ops executed. Optional so sidecars written before the dimension parse. */
  evidenceClassReports?: number | undefined
  at: number
}

/** One durable review outcome folded into the activity sidecar. */
export interface EvolutionReviewActivityRecord {
  reviewId: string
  taskId?: string | undefined
  sessionId: string
  branchSessionId?: string | undefined
  kind: EvolutionReviewCompletedEvent['kind']
  status: EvolutionReviewCompletedEvent['status']
  toolMode?: EvolutionReviewCompletedEvent['toolMode']
  preset?: EvolutionReviewCompletedEvent['preset']
  trigger: EvolutionReviewCompletedEvent['trigger']
  finalText: string
  requests?: number | undefined
  toolCalls?: number | undefined
  waitCount?: number | undefined
  hitRoundLimit?: boolean | undefined
  report?: { readonly summary: string; readonly memoryChanged: boolean; readonly skillsChanged: readonly string[]; readonly unresolved: readonly string[] } | undefined
  partialReason?: string | undefined
  /** Full final-text length before the review preview was bounded. */
  finalTextChars?: number | undefined
  actions: EvolutionReviewCompletedEvent['actions']
  usage?: EvolutionReviewCompletedEvent['usage']
  /** Per-round cost/attribution trace recorded by the review executor. */
  trace?: EvolutionReviewCompletedEvent['trace']
  /** The first review round read no cached prefix. */
  cacheMiss?: boolean | undefined
  startedAt: number
  finishedAt: number
  model?: EvolutionReviewCompletedEvent['model']
  promptVersion?: string | undefined
  error?: string | undefined
  at: number
}

/** Version of the `activity.json` shape; writers always emit the current one. */
export const ACTIVITY_FILE_VERSION = 3

/** Default bound on the retained sidecar (S6.4: also the fallback for a
 * non-finite `maxItems`). */
export const DEFAULT_MAX_ITEMS = 200

/** Bound on the retained final review text; the full length stays in finalTextChars. */
export const REVIEW_TEXT_PREVIEW_CHARS = REVIEW_TEXT_PREVIEW_GRAPHEMES

export function activityFile(root: string): string {
  return join(root, 'activity.json')
}

/** Fold one plan-applied payload into a bounded record list (pure). */
export function applyActivityEvent(
  items: EvolutionActivityRecord[],
  event: EvolutionPlanAppliedEvent,
  maxItems: number,
  at = Date.now(),
): EvolutionActivityRecord[] {
  // H-05: EVERY optional field is conditionally spread, so an absent
  // value leaves the key ABSENT instead of present-with-undefined — the same
  // 口径 as the executionFailures/executionError pair (V6-10). Previously
  // policyFingerprint/evidenceQuotes/estimatedInputChars were assigned
  // unconditionally, so `'x' in record` behaved asymmetrically across the
  // optional fields (a future bug seed for consumers keying on key presence;
  // JSON output was already identical since stringify drops undefined).
  const record: EvolutionActivityRecord = {
    sessionId: event.sessionId,
    planId: event.planId,
    ...event.policyFingerprint !== undefined ? { policyFingerprint: event.policyFingerprint } : {},
    memoryApplied: event.memoryApplied,
    skillApplied: event.skillApplied,
    rejectedOps: event.rejectedOps,
    ...event.stagedOps !== undefined ? { stagedOps: event.stagedOps } : {},
    // R-03: a plan whose ops were ALL skipped (session never read the skill)
    // has nothing accepted and nothing rejected — keep the third dimension.
    ...event.skippedUnread !== undefined ? { skippedUnread: event.skippedUnread } : {},
    // V6-10 (0.3.36): a plan that failed entirely at execution must not fold
    // into a clean "0/0" record — keep the failure dimension (V5-19 payload).
    ...event.executionFailures !== undefined ? { executionFailures: event.executionFailures } : {},
    ...event.executionError !== undefined ? { executionError: event.executionError } : {},
    ...event.evidenceQuotes !== undefined ? { evidenceQuotes: event.evidenceQuotes } : {},
    ...event.estimatedInputChars !== undefined ? { estimatedInputChars: event.estimatedInputChars } : {},
    ...event.evidenceClassReports !== undefined ? { evidenceClassReports: event.evidenceClassReports } : {},
    at,
  }
  // A non-positive cap would disable the window entirely (`slice(-0)` keeps
  // everything), so it clamps to at least one record (rc.42 regression guard).
  // A non-finite cap (NaN/±Infinity) also disables the window (`slice(-NaN)`
  // keeps everything), so it falls back to the default bound (S6.4) — the
  // caller with a logger owns the diagnostic warn.
  const cap = Number.isFinite(maxItems) ? Math.max(1, maxItems) : DEFAULT_MAX_ITEMS
  return [...items, record].slice(-cap)
}

/** Fold one review-completed payload into a bounded review list (pure). */

const REVIEW_REPORT_ITEMS = 32
const REVIEW_REPORT_ITEM_CHARS = 240
const REVIEW_REPORT_SUMMARY_CHARS = 2_000

function boundedReport(report: NonNullable<EvolutionReviewActivityRecord['report']>): NonNullable<EvolutionReviewActivityRecord['report']> {
  const bounded = (value: string, limit: number): string => graphemeCount(value) <= limit ? value : truncateGraphemes(value, limit, '')
  return {
    summary: bounded(report.summary, REVIEW_REPORT_SUMMARY_CHARS),
    memoryChanged: report.memoryChanged,
    skillsChanged: report.skillsChanged.slice(0, REVIEW_REPORT_ITEMS).map(value => bounded(value, REVIEW_REPORT_ITEM_CHARS)),
    unresolved: report.unresolved.slice(0, REVIEW_REPORT_ITEMS).map(value => bounded(value, REVIEW_REPORT_ITEM_CHARS)),
  }
}

export function applyReviewActivityEvent(
  reviews: EvolutionReviewActivityRecord[],
  event: EvolutionReviewCompletedEvent,
  maxItems: number,
  at = Date.now(),
): EvolutionReviewActivityRecord[] {
  const record: EvolutionReviewActivityRecord = {
    reviewId: event.reviewId,
    ...event.taskId === undefined ? {} : { taskId: event.taskId },
    sessionId: event.sessionId,
    ...event.branchSessionId === undefined ? {} : { branchSessionId: event.branchSessionId },
    kind: event.kind,
    status: event.status,
    ...event.toolMode === undefined ? {} : { toolMode: event.toolMode },
    ...event.preset === undefined ? {} : { preset: event.preset },
    trigger: event.trigger,
    finalText: graphemeCount(event.finalText) <= REVIEW_TEXT_PREVIEW_CHARS ? event.finalText : truncateGraphemes(event.finalText, REVIEW_TEXT_PREVIEW_CHARS, ''),
    finalTextChars: event.finalText.length,
    ...event.requests === undefined ? {} : { requests: event.requests },
    ...event.toolCalls === undefined ? {} : { toolCalls: event.toolCalls },
    ...event.waitCount === undefined ? {} : { waitCount: event.waitCount },
    ...event.hitRoundLimit === undefined ? {} : { hitRoundLimit: event.hitRoundLimit },
    ...event.report === undefined ? {} : { report: boundedReport(event.report) },
    ...event.partialReason === undefined ? {} : { partialReason: event.partialReason },
    actions: event.actions,
    ...event.usage === undefined ? {} : { usage: event.usage },
    ...event.trace === undefined ? {} : { trace: event.trace },
    ...event.cacheMiss === undefined ? {} : { cacheMiss: event.cacheMiss },
    startedAt: event.startedAt,
    finishedAt: event.finishedAt,
    ...event.model === undefined ? {} : { model: event.model },
    ...event.promptVersion === undefined ? {} : { promptVersion: event.promptVersion },
    ...event.error === undefined ? {} : { error: event.error },
    at,
  }
  const cap = Number.isFinite(maxItems) ? Math.max(1, maxItems) : DEFAULT_MAX_ITEMS
  return [...reviews, record].slice(-cap)
}

/** Single-source activity sidecar serialization (F-304): the `apply()`
 * listener emits the versioned envelope through this one function, so a
 * format change cannot drift across hand-written writers.
 * `parseActivityContent` is the matching single reader. */
export function serializeActivity(items: EvolutionActivityRecord[], reviews: EvolutionReviewActivityRecord[] = []): string {
  return JSON.stringify({ version: ACTIVITY_FILE_VERSION, items, ...reviews.length === 0 ? {} : { reviews } }, null, 2)
}

/** One JSON.parse for the whole sidecar: verdict and both arrays share it. */
interface ActivityEnvelope {
  readonly verdict: ActivityVerdict
  readonly items: readonly unknown[]
  readonly reviews: readonly unknown[]
}

function readActivityEnvelope(raw: string | null): ActivityEnvelope {
  if (raw === null) return { verdict: 'absent', items: [], reviews: [] }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) return { verdict: 'unreadable', items: [], reviews: [] }
    // The reviews reader historically did NOT require an items array; keep that
    // precision for malformed/foreign envelopes (the write path quarantines the
    // bytes, and an append must not drop reviews it can still read).
    const reviews = Array.isArray((parsed as { reviews?: unknown }).reviews) ? (parsed as { reviews: unknown[] }).reviews : []
    if (!Array.isArray((parsed as { items?: unknown }).items)) {
      return { verdict: 'unreadable', items: [], reviews }
    }
    const items = (parsed as { items: unknown[] }).items
    const version = (parsed as { version?: unknown }).version
    const verdict: ActivityVerdict = version === undefined
      ? 'readable'
      : typeof version === 'number' && version < ACTIVITY_FILE_VERSION
        ? 'readable'
        : version === ACTIVITY_FILE_VERSION ? 'readable' : 'foreign'
    return { verdict, items, reviews }
  } catch {
    return { verdict: 'unreadable', items: [], reviews: [] }
  }
}

function activityRecordsOf(items: readonly unknown[]): EvolutionActivityRecord[] {
  // SYS-G11-REPLAY (DCR-26): THIS reader is the single numeric validator for
  // activity records. The replay leaderboard is the numeric consumer that used
  // to re-clamp every counter after this read (`count`/`countOr` in
  // `toPlan`); the domain is enforced here instead, once: a counter is a finite,
  // NON-NEGATIVE number. A negative value is a malformed row (a counter cannot
  // be negative) and is dropped at the boundary like NaN/∞, so readers consume
  // the validated record verbatim instead of normalising it a second time.
  const isCount = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0
  // `at` is epoch-ms (finite number, any sign) — a hand-edited NaN/missing
  // timestamp would render as "Invalid Date" in every report.
  const isTimestampEpochMs = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value)
  const isOptionalCount = (value: unknown): boolean => value === undefined || isCount(value)
  // The replay projection takes these two string fields directly (policyId
  // fallback and the failure text), so their domain belongs to the same
  // boundary: a hand-edited non-string is a malformed row, not a value a reader
  // has to defensively re-type.
  const isOptionalString = (value: unknown): boolean => value === undefined || typeof value === 'string'
  return items.filter((item): item is EvolutionActivityRecord =>
    typeof item === 'object' && item !== null
    && typeof (item as EvolutionActivityRecord).planId === 'string'
    && typeof (item as EvolutionActivityRecord).sessionId === 'string'
    // P3-23 (v14): the op counters are consumed by numeric math downstream;
    // a malformed sidecar entry must be dropped rather than propagating NaN
    // (same finite-number discipline feedback applies to its own records).
    && isCount((item as EvolutionActivityRecord).memoryApplied)
    && isCount((item as EvolutionActivityRecord).skillApplied)
    && isCount((item as EvolutionActivityRecord).rejectedOps)
    // P3 (v15): `at` is the timestamp every report renders; the optional
    // numeric dimensions must stay finite for the same reason as the
    // counters. A hand-edited sidecar entry missing/NaN on any of these is
    // dropped instead of half-parsed.
    && isTimestampEpochMs((item as EvolutionActivityRecord).at)
    && isOptionalCount((item as EvolutionActivityRecord).skippedUnread)
    && isOptionalCount((item as EvolutionActivityRecord).executionFailures)
    && isOptionalCount((item as EvolutionActivityRecord).evidenceQuotes)
    && isOptionalCount((item as EvolutionActivityRecord).estimatedInputChars)
    // 0.10.0: the evidence-class dimension is a count like its siblings — a hand-edited sidecar
    // that puts a string here is dropped, not half-parsed into a report that renders it raw.
    && isOptionalCount((item as EvolutionActivityRecord).evidenceClassReports)
    // SYS-G11-REPLAY: same boundary ownership for the two optional strings the
    // replay projection consumes verbatim (see isOptionalString above).
    && isOptionalString((item as EvolutionActivityRecord).policyFingerprint)
    && isOptionalString((item as EvolutionActivityRecord).executionError))
}

export function parseActivityContent(raw: string | null): EvolutionActivityRecord[] {
  return activityRecordsOf(readActivityEnvelope(raw).items)
}
/** Parse the review history sidecar array; malformed entries are dropped. */
function reviewRecordsOf(reviews: readonly unknown[]): EvolutionReviewActivityRecord[] {
  return reviews.filter((item): item is EvolutionReviewActivityRecord =>
    typeof item === 'object' && item !== null
    && typeof (item as EvolutionReviewActivityRecord).reviewId === 'string'
    && typeof (item as EvolutionReviewActivityRecord).sessionId === 'string'
    && typeof (item as EvolutionReviewActivityRecord).finalText === 'string'
    && typeof (item as EvolutionReviewActivityRecord).at === 'number'
    && Number.isFinite((item as EvolutionReviewActivityRecord).at))
}

export function parseActivityReviews(raw: string | null): EvolutionReviewActivityRecord[] {
  return reviewRecordsOf(readActivityEnvelope(raw).reviews)
}
/**
 * FLOW6-6 (v43, the read side of H-3) + T4-08/A50: the sidecar's records PLUS two independent
 * verdicts, because two different things were being folded into one word.
 *
 * `parseActivityContent` answers `[]` for UNPARSABLE bytes or a file with no `items` array — and it
 * reads the items AS-IS when the envelope declares a version this build does not know (the historical
 * behaviour, pinned by activity-version-gate.spec.ts). So "the records are missing" and "a newer
 * writer wrote this" are different facts, and each field names exactly one: `corrupt` is the first,
 * `foreignVersion` the second. (The write side still quarantines the bytes in BOTH cases —
 * {@link isCorruptActivity} — because only a byte-level copy survives the next append.) Collapsing
 * the two made replay backfill its leaderboard from those records AND declare the view "NOT the
 * recorded history".
 */
export interface ActivityLoad {
  records: EvolutionActivityRecord[]
  /** P1-10: the same envelope's review rows, so a consumer that needs both does
   * not re-read/re-parse the file (or re-implement the row filter). */
  reviews: EvolutionReviewActivityRecord[]
  /** Bytes exist but are not a readable CURRENT-version envelope at all:
   * unparsable JSON, or no `items` array. A MISSING file is not corruption —
   * it is a first write, and `records` is empty in both cases. */
  corrupt: boolean
  /** T4-08/A50: the envelope declared a `version` this reader does not know,
   * AND its `items` were still read (the historical behaviour, pinned by
   * activity-version-gate.spec.ts). This is NOT corruption: the records ARE the
   * recorded history, just written by a newer writer whose unknown fields this
   * build ignores. A consumer that qualifies such a read as "not the recorded
   * history" contradicts the leaderboard it just backfilled from it. */
  foreignVersion: boolean
}

/**
 * What the sidecar bytes ARE — the single parse every verdict below is derived from (T4-08/A50).
 *
 * - `absent`: no file yet (a first write, never corruption);
 * - `readable`: a current-version envelope, or the version-less legacy shape this reader has
 *   always accepted;
 * - `foreign`: a readable envelope declaring a version this build does not know — its `items`
 *   ARE read as-is (the historical behaviour pinned by activity-version-gate.spec.ts), so the
 *   records are the recorded history for every field this build understands;
 * - `unreadable`: bytes that are not an activity envelope at all (unparsable JSON, or no `items`
 *   array) — the only state in which the records are missing.
 */
type ActivityVerdict = 'absent' | 'readable' | 'foreign' | 'unreadable'

/**
 * One parse, one verdict — every reader-facing answer above is derived from this one call.
 * @param raw - the sidecar bytes, or null when the file is absent.
 * @returns the verdict.
 */
function activityVerdict(raw: string | null): ActivityVerdict {
  return readActivityEnvelope(raw).verdict
}
/**
 * H-06: the read barrier over the sidecar, with the two verdicts it must not conflate.
 *
 * @param root - the evolution state root (the sidecar lives under it).
 * @param io - the IO provider to read through.
 * @returns the parsed records, plus whether they are MISSING (`corrupt`) and whether a newer
 * writer wrote the envelope (`foreignVersion`).
 */
export async function loadActivityState(root: string, io: EvolutionIoLike): Promise<ActivityLoad> {
  const raw = await io.readText(activityFile(root))
  const envelope = readActivityEnvelope(raw)
  return {
    records: activityRecordsOf(envelope.items),
    reviews: reviewRecordsOf(envelope.reviews),
    corrupt: envelope.verdict === 'unreadable',
    foreignVersion: envelope.verdict === 'foreign',
  }
}

/**
 * The ONE read-only query view of the sidecar for out-of-package consumers
 * (SYS-G10-READSEAM).
 *
 * The host page and the stats projections used to parse the same file
 * themselves and re-validate the same fields, so three readers could disagree
 * about one sidecar. This is the reader they consume: the records, the review
 * rows and the stats-model projection come from ONE parse, and the verdict says
 * which kind of read it was (a corrupt sidecar must not look like an empty one).
 */
export interface ActivityQuery {
  readonly verdict: 'absent' | 'readable' | 'foreign' | 'unreadable'
  readonly records: EvolutionActivityRecord[]
  readonly reviews: EvolutionReviewActivityRecord[]
  /** The review rows in the UI/stats model (validated here, never in the browser). */
  readonly statsReviews: SkillStatsReview[]
  /** Summary over every retained review row; absent when none are retained. */
  readonly statsReviewSummary?: SkillStatsReviewSummary
}

/**
 * Read the sidecar as the one query view every consumer renders.
 * @param root - the evolution state root (the sidecar lives under it).
 * @param io - the IO provider to read through.
 * @returns the parsed records/reviews, the stats projection and the read verdict.
 */
export async function loadActivityQuery(root: string, io: EvolutionIoLike): Promise<ActivityQuery> {
  const raw = await io.readText(activityFile(root))
  const envelope = readActivityEnvelope(raw)
  const statsReviews = normalizeSkillStatsReviews(envelope.reviews)
  const statsReviewSummary = summarizeSkillStatsReviews(statsReviews)
  return {
    verdict: envelope.verdict,
    records: activityRecordsOf(envelope.items),
    reviews: reviewRecordsOf(envelope.reviews),
    statsReviews,
    ...(statsReviewSummary === undefined ? {} : { statsReviewSummary }),
  }
}

/**
 * The WRITE side's quarantine predicate: should these bytes be preserved under `.corrupt` before a
 * current-version file replaces them?
 *
 * v43 audit (H-3 / J-6 / FLOW6-6): yes for an envelope declaring an UNSUPPORTED version. The read
 * side has always ignored `version` and taken `items` as-is, so a future-version sidecar used to
 * fold fine and then be rewritten as `version: ACTIVITY_FILE_VERSION` on the next append — a silent
 * downgrade that destroyed whatever the newer format carried. This is the `foreign` verdict from
 * {@link activityVerdict}, which is why this predicate is NOT the read side's `corrupt`: a foreign
 * envelope's records ARE read (only the bytes are worth preserving), while `corrupt` means there
 * were no readable records in the first place.
 * @internal Exported for this package's own tests (siblings `parseActivityContent`
 * and `serializeActivity` are exported for the same reason).
 */
export function isCorruptActivity(raw: string | null): boolean {
  const verdict = activityVerdict(raw)
  return verdict === 'unreadable' || verdict === 'foreign'
}

export const name = 'evolution-activity'

export interface Config {
  /** Bounded sidecar: how many recent outcomes are kept. */
  maxItems?: number
}

export const Config: z<Config> = z.object({
  // G3.1 (0.3.23): a non-positive bound would disable the retention window
  // (`slice(-0)` keeps everything), so 0/negative fail loud at the schema. The
  // assembly-time S6.4 clamp (non-finite -> default) covers NaN/±Infinity,
  // which a bare `z.number()` lets through.
  maxItems: z.number().min(1).default(DEFAULT_MAX_ITEMS),
})

export function apply(ctx: Context, rawConfig: Config = {}): void {
  // S6.4: a non-finite `maxItems` (NaN slips through `z.number()` since
  // `typeof NaN === 'number'`) would disable the window; resolve it once here,
  // warn when it was bad, and let the pure fold fall back for direct callers.
  const configuredMaxItems = rawConfig.maxItems ?? DEFAULT_MAX_ITEMS
  let maxItems: number
  if (!Number.isFinite(configuredMaxItems)) {
    maxItems = DEFAULT_MAX_ITEMS
    ctx.logger.warn(`evolution-activity: maxItems is not a finite number; falling back to the default ${DEFAULT_MAX_ITEMS}`)
  } else if (configuredMaxItems < 1) {
    // V4-42: the schema `.min(1)` rejects 0/negative on the loader path, but a
    // direct/programmatic assembly can bypass it. A non-positive bound would
    // disable the window (`slice(-0)` keeps everything), so clamp to 1 and warn
    // — the same loud posture the other family packages apply to a 0 config.
    maxItems = 1
    ctx.logger.warn(`evolution-activity: maxItems=${String(configuredMaxItems)} is invalid; falling back to 1`)
  } else {
    maxItems = configuredMaxItems
  }
  // Deferred binding (S6.4, tool-* pattern): subscribe only once the evolution
  // IO provider mounts, so a provider registered after this plugin still wires
  // persistence instead of being skipped by an apply-time probe. Without the
  // provider the listener never registers, matching the previous no-op.
  ctx.inject(['evolutionIo'], (ioCtx) => {
    const ioRegistry = (ioCtx as unknown as { evolutionIo: { provider(): EvolutionIoLike } }).evolutionIo
    // Lazy adapter: forwards transact (N-4) when the backend provides it — the
    // fold then runs inside one cross-process lock, so a second process sharing
    // DSH_HOME cannot interleave between our read and write.
    const io = evolutionIoAdapter(() => ioRegistry.provider())
    const root = evolutionHome()
    const commit = async (path: string, task: (current: string | null) => Promise<string | null>): Promise<void> => {
      await transactIo(io, path, task)
    }
    /** The ONE cross-process writer: a home fence when the authority provides one, else the seam. */
    const write = async (path: string, task: (current: string | null) => Promise<string | null>): Promise<void> => {
      const fence = homeFenceFrom(ioCtx as unknown as { get(name: string): unknown })
      if (fence !== undefined) await fence.run(async () => { await commit(path, task) })
      else await commit(path, task)
    }
    /**
     * One durable fold over the activity file, used by BOTH events.
     *
     * W9/02-P1.3: the review branch used to call transactIo directly while the plan branch went
     * through `write`. Both are read-modify-write over the same file, so the asymmetry meant plan
     * records excluded other processes and review records did not — a review written while another
     * plane appended a plan read a stale snapshot and silently dropped it. One helper, two events.
     */
    const foldActivity = async (task: (current: string | null) => Promise<string | null>): Promise<void> => {
      await write(activityFile(root), async (current) => {
        const file = activityFile(root)
        const verdict = activityVerdict(current)
        if (verdict === 'absent' || verdict === 'readable') return await task(current)
        // Fold would restart from [] and overwrite bytes that are still recoverable — quarantine first.
        const rescued = await io.writeText(`${file}.corrupt`, current as string).then(() => true, () => false)
        if (!rescued) {
          ioCtx.logger.warn(`evolution-activity: ${file} is ${verdict === 'foreign' ? 'newer than this reader' : 'unreadable'}; the .corrupt copy could not be written — refusing this write so the original bytes stay recoverable`)
          return current
        }
        // A1-08: a newer envelope is not "unparsable" — name the real reason so
        // the operator knows a newer writer owns the file, not that it rotted.
        const reason = verdict === 'foreign'
          ? 'was written by a NEWER activity schema than this reader understands'
          : 'is unreadable (unparsable JSON or wrong top-level shape)'
        ioCtx.logger.warn(`evolution-activity: ${file} ${reason}; the original bytes were copied to ${file}.corrupt and the store restarts from the readable entries`)
        return await task(current)
      })
    }
    const foldWithRetry = async (task: (current: string | null) => Promise<string | null>): Promise<void> => {
      let lastError: unknown
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await foldActivity(task)
          return
        } catch (error) {
          lastError = error
          if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)))
        }
      }
      throw lastError
    }
    // In-process serialization: each event is one transactIo cycle, so
    // concurrent outcomes in THIS process can never overwrite each other's
    // newest record (the backend lock covers other processes). BOTH events use
    // ONE chain/catch/flush path; only the fold callback differs.
    let chain: Promise<unknown> = Promise.resolve()
    const appendActivity = (fold: (current: ActivityEnvelope) => { items: EvolutionActivityRecord[]; reviews: EvolutionReviewActivityRecord[] }): void => {
      const run = chain.then(() =>
        foldWithRetry(async (current) => {
          const next = fold(readActivityEnvelope(current))
          return await Promise.resolve(serializeActivity(next.items, next.reviews))
        }),
      )
      chain = run.then(() => undefined, () => undefined)
      run.catch((error: unknown) => {
        // Persistence is best-effort: the outcome was already applied upstream.
        ioCtx.logger.warn(error instanceof Error ? error : String(error))
      })
    }
    onEvent(ioCtx, 'evolution/plan-applied', 'emit', (event) => {
      appendActivity(envelope => ({
        items: applyActivityEvent(activityRecordsOf(envelope.items), event, maxItems),
        reviews: reviewRecordsOf(envelope.reviews),
      }))
    })
    // Round 28: a headless host may dispose immediately after the review
    // summary; await the in-process write chain so the review record is not
    // lost between event emission and host teardown.
    ioCtx.effect(() => () => chain, 'evolution-activity.flush')

    onEvent(ioCtx, 'evolution/review-completed', 'emit', (event) => {
      appendActivity(envelope => ({
        items: activityRecordsOf(envelope.items),
        reviews: applyReviewActivityEvent(reviewRecordsOf(envelope.reviews), event, maxItems),
      }))
    })
  })
}
