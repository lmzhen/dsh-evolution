/**
 * Skill usage telemetry sidecar: `$DSH_HOME/skills/.usage.json`.
 * Format-compatible with Hermes Agent / hermes-claw core fields.
 */

import { join } from 'node:path'
import { isRecord } from './guards.ts'
import { nodeEvolutionIo, type EvolutionIoLike } from './io.ts'
import { fileSidecarMedium, newerThanSupported, transactFenced, transactSidecar, transactSidecarOn, type SidecarDecode, type SidecarMedium } from './json-sidecar.ts'
import type { StoreService } from './store/service.ts'
import { resolveStoreService, type StoreServiceSource } from './store/service.ts'

type SkillState = 'active' | 'stale' | 'archived'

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
  /** P1-1 (v15): feedback-owned quality signal. Field ownership contract —
   * `quality_score`/`quality_warn` are written ONLY by the curator's
   * six-factor `scoreTree`; `feedback_score`/`feedback_warn` are written ONLY
   * by the feedback channel (`SkillUsageRegistry.setFeedbackQuality`);
   * `foldCuratorFields` refreshes the quality_* pair tree-wide and must never
   * touch feedback_*. The lifecycle engine and the scope view read the UNION
   * of both warn flags, which is what makes negative feedback decision-
   * relevant again. */
  feedback_score?: number | undefined
  feedback_warn?: boolean | undefined
  /** Demand evidence per SUPPORT FILE (design §5.5): how many observed reads
   * landed on each `references/…`-style path of this skill. Absent on every
   * record written before this field existed, and on skills whose support
   * files were never read — absence means "no evidence", never "zero demand". */
  support_reads?: Record<string, number> | undefined
  /** Per-day load buckets (`YYYY-MM-DD` → count) for the rolling window. Absent on every record
   * written before this field existed: absence means "window not measured", never "zero loads". */
  view_days?: Record<string, number> | undefined
}

export type UsageMap = Map<string, UsageRecord>

export function usageFile(root: string): string {
  return join(root, '.usage.json')
}

export function emptyRecord(): UsageRecord {
  return {
    created_by: null,
    use_count: 0,
    view_count: 0,
    patch_count: 0,
    last_used_at: null,
    last_viewed_at: null,
    last_patched_at: null,
    created_at: new Date().toISOString(),
    state: 'active',
    pinned: false,
    archived_at: null,
    // A record CREATED by this runtime is a measured empty window; a legacy record normalized
    // without the field stays undefined (unknown, not zero).
    view_days: {},
  }
}

/** A timestamp passes only when `Date.parse` yields a finite epoch (N-3): a bare
 * string check let garbage like "not-a-date" propagate as Invalid Date → NaN
 * into quality math and lifecycle comparisons. */
const validTimestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value))
const nullableTimestamp = (value: unknown): value is string | null => value === null || validTimestamp(value)

/**
 * Field-level normalization for one sidecar record (rc.42 audit P2-3): the
 * spread used to copy any junk through verbatim, so a corrupted file could
 * carry `use_count: "3"` into the quality math and lifecycle comparisons as
 * NaN. Every field falls back to its `emptyRecord()` baseline unless it has
 * exactly the declared type; an invalid `created_at` anchors the age clock at
 * now (first-sight defer semantics for a record whose age is unknowable).
 * Timestamps additionally require a parseable date (N-3): `"not-a-date"`
 * would otherwise survive the type check as Invalid Date.
 * Pure — exported for unit tests; `loadUsage` is the production caller.
 */
