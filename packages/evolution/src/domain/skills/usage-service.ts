/**
 * UsageService — DB read model + `usage.bump` write helper (28 §6.6A).
 * Pure normalization/calculations live in usage-model.ts (re-exported here for existing callers).
 */
import {
  DEFAULT_SUPPORT_READ_TOOL_NAMES, SUPPRESSED_META_KEY, USAGE_CONFIG,
  dayKeyOf, emptyRecord, idleDays, latestActivityAt, normalizeUsageRecord, parseSuppressed, pruneViewDays, recentViewCount, safeAt, usageObserved,
} from './usage-model.ts'
export {
  DEFAULT_SUPPORT_READ_TOOL_NAMES, MAX_SUPPORT_READ_PATHS, SUPPRESSED_META_KEY, SUPPRESSED_VERSION, USAGE_CONFIG, VIEW_WINDOW_DAYS,
  daysSinceIso, emptyRecord, idleDays, latestActivityAt, normalizeUsageRecord, parseSuppressed, recentViewCount, usageObserved,
} from './usage-model.ts'
export type { SkillState, SuppressedRead, UsageMap, UsageRecord } from './usage-model.ts'
import { EvolutionError, isEvolutionError } from '../../shared/errors.ts'
import type { SuppressedRead, UsageMap, UsageRecord } from './usage-model.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { HomeReader, UsageRecord as UsageRow } from '../../kernel/read.ts'
import type { UsageOp } from '../../kernel/state.ts'
import type { DomainHost } from '../policy/ports.ts'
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

/** Live skill ids (materialized `kind=skill` paths); the authoritative set for archive state. */
function liveSkillIds(reader: HomeReader): Set<string> {
  const ids = new Set<string>()
  for (const row of reader.listPaths({ kind: 'skill' })) {
    if (typeof row.skillId === 'string' && row.skillId !== '') ids.add(row.skillId)
  }
  return ids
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
    // The live skill tree is the source of truth for archive state: a record can only be
    // `archived` while the skill is not live. Archive/restore plans do not rewrite usage
    // (curator/scan.ts reconciles its own copy; usage.markRestored is the explicit mirror
    // transition), so a live skill with a stale archived mirror must read as active.
    if (liveSkillIds(reader).has(skillId)) {
      record.state = 'active'
      record.archived_at = null
      return record
    }
    if (record.archived_at === null) {
      const iso = archiveTxIso(reader, skillId)
      if (iso !== null) record.archived_at = iso
    }
    return record
  }

  #usageMap(reader: HomeReader, resolveArchive: boolean, nowMs: number): UsageMap {
    const out: UsageMap = new Map()
    const live = liveSkillIds(reader)
    for (const [skillId, pair] of groupUsageRows(reader.getUsage({ prefix: 'skill:' }))) {
      const row = pair.all ?? pair.legacy
      if (row === undefined) continue
      const record = normalizeUsageRecord(row.meta, nowMs)
      if (live.has(skillId)) {
        record.state = 'active'
        record.archived_at = null
        out.set(skillId, record)
        continue
      }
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
