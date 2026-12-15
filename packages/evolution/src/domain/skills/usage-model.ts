/**
 * Usage read model (pure): record normalization, view-day/support-read pruning, recent/idle
 * calculations, suppression parsing (28 §6.6A). Split from usage-service.ts to respect the
 * 600-line file budget; no IO/kernel imports.
 */
/**
 * UsageService — the usage read model and the `usage.bump` write helper over home.db (28 §6.6A).
 *
 * Storage (DCR-G1b-02; 20 §usage): one `usage` row per `(key, window)`; key `skill:<id>`;
 * `meta_json` is the old `.usage.json` record shape (known keys sanitized, unknown keys passed
 * through untouched), `count` mirrors `view_count` (integer aggregate; readers never depend on it).
 * `archived_at`: usage record first, else the latest `skill.archive` tx `at` (ISO) while live archive
 * rows exist; `state` stays usage-owned. New writes go to `window='all'`; a row imported from the old
 * sidecar may exist as `window='legacy'` and is the fallback when no `all` row exists. A bump on a
 * legacy-only record writes the merged record to `all`, so the old row stays untouched and `all` wins.
 *
 * Writes are read-modify-write + CAS: every mutation reads the current row, applies the old pure
 * bump semantics, then calls `home.state({kind:'usage.bump', actor, usage:[...]})` with
 * `expectRev`; a concurrent writer makes the state call throw STALE and the batch is rebuilt
 * (bounded retries). There is no second state store and no sidecar file. Reads never write.
 *
 * Switches:
 * - `skills.usage.enabled` (default true): false → reads present the empty baseline, writes are no-ops
 *   (`{written:false, reason:'disabled'}`); the caller/rows also avoid registering telemetry.
 * - `skills.usage.sessionScoped` (default false): the old row-level switch (old `usage/index.ts:139`
 *   + `opt-in.ts:148`) is a SESSION-ELIGIBILITY gate, not per-session count folding: with it on, a
 *   read observation (`view`/`support`) is recorded only for a session carrying the family's model
 *   tools. That probe is platform state, so the platform/tool-events caller passes
 *   `sessionAudited(sessionId)`; without a session id or a probe the observation is skipped
 *   (fail-closed, as the old probe answered false without tools).
 * - `skills.usage.supportReadToolNames` (default `['read']`): for the caller classifying support reads.
 */
import { EvolutionError, isEvolutionError } from '../../shared/errors.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { HomeReader, UsageRecord as UsageRow } from '../../kernel/read.ts'
import type { UsageOp } from '../../kernel/state.ts'
import type { DomainHost } from '../policy/ports.ts'

export type SkillState = 'active' | 'stale' | 'archived'

/** One normalized skill usage record — the old `.usage.json` per-skill shape, field for field. */
export interface UsageRecord {
  created_by: string | null
  use_count: number
  view_count: number
  patch_count: number
  last_used_at: string | null
  last_viewed_at: string | null
  last_patched_at: string | null
  created_at: string
  state: SkillState
  pinned: boolean
  archived_at: string | null
  quality_score?: number | undefined
  quality_warn?: boolean | undefined
  feedback_score?: number | undefined
  feedback_warn?: boolean | undefined
  support_reads?: Record<string, number> | undefined
  view_days?: Record<string, number> | undefined
}
export type UsageMap = Map<string, UsageRecord>

/** Rolling load buckets: keep enough days for the 30-day view plus one grace month. */
export const VIEW_WINDOW_DAYS = 60
/** Sidecar bound: a pathological path set must not grow one record forever. */
export const MAX_SUPPORT_READ_PATHS = 200
/** Suppressed sidecar schema version (`{version, names}`, sorted). */
export const SUPPRESSED_VERSION = 1
export const SUPPRESSED_META_KEY = 'curator.suppressed'
export const DEFAULT_SUPPORT_READ_TOOL_NAMES: readonly string[] = ['read']
export const USAGE_CONFIG = {
  enabled: 'skills.usage.enabled',
  sessionScoped: 'skills.usage.sessionScoped',
  supportReadToolNames: 'skills.usage.supportReadToolNames',
} as const

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000