export function normalizeUsageRecord(record: unknown): UsageRecord {
  const base = emptyRecord()
  if (!record || typeof record !== 'object' || Array.isArray(record)) return base
  const raw = record as Record<string, unknown>
  // C-09: counters are cardinalities — a negative value from a
  // corrupted sidecar falls back to the baseline instead of poisoning the
  // quality math and the write-ghost judgment (1e300-class magnitudes still
  // pass; only the sign domain is closed here).
  const num = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
  const bool = (value: unknown, fallback: boolean): boolean =>
    typeof value === 'boolean' ? value : fallback
  return {
    // v28 G5.2 (USAGE-01): unknown fields pass through UNTOUCHED and land
    // before the known keys, so a newer writer's per-record fields survive
    // this runtime's write-side RMW (mutateUsage persists the rebuilt map).
    // The family's forward-compat discipline (A2-11/L-1/F-338) gates on the
    // top-level file version, but the usage writer emits none — without this
    // spread the first counter bump stripped every unknown field. Known keys
    // are overridden below and stay strictly sanitized; a malformed value
    // falls back exactly as before.
    ...raw,
    created_by: typeof raw.created_by === 'string' ? raw.created_by : null,
    use_count: num(raw.use_count, base.use_count),
    view_count: num(raw.view_count, base.view_count),
    patch_count: num(raw.patch_count, base.patch_count),
    last_used_at: nullableTimestamp(raw.last_used_at) ? raw.last_used_at : base.last_used_at,
    last_viewed_at: nullableTimestamp(raw.last_viewed_at) ? raw.last_viewed_at : base.last_viewed_at,
    last_patched_at: nullableTimestamp(raw.last_patched_at) ? raw.last_patched_at : base.last_patched_at,
    // An unknowable age anchors at now: the record's inactivity clock starts
    // today instead of counting from epoch.
    created_at: validTimestamp(raw.created_at) ? raw.created_at : base.created_at,
    state: raw.state === 'stale' || raw.state === 'archived' ? raw.state : 'active',
    pinned: bool(raw.pinned, base.pinned),
    archived_at: nullableTimestamp(raw.archived_at) ? raw.archived_at : base.archived_at,
    quality_score: typeof raw.quality_score === 'number' && Number.isFinite(raw.quality_score) ? raw.quality_score : undefined,
    quality_warn: typeof raw.quality_warn === 'boolean' ? raw.quality_warn : undefined,
    feedback_score: typeof raw.feedback_score === 'number' && Number.isFinite(raw.feedback_score) ? raw.feedback_score : undefined,
    feedback_warn: typeof raw.feedback_warn === 'boolean' ? raw.feedback_warn : undefined,
    support_reads: normalizeSupportReads(raw.support_reads),
    view_days: normalizeViewDays(raw.view_days),
  }
}

/** Rolling load buckets: keep enough days for the 30-day view plus one grace month. */
export const VIEW_WINDOW_DAYS = 60

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

