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
function safeAt(value: number | undefined, fallback: number): number {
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

function dayKeyOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}
function pruneViewDays(days: Record<string, number>, at: number): Record<string, number> {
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

/** Batch mutation input for `UsageService.apply` (one read-modify-write cycle, one B tx). */
export type UsageMutationKind = 'view' | 'support' | 'use' | 'patch' | 'created' | 'archived' | 'restored'
export interface UsageMutation {
  kind: UsageMutationKind
  skillId: string
  /** Support-file relative path; required for `support`. */
  rel?: string | undefined
  /** Epoch ms for this mutation (default: the batch `at` / home clock). */
  at?: number | undefined
  /** `created` only: explicit authorship; otherwise derived from `origin !== 'foreground'` (old `ensureRecordCreated`). */
  agentCreated?: boolean | undefined
  /** `created` only: the write plan origin; any non-foreground origin marks `created_by='agent'` (unless `agentCreated` says otherwise). */
  origin?: string | undefined
  /** `view`/`support` only: false = creation-free observation (old `observeRead`/`recordSupportRead`); default true. */
  create?: boolean | undefined
}
export interface UsageBumpOptions {
  actor?: Actor | undefined
  at?: number | undefined
  /** Session that triggered the observation; required for `sessionScoped` gating. */
  sessionId?: string | undefined
  create?: boolean | undefined
}
export interface MarkCreatedOptions extends UsageBumpOptions {
  agentCreated?: boolean | undefined
  origin?: string | undefined
}
export interface UsageBumpResult {
  written: boolean
  /** Why nothing was written: disabled switch, session-scoped skip, absent record, no state change, or bad input. */
  reason?: 'disabled' | 'session-scoped' | 'missing' | 'noop' | 'invalid'
  txId?: string
  rev?: number
  ops?: number
}

export interface UsageServiceOptions {
  /** Override `skills.usage.enabled` (rows/G4 may construct the service disabled). */
  enabled?: boolean | undefined
  /** Override `skills.usage.sessionScoped`. */
  sessionScoped?: boolean | undefined
  /** Session-eligibility probe for `sessionScoped`; the platform/tool-events row supplies it from tool scope. */
  sessionAudited?: ((sessionId: string) => boolean) | undefined
  /** Override `skills.usage.supportReadToolNames`. */
  supportReadToolNames?: readonly string[] | undefined
}

interface Working {
  record: UsageRecord
  expectRev: number | null
  present: boolean
  changed: boolean
}
interface MutationOutcome {
  changed: boolean
  absent?: boolean
}
interface RowPair {
  all?: UsageRow | undefined
  legacy?: UsageRow | undefined
}

function configBool(host: DomainHost, key: string, fallback: boolean): boolean {
  const value = host.config.get<unknown>(key)
  return typeof value === 'boolean' ? value : fallback
}

function groupUsageRows(rows: readonly UsageRow[]): Map<string, RowPair> {
  const groups = new Map<string, RowPair>()
  for (const row of rows) {
    if (!row.key.startsWith('skill:')) continue
    const skillId = row.key.slice('skill:'.length)
    const pair = groups.get(skillId) ?? {}
    if (row.window === 'all') pair.all = row
    else if (row.window === 'legacy') pair.legacy = row
    else continue
    groups.set(skillId, pair)
  }
  return groups
}

/** `count` column mirror: a safe non-negative integer view_count; non-safe values fall back to 0. */
function mirrorCount(viewCount: number): number {
  return Number.isInteger(viewCount) && viewCount >= 0 && viewCount <= Number.MAX_SAFE_INTEGER ? viewCount : 0
}

/** Latest `skill.archive` tx at for a skill that currently has live archive rows (archived_at fallback). */
function archiveTxIso(reader: HomeReader, skillId: string): string | null {
  let best: number | null = null
  for (const row of reader.listPaths({ kind: 'archive', skillId })) {
    if (row.updatedTx === null) continue
    const tx = reader.getTx(row.updatedTx)
    if (tx === null || tx.kind !== 'skill.archive') continue
    if (best === null || tx.at > best) best = tx.at
  }
  return best === null ? null : new Date(best).toISOString()
}

/** Normalize one mutation (trimmed skill id, resolved timestamp, authorship); returns null for bad input. */
function prepareMutation(mutation: UsageMutation, defaultAt: number): (UsageMutation & { skillId: string; at: number; agentCreated: boolean; create: boolean }) | null {
  if (typeof mutation !== 'object' || mutation === null) return null
  const skillId = typeof mutation.skillId === 'string' ? mutation.skillId.trim() : ''
  if (skillId === '') return null
  const at = safeAt(mutation.at, defaultAt)
  const agentCreated = typeof mutation.agentCreated === 'boolean' ? mutation.agentCreated : mutation.origin !== undefined && mutation.origin !== 'foreground'
  const create = typeof mutation.create === 'boolean' ? mutation.create : true
  return { ...mutation, skillId, at, agentCreated, create }
}

export class UsageService {
  readonly #host: DomainHost
  readonly #sessionAudited: ((sessionId: string) => boolean) | undefined
  readonly enabled: boolean
  readonly sessionScoped: boolean
  readonly supportReadToolNames: readonly string[]

  constructor(host: DomainHost, opts: UsageServiceOptions = {}) {
    this.#host = host
    this.enabled = typeof opts.enabled === 'boolean' ? opts.enabled : configBool(host, USAGE_CONFIG.enabled, true)
    this.sessionScoped = typeof opts.sessionScoped === 'boolean' ? opts.sessionScoped : configBool(host, USAGE_CONFIG.sessionScoped, false)
    this.#sessionAudited = opts.sessionAudited
    const rawTools = opts.supportReadToolNames ?? host.config.get<unknown>(USAGE_CONFIG.supportReadToolNames)
    this.supportReadToolNames = Array.isArray(rawTools) && rawTools.every((item) => typeof item === 'string') ? [...(rawTools as string[])] : [...DEFAULT_SUPPORT_READ_TOOL_NAMES]
  }

  /** Normalize a raw record (static alias so oracle callers can use `UsageService.normalize`). */
  static normalize(record: unknown, nowMs?: number): UsageRecord {
    return normalizeUsageRecord(record, nowMs)
  }

  /* ---------------- reads (DB only; never write) ---------------- */

  /** Normalized record for one skill: `window='all'`, else `legacy`, else the empty baseline. */
  usageOf(skillId: string): UsageRecord {
    if (!this.enabled) return emptyRecord(this.#host.now())
    const id = skillId.trim()
    return this.#host.home.read((reader) => this.#usageOf(reader, id, this.#host.now()))
  }

  /** All skill records (`all` preferred over `legacy` per skill), key = skill id. Empty when disabled. */
  allUsage(): UsageMap {
    if (!this.enabled) return new Map()
    return this.#host.home.read((reader) => this.#usageMap(reader, true, this.#host.now()))
  }

  /** Whether any usage row exists for this skill (creation-free observation gate). */
  hasUsage(skillId: string): boolean {
    if (!this.enabled) return false
    const key = `skill:${skillId.trim()}`
    return this.#host.home.read((reader) => reader.getUsage({ prefix: 'skill:' }).some((row) => row.key === key))
  }

  /** Rolling window count for one skill (null when the record has no bucket evidence). */
  recentViewCount(skillId: string, days = 30): number | null {
    return recentViewCount(this.usageOf(skillId), days, this.#host.now())
  }

  /** Latest activity timestamp for one skill (Date.parse comparison; null when none). */
  latestActivityAt(skillId: string): string | null {
    return latestActivityAt(this.usageOf(skillId))
  }

  /** Idle days for one skill (`latest activity ?? created_at` against the home clock). */
  idleDays(skillId: string): number {
    return idleDays(this.usageOf(skillId), this.#host.now())
  }

  /** Whether any skill in the library has `view_count > 0` (observation window; false when disabled). */
  usageObserved(): boolean {
    if (!this.enabled) return false
    return this.#host.home.read((reader) => usageObserved(this.#usageMap(reader, false, this.#host.now())))
  }

  /** Curator-suppressed names from `meta('curator.suppressed')` (old `.curator-suppressed.json` semantics). */
  suppressed(): SuppressedRead {
    return this.#host.home.read((reader) => parseSuppressed(reader.getMeta(SUPPRESSED_META_KEY)))
  }

  #usageOf(reader: HomeReader, skillId: string, nowMs: number): UsageRecord {
    const pair = groupUsageRows(reader.getUsage({ prefix: 'skill:' })).get(skillId)
    const row = pair?.all ?? pair?.legacy ?? null
    const record = normalizeUsageRecord(row?.meta, nowMs)
    if (record.archived_at === null) {
      const iso = archiveTxIso(reader, skillId)
      if (iso !== null) record.archived_at = iso
    }
    return record
  }

  #usageMap(reader: HomeReader, resolveArchive: boolean, nowMs: number): UsageMap {
    const out: UsageMap = new Map()
    for (const [skillId, pair] of groupUsageRows(reader.getUsage({ prefix: 'skill:' }))) {
      const row = pair.all ?? pair.legacy
      if (row === undefined) continue
      const record = normalizeUsageRecord(row.meta, nowMs)
      if (resolveArchive && record.archived_at === null) {
        const iso = archiveTxIso(reader, skillId)
        if (iso !== null) record.archived_at = iso
      }
      out.set(skillId, record)
    }
    return out
  }

  /* ---------------- writes (usage.bump B tx via home.state) ---------------- */

  /** Batch read-modify-write: one `usage.bump` B tx for every changed skill in the batch (STALE retried). */
  async apply(mutations: readonly UsageMutation[], opts: UsageBumpOptions = {}): Promise<UsageBumpResult> {
    if (!this.enabled) return { written: false, reason: 'disabled' }
    const actor: Actor = opts.actor ?? { type: 'system' }
    const defaultAt = safeAt(opts.at, this.#host.now())
    const prepared: Array<UsageMutation & { skillId: string; at: number; agentCreated: boolean; create: boolean }> = []
    for (const mutation of mutations) {
      const normalized = prepareMutation(mutation, defaultAt)
      if (normalized !== null) prepared.push(normalized)
    }
    if (prepared.length === 0) return { written: false, reason: 'invalid' }
    const allowed = prepared.filter((mutation) => this.#sessionAllows(mutation, opts.sessionId))
    if (allowed.length === 0) return { written: false, reason: 'session-scoped' }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { ops, absent } = this.#buildOps(allowed)
      if (ops.length === 0) return { written: false, reason: absent > 0 ? 'missing' : 'noop' }
      try {
        const receipt = await this.#host.home.state({ kind: 'usage.bump', actor, usage: ops })
        return { written: true, txId: receipt.txId, rev: receipt.rev, ops: ops.length }
      } catch (error) {
        if (isEvolutionError(error) && error.code === 'STALE' && attempt < 2) continue
        throw error
      }
    }
    throw new EvolutionError('STALE', { reason: 'usage-bump-retry-exhausted' })
  }

  /** Read observation: `view_count+1`, `last_viewed_at`, UTC day bucket, 60-day prune (old `bumpView`). */
  async bumpView(skillId: string, opts: UsageBumpOptions = {}): Promise<UsageBumpResult> {
    return this.apply([{ kind: 'view', skillId, ...(opts.create === undefined ? {} : { create: opts.create }) }], opts)
  }

  /** Support-file read observation: `support_reads[rel]+1`, `last_viewed_at` (old `bumpSupportRead`). */
  async bumpSupportRead(skillId: string, rel: string, opts: UsageBumpOptions = {}): Promise<UsageBumpResult> {
    return this.apply([{ kind: 'support', skillId, rel, ...(opts.create === undefined ? {} : { create: opts.create }) }], opts)
  }

  /** Use counter (old `bumpUse`; no producer in 0.69.1, field preserved). */
  async bumpUse(skillId: string, opts: UsageBumpOptions = {}): Promise<UsageBumpResult> {
    return this.apply([{ kind: 'use', skillId }], opts)
  }

  /** Content mutation counter: `patch_count+1`, `last_patched_at` (old `bumpPatch`; no-op writes must not call it). */
  async bumpPatch(skillId: string, opts: UsageBumpOptions = {}): Promise<UsageBumpResult> {
    return this.apply([{ kind: 'patch', skillId }], opts)
  }

  /**
   * Ensure a record exists at creation time (old `ensureRecordCreated`/`markAgentCreated`): a new
   * record gets `created_at=now` and `created_by='agent'` for non-foreground origins; it NEVER
   * bumps `patch_count`. An existing record only gets its authorship marking (when agent-created).
   */
  async markCreated(skillId: string, opts: MarkCreatedOptions = {}): Promise<UsageBumpResult> {
    return this.apply(
      [{ kind: 'created', skillId, ...(opts.agentCreated === undefined ? {} : { agentCreated: opts.agentCreated }), ...(opts.origin === undefined ? {} : { origin: opts.origin }) }],
      opts,
    )
  }

  /** Archive transition: `state='archived'`, `archived_at=now` on an existing record; never bumps patch (old `markArchived`). */
  async markArchived(skillId: string, opts: UsageBumpOptions = {}): Promise<UsageBumpResult> {
    return this.apply([{ kind: 'archived', skillId }], opts)
  }

  /** Restore transition: clear `archived_at` and set `state='active'` on an existing record; no counter changes. */
  async markRestored(skillId: string, opts: UsageBumpOptions = {}): Promise<UsageBumpResult> {
    return this.apply([{ kind: 'restored', skillId }], opts)
  }

  #sessionAllows(mutation: { kind: UsageMutationKind }, sessionId: string | undefined): boolean {
    if (!this.sessionScoped) return true
    // Old usage/index.ts:139 gated EVERY observed session event with sessionAudited; tool-write
    // telemetry (patch/create/archive/restore/use) never passed through that listener.
    if (mutation.kind !== 'view' && mutation.kind !== 'support') return true
    if (sessionId === undefined) return false
    return this.#sessionAudited?.(sessionId) === true
  }

  #buildOps(mutations: ReadonlyArray<UsageMutation & { skillId: string; at: number; agentCreated: boolean; create: boolean }>): { ops: UsageOp[]; absent: number } {
    const rows = this.#host.home.read((reader) => reader.getUsage({ prefix: 'skill:' }))
    const groups = groupUsageRows(rows)
    const working = new Map<string, Working>()
    let absent = 0
    for (const mutation of mutations) {
      const key = `skill:${mutation.skillId}`
      let state = working.get(key)
      if (state === undefined) {
        const pair = groups.get(mutation.skillId)
        const row = pair?.all ?? pair?.legacy ?? null
        state = {
          record: row !== null ? normalizeUsageRecord(row.meta, mutation.at) : emptyRecord(mutation.at),
          expectRev: pair?.all?.updatedRev ?? null,
          present: row !== null,
          changed: false,
        }
        working.set(key, state)
      }
      const outcome = this.#applyMutation(state, mutation)
      if (outcome.changed) state.changed = true
      if (outcome.absent === true) absent += 1
    }
    const ops: UsageOp[] = []
    for (const [key, state] of working) {
      if (!state.changed) continue
      ops.push({ key, window: 'all', count: mirrorCount(state.record.view_count), expectRev: state.expectRev, meta: state.record })
    }
    return { ops, absent }
  }

  #applyMutation(state: Working, mutation: UsageMutation & { skillId: string; at: number; agentCreated: boolean; create: boolean }): MutationOutcome {
    const record = state.record
    const iso = new Date(mutation.at).toISOString()
    switch (mutation.kind) {
      case 'view': {
        if (!state.present && !mutation.create) return { changed: false, absent: true }
        record.view_count += 1
        record.last_viewed_at = iso
        const days = record.view_days ?? {}
        const key = dayKeyOf(mutation.at)
        days[key] = (days[key] ?? 0) + 1
        record.view_days = pruneViewDays(days, mutation.at)
        state.present = true
        return { changed: true }
      }
      case 'support': {
        if (!state.present && !mutation.create) return { changed: false, absent: true }
        const rel = typeof mutation.rel === 'string' ? mutation.rel : ''
        if (rel === '') return { changed: false }
        const counts = record.support_reads ?? {}
        counts[rel] = (counts[rel] ?? 0) + 1
        record.support_reads = counts
        // The newest read is the demand clock; reuse the view timestamp (old bumpSupportRead).
        record.last_viewed_at = iso
        state.present = true
        return { changed: true }
      }
      case 'use': {
        record.use_count += 1
        record.last_used_at = iso
        state.present = true
        return { changed: true }
      }
      case 'patch': {
        record.patch_count += 1
        record.last_patched_at = iso
        state.present = true
        return { changed: true }
      }
      case 'created': {
        if (!state.present) {
          state.record = emptyRecord(mutation.at)
          state.record.created_by = mutation.agentCreated ? 'agent' : null
          state.present = true
          return { changed: true }
        }
        if (mutation.agentCreated && record.created_by !== 'agent') {
          record.created_by = 'agent'
          return { changed: true }
        }
        return { changed: false }
      }
      case 'archived': {
        if (!state.present) return { changed: false, absent: true }
        if (record.state === 'archived' && record.archived_at === iso) return { changed: false }
        record.state = 'archived'
        record.archived_at = iso
        return { changed: true }
      }
      case 'restored': {
        if (!state.present) return { changed: false, absent: true }
        if (record.state === 'active' && record.archived_at === null) return { changed: false }
        record.state = 'active'
        record.archived_at = null
        return { changed: true }
      }
      default:
        return { changed: false }
    }
  }
}