/** A timestamp passes only when `Date.parse` yields a finite epoch (old N-3: garbage must not survive). */
function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}
function nullableTimestamp(value: unknown): value is string | null {
  return value === null || validTimestamp(value)
}
export function safeAt(value: number | undefined, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8.64e15) return value
  return fallback
}

/** Baseline record. `created_at` is an ISO stamp at `nowMs`; a created record is a measured empty window. */
export function emptyRecord(nowMs: number = Date.now()): UsageRecord {
  return {
    created_by: null,
    use_count: 0,
    view_count: 0,
    patch_count: 0,
    last_used_at: null,
    last_viewed_at: null,
    last_patched_at: null,
    created_at: new Date(nowMs).toISOString(),
    state: 'active',
    pinned: false,
    archived_at: null,
    // Created = measured empty window; a legacy record without the field stays undefined.
    view_days: {},
  }
}

/** Sanitize per-day load buckets; an absent field stays unmeasured, a present empty object is measured zero. */
function normalizeViewDays(value: unknown): Record<string, number> | undefined {
  if (value === undefined || value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) return {}
  // Retain the newest 60 buckets, not the first 60 insertion-ordered ones.
  entries.sort((a, b) => b[0].localeCompare(a[0]))
  const out: Record<string, number> = {}
  for (const [key, count] of entries) {
    if (Object.keys(out).length >= VIEW_WINDOW_DAYS) break
    if (!DAY_KEY.test(key)) continue
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) continue
    out[key] = count
  }
  return Object.keys(out).length === 0 ? undefined : out
}

/** Sanitize per-support-file counts: non-negative finite numbers under non-empty, bounded, non-traversal keys. */
function normalizeSupportReads(value: unknown): Record<string, number> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: Record<string, number> = {}
  let kept = 0
  for (const [key, count] of Object.entries(value as Record<string, unknown>)) {
    if (kept >= MAX_SUPPORT_READ_PATHS) break
    if (key === '' || key.length > 200 || key.split('/').includes('..')) continue
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) continue
    out[key] = count
    kept += 1
  }
  return kept === 0 ? undefined : out
}

/**
 * Field-level normalization (old `normalizeUsageRecord`): unknown fields pass through untouched
 * before the known keys; a known field falls back to its `emptyRecord` baseline unless it has the
 * declared type; timestamps must parse (`created_at` fallback anchors at `nowMs`). Pure — for the
 * oracle/unit tests; `UsageService.usageOf` is the production reader.
 */
export function normalizeUsageRecord(record: unknown, nowMs: number = Date.now()): UsageRecord {
  const base = emptyRecord(nowMs)
  if (!record || typeof record !== 'object' || Array.isArray(record)) return base
  const raw = record as Record<string, unknown>
  // Counters are cardinalities: negative/NaN/Infinity/string values fall back to the baseline.
  const num = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
  const bool = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback)
  const score = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined
  return {
    ...raw,
    created_by: typeof raw.created_by === 'string' ? raw.created_by : null,
    use_count: num(raw.use_count, base.use_count),
    view_count: num(raw.view_count, base.view_count),
    patch_count: num(raw.patch_count, base.patch_count),
    last_used_at: nullableTimestamp(raw.last_used_at) ? raw.last_used_at : base.last_used_at,
    last_viewed_at: nullableTimestamp(raw.last_viewed_at) ? raw.last_viewed_at : base.last_viewed_at,
    last_patched_at: nullableTimestamp(raw.last_patched_at) ? raw.last_patched_at : base.last_patched_at,
    created_at: validTimestamp(raw.created_at) ? raw.created_at : base.created_at,
    state: raw.state === 'stale' || raw.state === 'archived' ? raw.state : 'active',
    pinned: bool(raw.pinned, base.pinned),
    archived_at: nullableTimestamp(raw.archived_at) ? raw.archived_at : base.archived_at,
    quality_score: score(raw.quality_score),
    quality_warn: typeof raw.quality_warn === 'boolean' ? raw.quality_warn : undefined,
    feedback_score: score(raw.feedback_score),
    feedback_warn: typeof raw.feedback_warn === 'boolean' ? raw.feedback_warn : undefined,
    support_reads: normalizeSupportReads(raw.support_reads),
    view_days: normalizeViewDays(raw.view_days),
  }
}