/** Sanitize per-day load buckets; an absent field stays unmeasured, a present empty object is measured zero. */
function normalizeViewDays(value: unknown): Record<string, number> | undefined {
  if (value === undefined || value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const entries = Object.entries(value as Record<string, unknown>)
  // A present empty object is the explicit "record created, window measured, zero loads" state.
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

/** Day key in UTC; the bucket is a bounded rolling window, not a calendar report. */
function dayKey(at: Date): string {
  return at.toISOString().slice(0, 10)
}

function pruneViewDays(days: Record<string, number>, now: Date): Record<string, number> {
  const cutoff = new Date(now.getTime() - VIEW_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10)
  const out: Record<string, number> = {}
  for (const [key, count] of Object.entries(days)) {
    if (key >= cutoff) out[key] = count
  }
  return out
}


/** Sidecar bound: a pathological path set must not grow the usage file forever. */
export const MAX_SUPPORT_READ_PATHS = 200

/** Sanitize the per-support-file read counts: non-negative finite numbers under
 * non-empty, bounded, non-traversal path keys. An unusable value drops the whole
 * map (absence over a poisoned count). */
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

/** Parse a raw usage sidecar; malformed content reads as empty (best-effort telemetry). */
function parseUsage(raw: string | null): UsageMap {
  const map: UsageMap = new Map()
  if (raw === null) return map
  try {
    const parsed = JSON.parse(raw) as unknown
    // V6-20 (0.3.37): a top-level ARRAY must not fold into "0"/"1" phantom
    // skill records and be persisted as an object map (parseSuppressed /
    // normalizeUsageRecord already guard their entry shapes — this is the
    // missing top-level guard).
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return map
    for (const [name, record] of Object.entries(parsed as Record<string, unknown>)) {
      map.set(name, normalizeUsageRecord(record))
    }
  } catch {
    // Malformed sidecar is treated as empty.
  }
  return map
}

export async function loadUsage(root: string, io: EvolutionIoLike = nodeEvolutionIo()): Promise<UsageMap> {
  return await loadUsageFrom(fileSidecarMedium(io, usageFile(root)))
}

/** Read one usage body from its medium (SYS-G4-R7: the v2 domain or the file). */
export async function loadUsageFrom(medium: SidecarMedium): Promise<UsageMap> {
  return parseUsage(await medium.read())
}

/** The usage sidecar's accepted schema version. The writer still emits NO
 * `version` key (P2-5): the guard protects a body a NEWER runtime wrote — which
 * is exactly the file left behind after that runtime upgraded. */
const USAGE_FILE_VERSION = 1

/** The two unusable-body shapes the quarantine messages distinguish: the whole
 * file (unparsable JSON / array / scalar) and per-entry damage. */
type UsageCorruptCause =
  | { readonly kind: 'file' }
  | { readonly kind: 'entries'; readonly bad: readonly string[] }

/** One sidecar record is malformed when it is not a JSON object: `null`,
 * scalars and arrays all fail the per-record shape. */
const malformedEntry = (value: unknown): boolean => !isRecord(value)

/** `N malformed entry/entries (a, b, …)` — the prefix the two per-entry
 * quarantine messages share. */
function malformedEntriesPhrase(bad: readonly string[]): string {
  return `${bad.length} malformed entr${bad.length === 1 ? 'y' : 'ies'} (${bad.slice(0, 5).join(', ')})`
}

/** Persist the map in the sidecar's established shape (insertion order, 2-space JSON). */
function encodeUsage(map: UsageMap): string {
  return JSON.stringify(Object.fromEntries(map.entries()), null, 2)
}

/**
 * Decode a usage body for the RMW writer (rc.50 P2-2 / P2-9 / V6-20 / A2-11).
 * Whole-file damage and per-entry damage are kept APART because their
 * quarantine messages differ; the policy itself (copy the bytes, report, then
 * continue — with the whole file restarting empty and the per-entry case
 * keeping the good entries) is the shared `quarantine-heal` posture.
 * @param current - the non-null body read inside the transaction.
 */
function decodeUsageForWrite(current: string): SidecarDecode<UsageMap, UsageCorruptCause> {
  let parsed: Record<string, unknown> | null = null
  try {
    const probe = JSON.parse(current) as unknown
    if (isRecord(probe)) parsed = probe
  } catch { parsed = null }
  // V6-20 (0.3.37): an ARRAY/scalar top level must never fold into "0"/"1"
  // phantom records — the shape every per-entry guard already had, missing only
  // at the top level.
  if (parsed === null) return { kind: 'corrupt', cause: { kind: 'file' } }
  const body = parsed
  // A2-11 (v18): a newer on-disk version is never downgraded by this writer
  // (a skill literally named `version` holds an object, not a number, so this
  // cannot false-positive on a usage map).
  const version = newerThanSupported(body, USAGE_FILE_VERSION)
  if (version !== undefined) return { kind: 'future', version }
  // P2-9 (v19): a malformed ENTRY is quarantined and the good entries continue
  // to be served; v18's whole-file freeze made every later RMW a silent no-op.
  const bad = Object.keys(body).filter(name => malformedEntry(body[name]))
  const state: UsageMap = new Map()
  for (const [name, record] of Object.entries(body)) {
    if (malformedEntry(record)) continue
    state.set(name, normalizeUsageRecord(record))
  }
  return bad.length === 0 ? { kind: 'ok', state } : { kind: 'salvage', state, cause: { kind: 'entries', bad } }
}

/**
 * Atomic read-modify-write on the usage sidecar (rc.50 P2-2): `task` receives
 * the map parsed from the current on-disk state and may mutate it; the result
 * is persisted inside the backend's transact. The node backend serializes in
 * this process only — cross-process exclusion is HomeAuthority's job, not this
 * helper's. Callers keep their own single-process serialize chain as the second layer.
 *
 * Corruption posture (v21 L-1, P1-3): `quarantine-heal` — the shared policy in
 * json-sidecar.ts. A malformed sidecar is never overwritten by the RMW: the
 * original bytes are copied to `.corrupt`, the refusal is reported, and the
 * task runs on the recovered state (whole-file damage restarts empty; damaged
 * entries are dropped and the rest keep serving). A FAILED rescue copy refuses
 * the write — the bytes on disk stay the only recovery source (v21 L-2).
 */
export interface UsageMutateOptions {
  /** Optional family fence; all usage RMW runs inside it. */
  fence?: { run<T>(body: () => Promise<T>): Promise<T> } | undefined
  /** P2-9 (v19): called when malformed entries had to be quarantined before the
   * task could run. The guard preserves bytes AND keeps the facility working;
   * this callback is how that stays observable. */
  onQuarantine?: ((message: string) => void) | undefined
}

export async function mutateUsage(
  root: string,
  io: EvolutionIoLike,
  task: (map: UsageMap) => void | Promise<void>,
  options: UsageMutateOptions = {},
): Promise<void> {
  await mutateUsageOn(fileSidecarMedium(io, usageFile(root), options.fence), task, options)
}

/**
 * The medium form of {@link mutateUsage}: the file writer above and the v2
 * store domain share this ONE read-modify-write implementation (SYS-G4-R7).
 * @param medium - where the usage body lives.
 * @param task - the in-transaction mutation of the map.
 * @param options - the family fence is part of the medium; the rest is reporting.
 */
export async function mutateUsageOn(
  medium: SidecarMedium,
  task: (map: UsageMap) => void | Promise<void>,
  options: UsageMutateOptions = {},
): Promise<void> {
  const file = medium.label
  const corruptFile = `${file}.corrupt`
  await transactSidecarOn<UsageMap, UsageCorruptCause>(
    medium,
    {
      posture: 'quarantine-heal',
      fresh: () => new Map<string, UsageRecord>(),
      decode: decodeUsageForWrite,
      encode: encodeUsage,
      // S3-5 (J-6): the future-version refusal is reported even when the caller
      // supplied no callback — the one artifact whose version refusal used to
      // go unreported. The healing messages stay observable only through
      // `onQuarantine` (P2-9), exactly as before.
      report: (stage, message) => {
        if (stage === 'future-version') {
          if (options.onQuarantine !== undefined) options.onQuarantine(message)
          else console.warn(message)
        } else {
          options.onQuarantine?.(message)
        }
      },
      messages: {
        futureVersion: version => `usage sidecar ${file} carries schema version ${String(version)} (> this runtime) — writes stay frozen and the bytes preserved until the runtime is upgraded`,
        quarantineFailed: cause => cause.kind === 'file'
          ? `usage sidecar ${file} is unreadable; the .corrupt copy could not be written — refusing this write so the original bytes stay recoverable (telemetry is frozen until the file is recovered manually)`
          : `usage sidecar ${file} carried ${malformedEntriesPhrase(cause.bad)}; the .corrupt copy could not be written — refusing this write so the original bytes stay recoverable`,
        healed: cause => cause.kind === 'file'
          ? `usage sidecar ${file} is unreadable (unparsable JSON or wrong top-level shape); the original bytes were copied to ${corruptFile} and the sidecar restarts empty`
          : `usage sidecar ${file} carried ${malformedEntriesPhrase(cause.bad)}; the original bytes were copied to ${corruptFile} and the remaining entries continue to be served`,
      },
    },
    async (map) => {
      await task(map)
      return map
    },
  )
}

/** Curator-owned usage fields (rc.67 K-2): the curator writes ONLY this set —
 * lifecycle state, archive stamp, the six-factor quality pair, and the
 * marker-mirrored pin flag; counters and activity stamps belong to the
 * tool-telemetry side and are never copied by a fold. P2-12 (v39): the
 * combined `applyCuratorFields` wrapper had no production caller (folds go
 * through {@link foldCuratorFields}), so the two field copies below are the
 * whole contract. */

/** Copy only the lifecycle pair (state/archived_at) — see the ownership split
 * rationale above. */
export function applyCuratorLifecycleFields(disk: UsageRecord, curated: UsageRecord): void {
  disk.state = curated.state
  disk.archived_at = curated.archived_at
}

/**
 * Copy the recomputed meta pair (quality_score/quality_warn + the
 * marker-mirrored pin flag) — refreshed tree-wide each run by design, so a
 * concurrent curator run's lifecycle changes are never reverted by them.
 * P1-1 (v15): the feedback pair (`feedback_score`/`feedback_warn`) is
 * deliberately NOT copied — it is feedback-owned (see the field-ownership
 * contract on {@link UsageRecord}) and must survive curator runs untouched.
 */
export function applyCuratorMetaFields(disk: UsageRecord, curated: UsageRecord): void {
  disk.quality_score = curated.quality_score
  disk.quality_warn = curated.quality_warn
  disk.pinned = curated.pinned
}

/**
 * Fold a curator run-start snapshot onto the current on-disk map (rc.67 K-2):
 * each curated record is projected onto its disk peer by copying only the
 * curator-owned fields, so a concurrent tool-side bump between snapshot and
 * save survives. Records absent from the snapshot are left untouched; a
 * curated record with no disk peer is seeded from the snapshot. `stateOwned`
 * (rc.72 H-1) restricts the lifecycle pair to the names this run ACTUALLY
 * transitioned — a concurrent curator run's archive/restore is never reverted
 * by a stale snapshot; without it both pairs apply everywhere.
 */
export function foldCuratorFields(
  disk: UsageMap,
  curated: UsageMap,
  stateOwned?: ReadonlySet<string>,
  runStartStates?: ReadonlyMap<string, string>,
): string[] {
  // A2-4 (v18): names whose lifecycle fold was REFUSED because the on-disk
  // state no longer equals the run-start state (another process moved them).
  const skipped: string[] = []
  for (const [name, record] of curated) {
    const diskRecord = disk.get(name)
    if (!diskRecord) {
      disk.set(name, { ...record })
      continue
    }
    applyCuratorMetaFields(diskRecord, record)
    if (stateOwned === undefined || stateOwned.has(name)) {
      // A2-4 (v18): compare-and-set on the lifecycle pair. The run-start state
      // is the basis this run decided from; a different on-disk state means a
      // concurrent run/process already moved the skill, and its archive or
      // restore must win rather than be reverted to this run's stale snapshot.
      // An unknown start state keeps the previous behavior — the name is in
      // `stateOwned` precisely because this run transitioned it.
      const expected = runStartStates?.get(name)
      if (expected !== undefined && diskRecord.state !== expected) {
        skipped.push(name)
        continue
      }
      applyCuratorLifecycleFields(diskRecord, record)
    }
  }
  return skipped
}

/** Whole-file usage write (V6-37, 0.3.37): this is the ONE path that bypasses
 * the malformed-defense and the transact lock — prefer `mutateUsage` for any
 * read-modify-write so a concurrent writer cannot lose its update and a
 * malformed sidecar stays recoverable. Kept for fixture/test seeding.
 * @internal P3-16 (v14): no production caller (verified by grep); exported for
 * the family's tests only. Do not use it to write the sidecar in new code. */
export async function saveUsage(root: string, map: UsageMap, io: EvolutionIoLike = nodeEvolutionIo()): Promise<void> {
  await io.writeText(usageFile(root), encodeUsage(map))
}

export function getRecord(map: UsageMap, name: string): UsageRecord {
  let record = map.get(name)
  if (!record) {
    record = emptyRecord()
    map.set(name, record)
  }
  return record
}

export function bumpView(map: UsageMap, name: string, when = new Date()): void {
  const record = getRecord(map, name)
  record.view_count += 1
  record.last_viewed_at = when.toISOString()
  const key = dayKey(when)
  const days = record.view_days ?? {}
  days[key] = (days[key] ?? 0) + 1
  record.view_days = pruneViewDays(days, when)
}

/**
 * Loads inside the rolling window, or null when the record predates per-day buckets.
 * @param record - one usage record.
 * @param days - window length in days (default 30).
 * @param now - reference instant (default now).
 * @returns the summed buckets, or null when this record has no bucket evidence.
 */
export function recentViewCount(record: UsageRecord, days = 30, now = new Date()): number | null {
  if (record.view_days === undefined) return null
  const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10)
  let total = 0
  for (const [key, count] of Object.entries(record.view_days)) {
    if (key >= cutoff) total += count
  }
  return total
}

export function bumpUse(map: UsageMap, name: string, when = new Date()): void {
  const record = getRecord(map, name)
  record.use_count += 1
  record.last_used_at = when.toISOString()
}

export function bumpPatch(map: UsageMap, name: string, when = new Date()): void {
  const record = getRecord(map, name)
  record.patch_count += 1
  record.last_patched_at = when.toISOString()
}

/** Count one observed support-file read (design §5.5). The map is created on
 * first evidence only — a skill with no support reads keeps the field absent. */
export function bumpSupportRead(map: UsageMap, name: string, rel: string, when = new Date()): void {
  const record = getRecord(map, name)
  const counts = record.support_reads ?? {}
  counts[rel] = (counts[rel] ?? 0) + 1
  record.support_reads = counts
  // The newest read is the demand clock; reuse the view timestamp so no extra
  // field has to be introduced (a support read IS a read of the skill).
  record.last_viewed_at = when.toISOString()
}

export function markAgentCreated(map: UsageMap, name: string): void {
  getRecord(map, name).created_by = 'agent'
}

export function latestActivityAt(record: UsageRecord): string | null {
  // 0.3.16 (E-46): lexical ISO sorting misorders numeric offsets (+08:00 vs Z
  // for the same instant) — compare by Date.parse; unparseable values count
  // as absent.
  const values = [record.last_used_at, record.last_viewed_at, record.last_patched_at]
    .filter((value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)))
  if (values.length === 0) return null
  return values.reduce((latest, value) => (Date.parse(value) > Date.parse(latest) ? value : latest))
}

/** Days between an ISO timestamp (falling back to `created`) and `now`. An
 * unparseable date counts as 0 days: NaN silently froze every age comparison
 * (A2-9). */
export function daysSinceIso(iso: string | null, created: string, nowMs: number): number {
  const t = Date.parse(iso ?? created)
  if (!Number.isFinite(t)) return 0
  return (nowMs - t) / 86_400_000
}

/** Idle days of one skill since its lifecycle age anchor (`last activity ??
 * created_at`) — the SAME anchor the curator's transitions use, so the
 * maintenance view and the lifecycle can never disagree about staleness. */
export function idleDays(record: UsageRecord, now: Date = new Date()): number {
  return daysSinceIso(latestActivityAt(record), record.created_at, now.getTime())
}

/**
 * Whether the library has ANY observed read evidence (C observation window):
 * reads were invisible to the usage sidecar before A2, so `view_count` zero
 * means "never read" ONLY after the first observed read exists anywhere in
 * the map. Before that, churn-based signals (write-ghost) are untrustworthy
 * and callers must suppress them. Pure and derived — never persisted.
 */
export function usageObserved(usage: ReadonlyMap<string, UsageRecord>): boolean {
  for (const record of usage.values()) {
    if (record.view_count > 0) return true
  }
  return false
}