export function dayKeyOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}
export function pruneViewDays(days: Record<string, number>, at: number): Record<string, number> {
  const cutoff = new Date(at - VIEW_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10)
  const out: Record<string, number> = {}
  for (const [key, count] of Object.entries(days)) {
    if (key >= cutoff) out[key] = count
  }
  return out
}

/** Loads inside the rolling window, or null when the record predates per-day buckets (days default 30). */
export function recentViewCount(record: UsageRecord, days = 30, nowMs: number = Date.now()): number | null {
  if (record.view_days === undefined) return null
  const cutoff = new Date(nowMs - days * DAY_MS).toISOString().slice(0, 10)
  let total = 0
  for (const [key, count] of Object.entries(record.view_days)) {
    if (key >= cutoff) total += count
  }
  return total
}

/** Latest of last_used/last_viewed/last_patched (old E-46): compare by `Date.parse`, never lexically (+08:00 vs Z). */
export function latestActivityAt(record: UsageRecord): string | null {
  const values = [record.last_used_at, record.last_viewed_at, record.last_patched_at].filter(
    (value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)),
  )
  if (values.length === 0) return null
  return values.reduce((latest, value) => (Date.parse(value) > Date.parse(latest) ? value : latest))
}

/** Days between an ISO timestamp (falling back to `created`) and `nowMs`; unparseable counts as 0 days (A2-9). */
export function daysSinceIso(iso: string | null, created: string, nowMs: number): number {
  const t = Date.parse(iso ?? created)
  if (!Number.isFinite(t)) return 0
  return (nowMs - t) / DAY_MS
}

/** Idle days since the lifecycle age anchor (`latest activity ?? created_at`). */
export function idleDays(record: UsageRecord, nowMs: number = Date.now()): number {
  return daysSinceIso(latestActivityAt(record), record.created_at, nowMs)
}

/** Whether the library has ANY observed read evidence (`view_count > 0` on any record). */
export function usageObserved(usage: ReadonlyMap<string, UsageRecord>): boolean {
  for (const record of usage.values()) {
    if (record.view_count > 0) return true
  }
  return false
}

/** The curator-suppressed name set read-out: old `.curator-suppressed.json` semantics. */
export interface SuppressedRead {
  names: ReadonlySet<string>
  version: number | null
  /** True when the body declares a version newer than this runtime (names are still read, old behavior). */
  future: boolean
  /** True for the legacy plain-array body. */
  legacy: boolean
}

/**
 * Parse a suppressed body (`{version, names}` v1, legacy plain array, or an unknown future shape):
 * names are read from any of them (unknown future versions keep their names, old `suppressedFuture`
 * oracle); a malformed body reads as empty (best-effort). `version`/`future`/`legacy` only qualify.
 */
export function parseSuppressed(raw: string | null): SuppressedRead {
  const empty: SuppressedRead = { names: new Set(), version: null, future: false, legacy: false }
  if (raw === null) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return empty
  }
  const legacy = Array.isArray(parsed)
  const namesRaw = legacy
    ? (parsed as unknown[])
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { names?: unknown }).names)
      ? ((parsed as { names: unknown[] }).names as unknown[])
      : []
  const names = new Set(namesRaw.filter((entry): entry is string => typeof entry === 'string'))
  const versionRaw = !legacy && typeof parsed === 'object' && parsed !== null ? (parsed as { version?: unknown }).version : undefined
  const version = typeof versionRaw === 'number' && Number.isFinite(versionRaw) ? versionRaw : null
  return { names, version, future: version !== null && version > SUPPRESSED_VERSION, legacy }
}