/**
 * Curator suppression sidecar: built-in skills the curator has archived stay
 * suppressed across re-seeds, so the lifecycle never fights a re-created
 * bundled skill. Best-effort load/save, mirroring the usage sidecar posture.
 * Versioned shape ({ version, names }) with legacy plain-array compat.
 */
export const SUPPRESSED_FILE_VERSION = 1

export function suppressedFile(root: string): string {
  return join(root, '.curator-suppressed.json')
}

export async function loadSuppressedNames(root: string, io: EvolutionIoLike = nodeEvolutionIo()): Promise<ReadonlySet<string>> {
  return await loadSuppressedFrom(fileSidecarMedium(io, suppressedFile(root)))
}

/** Read one suppression body from its medium (SYS-G4-R7). */
export async function loadSuppressedFrom(medium: SidecarMedium): Promise<ReadonlySet<string>> {
  return parseSuppressed(await medium.read())
}

/** Read names out of an already-parsed body; anything else reads as empty.
 * The legacy plain-array shape stays readable (B2 read compat). */
function suppressedNamesFromParsed(parsed: unknown): Set<string> {
  const names = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray((parsed as { names?: unknown }).names)
      ? (parsed as { names: unknown[] }).names
      : []
  return new Set(names.filter((entry): entry is string => typeof entry === 'string'))
}

function parseSuppressed(raw: string | null): Set<string> {
  if (raw === null) return new Set()
  try {
    return suppressedNamesFromParsed(JSON.parse(raw) as unknown)
  } catch {
    // Malformed sidecar is treated as empty. Suppression is best-effort.
    return new Set()
  }
}

/** The suppression sidecar's written shape: v1 `{ version, names }`, sorted. */
function encodeSuppressed(names: ReadonlySet<string>): string {
  return JSON.stringify({ version: SUPPRESSED_FILE_VERSION, names: [...names].sort() }, null, 2)
}

/** Decode a suppression body for a writer. An unparsable body is the corrupt
 * case (the posture decides: overwrite for the plain writer, freeze for the
 * RMW writer); an array is the legacy v1 shape and a null/scalar body carries
 * no names — exactly what `parseSuppressed` has always answered. */
function decodeSuppressedForWrite(current: string): SidecarDecode<Set<string>, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(current) as unknown
  } catch (error) {
    return { kind: 'corrupt', cause: error }
  }
  // V24-09 (v24): a newer on-disk version is never downgraded. `parseSuppressed`
  // deliberately ignores `version`; the guard reads it directly so an unknown
  // future shape (carrying fields this runtime does not know) keeps its bytes
  // instead of being rewritten back to the v1 shape.
  const version = newerThanSupported(parsed, SUPPRESSED_FILE_VERSION)
  if (version !== undefined) return { kind: 'future', version }
  return { kind: 'ok', state: suppressedNamesFromParsed(parsed) }
}

/** The one wording both suppression writers use for a newer on-disk schema. */
function futureSuppressedMessage(file: string, version: number): string {
  return `suppression sidecar ${file} declares version ${String(version)} (newer than ${SUPPRESSED_FILE_VERSION}); not overwritten`
}

/**
 * Plain wholesale write of the suppression sidecar (tests and fixture seeding).
 * @internal S2.4 (PLAN 2026-09-16, audit P2-31): NO production consumer
 * (verified by grep; production suppressions go through
 * {@link updateSuppressedNames}) — exported for the family's tests only. Do
 * not use it to write the sidecar in new code.
 *
 * The write rides the shared sidecar carrier ({@link transactFenced}: the same
 * lock the RMW writer uses), not the former naked read → `io.writeText`: that
 * form was an unserialized read-modify-write — the last `saveSuppressedNames`
 * in this file with no lock, while its sibling `saveUsage` already carried the
 * `@internal` test-only note. Version discipline is unchanged (V24-09 /
 * S2-14): a read failure surfaces (S2-14: an unreadable sidecar is never
 * written over — `readText` answers null only for a MISSING path), a newer
 * on-disk schema is warned about and preserved byte-for-byte, and a malformed
 * sidecar is still overwritten with the v1 shape (the historical plain-writer
 * `overwrite` posture).
 */
export async function saveSuppressedNames(
  root: string,
  names: ReadonlySet<string>,
  io: EvolutionIoLike = nodeEvolutionIo(),
): Promise<void> {
  const file = suppressedFile(root)
  await transactSidecar<Set<string>, unknown>(
    {
      io,
      path: file,
      posture: 'overwrite',
      fresh: () => new Set<string>(),
      decode: decodeSuppressedForWrite,
      encode: encodeSuppressed,
      report: (_stage, message) => {
        console.warn(message)
      },
      messages: { futureVersion: version => futureSuppressedMessage(file, version) },
    },
    // A wholesale write: the given names replace whatever the body held.
    () => new Set(names),
  )
}

/**
 * Atomic read-modify-write on the suppression sidecar (rc.50 P2-2): `task`
 * receives the set parsed from the current on-disk state and may mutate it;
 * the result is persisted inside the same transact so a second process
 * sharing DSH_HOME cannot interleave its RMW. Best-effort posture unchanged.
 *
 * Corrupt-body posture: `preserve-freeze` (P1-3). A body this writer cannot
 * parse is NEVER overwritten — the bytes stay on disk until repaired, and the
 * freeze now says so instead of looking like a dead pipeline (C7-04). A newer
 * on-disk version is preserved the same way (V24-09 / S2-14).
 */
export async function updateSuppressedNames(
  root: string,
  io: EvolutionIoLike,
  task: (names: Set<string>) => void | Promise<void>,
): Promise<void> {
  await updateSuppressedOn(fileSidecarMedium(io, suppressedFile(root)), task)
}

/**
 * The medium form of {@link updateSuppressedNames} (SYS-G4-R7): the file writer
 * and the v2 store domain share this ONE read-modify-write implementation.
 * @param medium - where the suppression body lives.
 * @param task - the in-transaction mutation of the name set.
 */
export async function updateSuppressedOn(
  medium: SidecarMedium,
  task: (names: Set<string>) => void | Promise<void>,
): Promise<void> {
  const file = medium.label
  await transactSidecarOn<Set<string>, unknown>(
    medium,
    {
      posture: 'preserve-freeze',
      fresh: () => new Set<string>(),
      decode: decodeSuppressedForWrite,
      encode: encodeSuppressed,
      report: (_stage, message) => {
        console.warn(message)
      },
      messages: {
        futureVersion: version => futureSuppressedMessage(file, version),
        refused: cause => `suppression sidecar ${file} is unreadable (${cause instanceof Error ? cause.message : String(cause)}); writes stay frozen and the bytes are preserved until it is repaired`,
      },
    },
    async (names) => {
      await task(names)
      return names
    },
  )
}

/** The usage sidecar's file name (manifest/snapshot key). */
export const USAGE_SIDECAR_NAME = '.usage.json'
/** The suppression sidecar's file name (manifest/snapshot key). */
export const SUPPRESSED_SIDECAR_NAME = '.curator-suppressed.json'

/**
 * SYS-G4-R7: the two JSON sidecars as a DOMAIN port.
 *
 * The skill library and its consumers used to receive an `EvolutionIoLike`
 * wrapper that mapped these two file paths into MVCC domains — a second
 * thirteen-method IO implementation. The library only ever needed these five
 * operations, so it takes them explicitly now: the file implementation below
 * (legacy homes) and the v2 store-domain implementation are the only two, and a
 * consumer never sees a path-mapping seam again.
 */
export interface SkillSidecars {
  /** Read the usage map. */
  loadUsage(): Promise<UsageMap>
  /** Atomic read-modify-write of the usage map. */
  mutateUsage(task: (map: UsageMap) => void | Promise<void>, options?: UsageMutateOptions): Promise<void>
  /** Read the curator-suppressed name set. */
  loadSuppressed(): Promise<ReadonlySet<string>>
  /** Atomic read-modify-write of the suppressed name set. */
  updateSuppressed(task: (names: Set<string>) => void | Promise<void>): Promise<void>
  /** Whether `name` is one of the sidecar files (snapshot/restore routing). */
  owns(name: string): boolean
  /** Raw sidecar body by file name, null when absent. */
  read(name: string): Promise<string | null>
  /** Replace one sidecar body by file name. */
  write(name: string, text: string): Promise<void>
  /** Drop one sidecar body by file name. */
  remove(name: string): Promise<void>
}

/** The file-backed sidecar pair (legacy: home with a real `skills/` directory). */
export function fileSkillSidecars(root: string, io: EvolutionIoLike): SkillSidecars {
  const usage = (): SidecarMedium => fileSidecarMedium(io, usageFile(root))
  const suppressed = (): SidecarMedium => fileSidecarMedium(io, suppressedFile(root))
  const pathOf = (name: string): string => join(root, name)
  return {
    loadUsage: async () => await loadUsageFrom(usage()),
    mutateUsage: async (task, options) => { await mutateUsageOn(usage(), task, options) },
    loadSuppressed: async () => await loadSuppressedFrom(suppressed()),
    updateSuppressed: async task => { await updateSuppressedOn(suppressed(), task) },
    owns: name => name === USAGE_SIDECAR_NAME || name === SUPPRESSED_SIDECAR_NAME,
    read: async name => await io.readText(pathOf(name)),
    write: async (name, text) => { await io.writeText(pathOf(name), text) },
    remove: async name => { await io.remove(pathOf(name)) },
  }
}

/** The v2 store-domain sidecar pair; the value shape stays the migrated `{text}` document. */
export function storeSkillSidecars(root: string, service: StoreServiceSource, io: EvolutionIoLike): SkillSidecars {
  const domainOf = (name: string): 'usage' | 'suppressed' => name === USAGE_SIDECAR_NAME ? 'usage' : 'suppressed'
  const serviceOf = (): StoreService => {
    const resolved = resolveStoreService(service)
    if (resolved === undefined) throw new Error('skill-store: evolutionStore service is required while the v2 store is active')
    return resolved
  }
  const textOf = (value: unknown): string | null => {
    if (value === null || value === undefined) return null
    const text = (value as { text?: unknown }).text
    if (typeof text !== 'string') throw new Error('usage sidecar: the domain value is not a {text} document')
    return text
  }
  const medium = (name: string): SidecarMedium => {
    const domain = domainOf(name)
    return {
      label: join(root, name),
      read: async () => textOf((await serviceOf().query('usage.rw', [domain])).snapshot.domains[domain]),
      transact: async task => {
        await serviceOf().command({
          commandId: 'usage.rw',
          domains: [domain],
          source: 'command',
          change: async current => {
            const next = await task(textOf(current.domains[domain]))
            return { [domain]: next === null ? null : { text: next } }
          },
        })
      },
      // The recovery copy stays a real file beside the home (the migration's
      // documented one-shot export): the store has no `.corrupt` sibling.
      quarantine: async bytes => await io.writeText(`${join(root, name)}.corrupt`, bytes).then(() => true, () => false),
    }
  }
  return {
    loadUsage: async () => await loadUsageFrom(medium(USAGE_SIDECAR_NAME)),
    mutateUsage: async (task, options) => { await mutateUsageOn(medium(USAGE_SIDECAR_NAME), task, options) },
    loadSuppressed: async () => await loadSuppressedFrom(medium(SUPPRESSED_SIDECAR_NAME)),
    updateSuppressed: async task => { await updateSuppressedOn(medium(SUPPRESSED_SIDECAR_NAME), task) },
    owns: name => name === USAGE_SIDECAR_NAME || name === SUPPRESSED_SIDECAR_NAME,
    read: async name => await medium(name).read(),
    write: async (name, text) => {
      await serviceOf().command({ commandId: 'usage.rw', domains: [domainOf(name)], source: 'command', change: () => ({ [domainOf(name)]: { text } }) })
    },
    remove: async name => {
      await serviceOf().command({ commandId: 'usage.rw', domains: [domainOf(name)], source: 'command', change: () => ({ [domainOf(name)]: null }) })
    },
  }
}