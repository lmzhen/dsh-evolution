/**
 * HealthService — the read-only health model over the kernel DB (28 §6.6B/§6.7).
 *
 * One DB snapshot (a single `home.read`; WAL snapshot, no lock, no write) feeds
 * every surface: `snapshot()` (raw facts), `drift()` (facts block), `rows()`
 * (`skill-health` rows / curator health view), `assessHealth()` (combined report
 * + scan completeness) and `probe()` (`maintenance_probe` 13 signals). The
 * calculators live in `health-signals.ts` / `health-probe.ts`; this module only
 * assembles the inputs from DB reads and maps them onto those pure functions.
 *
 * Inputs, and what "unknown" means:
 * - SKILL.md: unreadable (missing/binary content) → explicit `unreadable` row +
 *   `readable:false` skill assessment; never skipped into "no issues".
 * - support listing: `present` (one-level files from `SkillService`) or `unknown`
 *   → `supportFiles:null`; never folded to an empty list (CS-06/10).
 * - usage: `skills.usage.enabled=false` or no `skill:` usage row → `unknown`;
 *   rows exist with no positive `view_count` → `unobserved`; any positive
 *   `view_count` → `observed` (window open, library-wide like the old sidecar).
 * - quality/feedback: read from usage meta (`quality_score`, `quality_warn`,
 *   `feedback_warn`, `feedback_score`) plus `feedback.recorded` events and migrated
 *   `legacy.record` events (`legacyType:'feedback'`, `kind:'skill'`; same fold as
 *   `FeedbackService`: counts + last note, session-kind skipped); empty → `quality_low`
 *   unknown and the union warn is derived only from recorded flags.
 * - hard-cap: usage meta `hard_cap_hits` when present, else `legacy.record`
 *   events with `legacyType:'hard-cap'` (old events.json import); a truncated or
 *   unreadable event window makes the fallback unknown (null), never 0.
 *
 * `read` never writes the DB: hard-cap counters are written by the rejecting write
 * path, not here.
 */
import type { EventRecord, HomeReader } from '../../../kernel/read.ts'
import type { DomainHost } from '../../policy/ports.ts'
import { readProtection } from '../../policy/protection.ts'
import { indexReferences, type CitationReport } from '../reference-index.ts'
import { frontmatterCatalogInvalid, readSkillDoc } from '../skill-doc.ts'
import { isFileShapedPath, type SupportListingRead } from '../skill-identity.ts'
import { SkillService } from '../skill-service.ts'
import { codePointCount } from '../../text-metrics.ts'
import {
  DEFAULT_HEALTH_THRESHOLDS,
  DRIFT_SIGNALS_VERSION,
  FEEDBACK_WARN_THRESHOLD,
  LOW_QUALITY_THRESHOLD,
  MAX_SKILL_CONTENT_CHARS,
  type DriftReport,
  type DriftSkillSnapshot,
  type HealthFeedback,
  type HealthReport,
  type HealthScanInfo,
  type HealthSnapshot,
  type HealthUsageCounts,
  type ProbeResult,
  type SkillHealthThresholds,
  type SkillHealthWireRow,
  type UsageObservedState,
} from './health-model.ts'
import { computeProbe } from './health-probe.ts'
import { buildHealthRows, computeDriftSignals, type DriftOptions } from './health-signals.ts'

// Named re-exports so `health.ts` is the one entry for the health calculators (named only; no `export *` barrel).
export { computeProbe } from './health-probe.ts'
export { buildHealthRows, citationHealth, computeDriftSignals, pointerFacts, retirementReport } from './health-signals.ts'
export { DEFAULT_HEALTH_THRESHOLDS, DEFAULT_SOFT_BODY_TOKENS, DRIFT_SIGNALS_VERSION, HEALTH_STAMP_RE, LOW_QUALITY_THRESHOLD, MIN_STAMP_BODY_CHARS, PROBE_SIGNALS, assessStructureHealth, lintSkill, softBodyTokenBudget } from './health-model.ts'
export { computeDedupGroups, computePrefixClusters } from './health-similarity.ts'
export type {
  DriftReport, DriftSignal, DriftSkillAssessment, DriftSkillSnapshot, HealthFeedback, HealthReport, HealthScanInfo, HealthSnapshot, HealthUsageCounts,
  LintFacts, LintFinding, ProbeResult, SkillHealthAssessment, SkillHealthThresholds, SkillHealthWireRow, UsageObservedState,
} from './health-model.ts'
export type { DriftOptions } from './health-signals.ts'
export type { ProbeOptions } from './health-probe.ts'

/** Kernel `listEvents` cap: reading exactly this many bounded events is reported as possibly truncated. */
const EVENT_READ_LIMIT = 1000
/** Old support-reads cleanup: at most this many per-skill entries are kept. */
const MAX_SUPPORT_READ_KEYS = 200

/** The support-listing port the service depends on (the real `SkillService` satisfies it; tests may stub it). */
export interface HealthSkillReader {
  supportListingOf(reader: HomeReader, skillId: string): SupportListingRead
}

export interface HealthServiceOptions {
  /** Support-listing reader; defaults to a `SkillService` over the same host. */
  skill?: HealthSkillReader | undefined
  /** Threshold overrides (G3/G4 settings); config `curator.health*` keys apply when absent. */
  thresholds?: Partial<SkillHealthThresholds> | undefined
  /** Dedup pair-comparison budget override (truncation handling / tests). */
  dedupMaxPairComparisons?: number | undefined
}

interface FeedbackStats {
  positive: number
  negative: number
  lastNote?: string | undefined
}

/** One bounded `legacy.record` read: old feedback events and hard-cap counters share the same window. */
interface LegacyEventsRead {
  events: EventRecord[]
  hardCap: Map<string, number>
  truncated: boolean
}

interface ReadContext {
  now: number
  usageEnabled: boolean
  usageObserved: UsageObservedState
  usageBySkill: Map<string, Record<string, unknown>>
  feedback: Map<string, FeedbackStats>
  feedbackTruncated: boolean
  feedbackRecordedTruncated: boolean
  legacyHardCap: Map<string, number>
  hardCapLegacyUsable: boolean
  hardCapTruncated: boolean
}

interface SupportData {
  supportCitations: Map<string, CitationReport>
  complete: boolean
  supportChars: Readonly<Record<string, number>> | undefined
}

function plainObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function positiveNumber(value: unknown): number | null {
  const n = finiteNumber(value)
  return n !== null && n > 0 ? n : null
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function usageObservedFlag(state: UsageObservedState): boolean | null {
  return state === 'unknown' ? null : state === 'observed'
}

/** Fold one `feedback.recorded` payload into the per-skill aggregate (tolerates the old rating/target shape). */
function foldFeedback(stats: Map<string, FeedbackStats>, payload: Record<string, unknown>): void {
  const skillId = typeof payload.skillId === 'string' ? payload.skillId : typeof payload.target === 'string' ? payload.target : null
  if (skillId === null || skillId.length === 0) return
  const rating = payload.rating === 'positive' || payload.rating === 'negative'
    ? payload.rating
    : typeof payload.problem === 'string' && payload.problem.length > 0 ? 'negative' : null
  if (rating === null) return
  const record = stats.get(skillId) ?? { positive: 0, negative: 0 }
  if (rating === 'positive') record.positive += 1
  else record.negative += 1
  if (typeof payload.note === 'string' && payload.note.length > 0) record.lastNote = payload.note
  stats.set(skillId, record)
}

/** Fold one migrated legacy feedback event (`legacy.record` + `legacyType:'feedback'` + `kind:'skill'`); same rule as FeedbackService. */
function foldLegacyFeedback(stats: Map<string, FeedbackStats>, event: EventRecord): void {
  const payload = event.payload
  if (event.type !== 'legacy.record' || payload.legacyType !== 'feedback' || payload.kind !== 'skill') return
  if (typeof payload.target !== 'string' || payload.target.length === 0) return
  if (payload.rating !== 'positive' && payload.rating !== 'negative') return
  const record = stats.get(payload.target) ?? { positive: 0, negative: 0 }
  if (payload.rating === 'positive') record.positive += 1
  else record.negative += 1
  if (typeof payload.note === 'string' && payload.note.length > 0) record.lastNote = payload.note
  stats.set(payload.target, record)
}

/** Read + fold `feedback.recorded` plus migrated legacy feedback in seq order (FeedbackService's last-note precedence); any full/failed window is possibly truncated. */
function readFeedbackEvents(reader: HomeReader, legacy: LegacyEventsRead): { stats: Map<string, FeedbackStats>; truncated: boolean; recordedTruncated: boolean } {
  let events: EventRecord[]
  let failed = false
  try {
    events = reader.listEvents({ types: ['feedback.recorded'], limit: EVENT_READ_LIMIT })
  } catch {
    events = []
    failed = true
  }
  const stats = new Map<string, FeedbackStats>()
  for (const event of [...events, ...legacy.events].sort((a, b) => a.seq - b.seq)) {
    if (event.type === 'feedback.recorded') foldFeedback(stats, event.payload)
    else foldLegacyFeedback(stats, event)
  }
  const recordedTruncated = failed || events.length >= EVENT_READ_LIMIT
  return { stats, truncated: recordedTruncated || legacy.truncated, recordedTruncated }
}

/** Read `legacy.record` once: count hard-cap events (`legacyType:'hard-cap'`; old events.json import) and keep the window for legacy feedback folding. */
function readLegacyEvents(reader: HomeReader): LegacyEventsRead {
  let events: EventRecord[]
  try {
    events = reader.listEvents({ types: ['legacy.record'], limit: EVENT_READ_LIMIT })
  } catch {
    return { events: [], hardCap: new Map(), truncated: true }
  }
  const hardCap = new Map<string, number>()
  for (const event of events) {
    const payload = event.payload
    const legacyType = typeof payload.legacyType === 'string' ? payload.legacyType : typeof payload.type === 'string' ? payload.type : ''
    if (legacyType !== 'hard-cap') continue
    const target = typeof payload.target === 'string' ? payload.target : typeof payload.skillId === 'string' ? payload.skillId : null
    if (target === null || target.length === 0) continue
    hardCap.set(target, (hardCap.get(target) ?? 0) + 1)
  }
  return { events, hardCap, truncated: events.length >= EVENT_READ_LIMIT }
}

/** Idle days since `last activity ?? created_at` (Date.parse comparison, old E-46; invalid/missing anchor → 0). */
function idleDaysOf(meta: Record<string, unknown>, now: number): number {
  let latest: number | null = null
  for (const key of ['last_used_at', 'last_viewed_at', 'last_patched_at'] as const) {
    const at = parseTimestamp(meta[key])
    if (at !== null && (latest === null || at > latest)) latest = at
  }
  const anchor = latest ?? parseTimestamp(meta.created_at)
  if (anchor === null) return 0
  return (now - anchor) / 86_400_000
}

/** Per-support-file read counts: drop traversal keys / invalid values, keep at most 200 (old normalize). */
function supportReadsOf(meta: Record<string, unknown>): Readonly<Record<string, number>> | undefined {
  const raw = meta.support_reads
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const out: Record<string, number> = {}
  let kept = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (kept >= MAX_SUPPORT_READ_KEYS) break
    if (key.length === 0 || key.includes('..')) continue
    const count = finiteNumber(value)
    if (count === null || count < 0) continue
    out[key] = count
    kept += 1
  }
  return kept === 0 ? undefined : out
}

/** Hard-cap hits: usage meta first (new producer), then legacy events (old import); null = unknown. */
function hardCapFor(ctx: ReadContext, name: string, meta: Record<string, unknown> | undefined): number | null {
  if (meta !== undefined && Object.hasOwn(meta, 'hard_cap_hits')) {
    const fromMeta = finiteNumber(meta.hard_cap_hits)
    // An explicitly recorded but malformed count is unknown — never fall through to a legacy 0.
    if (fromMeta === null || fromMeta < 0) return null
    return Math.trunc(fromMeta)
  }
  if (!ctx.hardCapLegacyUsable) return null
  return ctx.legacyHardCap.get(name) ?? 0
}

/** Feedback read model for one skill: event aggregate + usage meta pair; warn null when the event window is unknown. */
function feedbackFor(ctx: ReadContext, name: string, meta: Record<string, unknown> | undefined): HealthFeedback {
  const stats = ctx.feedback.get(name)
  const positive = stats?.positive ?? 0
  const negative = stats?.negative ?? 0
  const total = positive + negative
  const metaScore = meta === undefined ? null : finiteNumber(meta.feedback_score)
  const metaWarn = meta !== undefined && (meta.feedback_warn === true || (metaScore !== null && metaScore < FEEDBACK_WARN_THRESHOLD))
  const computedScore = total === 0 ? null : (positive - negative) / total
  const computedWarn = computedScore !== null && computedScore < FEEDBACK_WARN_THRESHOLD
  const warn: boolean | null = metaWarn || computedWarn ? true : ctx.feedbackTruncated ? null : false
  const lastNote = stats?.lastNote
  return { positive, negative, score: computedScore ?? metaScore, warn, ...(lastNote === undefined ? {} : { lastNote }) }
}

function hasTruncatedCitations(skill: DriftSkillSnapshot): boolean {
  if (skill.citations?.truncated === true) return true
  if (skill.supportCitations === undefined) return false
  for (const report of skill.supportCitations.values()) if (report.truncated) return true
  return false
}

export class HealthService {
  readonly #host: DomainHost
  readonly #skill: HealthSkillReader
  readonly #opts: HealthServiceOptions

  constructor(host: DomainHost, opts: HealthServiceOptions = {}) {
    this.#host = host
    this.#opts = opts
    this.#skill = opts.skill ?? new SkillService(host)
  }

  /** One DB snapshot: every live skill (unreadable included) plus library-wide usage/event reads. */
  snapshot(): HealthSnapshot {
    return this.#host.home.read((reader) => this.#assemble(reader))
  }

  /** The facts-block report (old `computeDriftSignals`), read from one fresh snapshot. */
  drift(opts: DriftOptions = {}): DriftReport {
    return computeDriftSignals(this.snapshot().skills, this.#thresholds(), this.#dedupOptions(opts))
  }

  /** `skill-health` rows: explicit unreadable rows, verdict/dims/findings, hardCapHits, protection. */
  rows(): SkillHealthWireRow[] {
    return buildHealthRows(this.snapshot().skills, this.#thresholds())
  }

  /** One `maintenance_probe` answer; library-level signals ignore `target`, unknown signals are reported. */
  probe(signal: string, target?: string, opts: DriftOptions = {}): ProbeResult {
    return computeProbe(signal, target, this.snapshot().skills, this.#dedupOptions(opts))
  }

  /**
   * The full read model for the health panel / curator / maintenance: rows +
   * drift facts + warned union + scan completeness. One snapshot, one threshold
   * resolution; never writes.
   */
  assessHealth(): HealthReport {
    const snapshot = this.snapshot()
    const thresholds = this.#thresholds()
    const drift = computeDriftSignals(snapshot.skills, thresholds, this.#dedupOptions())
    const rows = buildHealthRows(snapshot.skills, thresholds)
    const warned: string[] = []
    const warnUnknown: string[] = []
    for (const skill of snapshot.skills) {
      if (skill.warn === true) warned.push(skill.name)
      else if (skill.warn === null) warnUnknown.push(skill.name)
    }
    const citationTruncated = snapshot.skills.some(hasTruncatedCitations)
    const supportIncomplete = snapshot.skills.filter((skill) => skill.supportCitationsComplete === false).map((skill) => skill.name)
    const reasons: string[] = []
    if (snapshot.unreadable.length > 0) reasons.push(`${snapshot.unreadable.length} skill(s) unreadable: ${snapshot.unreadable.join(', ')}`)
    if (snapshot.supportUnknown.length > 0) reasons.push(`${snapshot.supportUnknown.length} skill(s) have an unknown support listing: ${snapshot.supportUnknown.join(', ')}`)
    if (supportIncomplete.length > 0) reasons.push(`${supportIncomplete.length} skill(s) have unreadable support content: ${supportIncomplete.join(', ')}`)
    if (snapshot.truncated.feedback) reasons.push('feedback.recorded events hit the read limit; feedback warnings are unknown for skills without a recorded flag')
    if (snapshot.truncated.hardCap) reasons.push('legacy hard-cap events hit the read limit or could not be read; hard-cap hits are unknown for skills without usage meta; legacy feedback may be unknown too')
    if (drift.dedupTruncated) reasons.push('dedup pair-comparison budget exhausted; duplicate groups may be incomplete')
    if (citationTruncated) reasons.push('a citation scan hit its ref budget; citation resolution may be incomplete')
    const truncated = snapshot.truncated.feedback || snapshot.truncated.hardCap || drift.dedupTruncated || citationTruncated
    const scan: HealthScanInfo = {
      status: snapshot.unreadable.length === 0 && snapshot.supportUnknown.length === 0 && supportIncomplete.length === 0 && !truncated ? 'complete' : 'partial',
      unreadable: snapshot.unreadable,
      supportUnknown: snapshot.supportUnknown,
      supportIncomplete,
      truncated,
      reasons,
    }
    return {
      rows,
      library: drift.library,
      skills: drift.skills,
      warned,
      warnUnknown,
      usageObserved: snapshot.usageObserved,
      scan,
      signalsVersion: DRIFT_SIGNALS_VERSION,
      rev: snapshot.rev,
    }
  }

  /* ---------------- DB snapshot assembly (read-only) ---------------- */

  #assemble(reader: HomeReader): HealthSnapshot {
    const ctx = this.#readContext(reader)
    const rows = reader.listPaths({ kind: 'skill' }).sort((a, b) => a.path.localeCompare(b.path))
    const skills: DriftSkillSnapshot[] = []
    const unreadable: string[] = []
    const supportUnknown: string[] = []
    for (const row of rows) {
      const name = row.skillId
      if (name === null) continue
      const snapshot = this.#skillSnapshot(reader, name, row.contentHash, ctx)
      if (snapshot.body === null) unreadable.push(name)
      if ((snapshot.supportFiles ?? null) === null) supportUnknown.push(name)
      skills.push(snapshot)
    }
    return {
      skills,
      usageObserved: ctx.usageObserved,
      unreadable,
      supportUnknown,
      // `feedback` is the `feedback.recorded` window; a truncated `legacy.record` window is reported by `hardCap`
      // (both hard-cap and migrated legacy feedback share it) while feedback.warn still degrades to unknown.
      truncated: { feedback: ctx.feedbackRecordedTruncated, hardCap: ctx.hardCapTruncated },
      rev: reader.revision(),
    }
  }

  #readContext(reader: HomeReader): ReadContext {
    const now = this.#host.now()
    const usageEnabled = this.#host.config.get<unknown>('skills.usage.enabled') !== false
    const usageRows = reader.getUsage({ prefix: 'skill:' })
    const allUsage = new Map<string, Record<string, unknown>>()
    const legacyUsage = new Map<string, Record<string, unknown>>()
    let observedRead = false
    for (const row of usageRows) {
      if (!row.key.startsWith('skill:')) continue
      const id = row.key.slice('skill:'.length)
      if (id.length === 0) continue
      const meta = plainObject(row.meta)
      if (row.window === 'legacy') legacyUsage.set(id, meta)
      else if (row.window === 'all') allUsage.set(id, meta)
      if ((finiteNumber(meta.view_count) ?? 0) > 0) observedRead = true
    }
    // Old precedence: window='all' wins; a legacy import fills gaps (never summed).
    for (const [id, meta] of legacyUsage) if (!allUsage.has(id)) allUsage.set(id, meta)
    const usageObserved: UsageObservedState = !usageEnabled || usageRows.length === 0
      ? 'unknown'
      : observedRead ? 'observed' : 'unobserved'
    const legacyRead = readLegacyEvents(reader)
    const feedbackRead = readFeedbackEvents(reader, legacyRead)
    return {
      now,
      usageEnabled,
      usageObserved,
      usageBySkill: usageEnabled ? allUsage : new Map(),
      feedback: feedbackRead.stats,
      feedbackTruncated: feedbackRead.truncated,
      feedbackRecordedTruncated: feedbackRead.recordedTruncated,
      legacyHardCap: legacyRead.hardCap,
      hardCapLegacyUsable: !legacyRead.truncated,
      hardCapTruncated: legacyRead.truncated,
    }
  }

  #supportListing(reader: HomeReader, name: string): SupportListingRead {
    try {
      return this.#skill.supportListingOf(reader, name)
    } catch {
      return { kind: 'unknown', reason: 'read-failed' }
    }
  }

  /** Support contents/citations/chars from DB content; a listed file whose content is missing/binary makes the scan partial. */
  #supportData(reader: HomeReader, name: string, supportFiles: readonly string[]): SupportData {
    const contents = new Map<string, string>()
    let complete = true
    for (const rel of supportFiles) {
      if (!isFileShapedPath(rel)) continue
      const row = reader.getPath(`skills/${name}/${rel}`)
      const content = row === null || row.deleted || row.contentHash === null ? null : reader.getContent(row.contentHash)
      if (content === null || content.text === null) {
        complete = false
        continue
      }
      contents.set(rel, content.text)
    }
    const supportCitations = new Map<string, CitationReport>()
    const oversize: Record<string, number> = {}
    for (const [rel, text] of contents) {
      // Each support file is resolved from its OWN directory (CS-06/09: a moved section's links stay in that base).
      supportCitations.set(rel, indexReferences({ content: text, file: rel, files: supportFiles }))
      const chars = codePointCount(text)
      if (chars > MAX_SKILL_CONTENT_CHARS) oversize[rel] = chars
    }
    return {
      supportCitations,
      complete,
      supportChars: complete && Object.keys(oversize).length > 0 ? oversize : undefined,
    }
  }

  #skillSnapshot(reader: HomeReader, name: string, contentHash: string | null, ctx: ReadContext): DriftSkillSnapshot {
    const content = contentHash === null ? null : reader.getContent(contentHash)
    const text = content?.text ?? null
    const doc = text === null ? null : readSkillDoc(text)
    const rawDescription = typeof doc?.frontmatter.description === 'string' ? doc.frontmatter.description : ''
    const description = rawDescription.trim() === '' ? undefined : rawDescription
    const catalogInvalid = text !== null && frontmatterCatalogInvalid(text)
    const protection = readProtection(reader, name)
    const protectedValue = !protection.known
      ? 'unknown'
      : protection.bundled ? 'bundled' : protection.hubInstalled ? 'hub-installed' : protection.pinned ? 'pinned' : null
    const listing = this.#supportListing(reader, name)
    const supportFiles = listing.kind === 'present' ? listing.files : null
    const supportDirs = listing.kind === 'present' ? listing.dirs : null
    const supportData = supportFiles === null ? undefined : this.#supportData(reader, name, supportFiles)
    const citations = text !== null && supportFiles !== null
      ? indexReferences({ content: text, file: 'SKILL.md', files: supportFiles })
      : undefined
    const meta = ctx.usageBySkill.get(name)
    const usageCounts: HealthUsageCounts | undefined = meta === undefined
      ? undefined
      : {
          present: true,
          viewCount: finiteNumber(meta.view_count) ?? 0,
          patchCount: finiteNumber(meta.patch_count) ?? 0,
          useCount: finiteNumber(meta.use_count) ?? 0,
        }
    const quality = meta === undefined ? null : finiteNumber(meta.quality_score)
    const qualityWarn = meta !== undefined && (meta.quality_warn === true || (quality !== null && quality < LOW_QUALITY_THRESHOLD))
    const feedback = feedbackFor(ctx, name, meta)
    const warn: boolean | null = qualityWarn || feedback.warn === true ? true : feedback.warn === null ? null : false
    const demand = meta === undefined ? undefined : supportReadsOf(meta)
    const liveness = meta === undefined ? undefined : { idleDays: idleDaysOf(meta, ctx.now) }
    return {
      name,
      body: text,
      ...(description === undefined ? {} : { description }),
      supportFiles,
      ...(listing.kind === 'unknown' ? { supportListReason: listing.reason } : {}),
      supportDirs,
      quality,
      usageObserved: usageObservedFlag(ctx.usageObserved),
      ...(usageCounts === undefined ? {} : { usageCounts }),
      protected: protectedValue,
      catalogInvalid,
      ...(citations === undefined ? {} : { citations }),
      ...(supportData === undefined ? {} : { supportCitations: supportData.supportCitations, supportCitationsComplete: supportData.complete }),
      ...(demand === undefined ? {} : { demand }),
      ...(liveness === undefined ? {} : { liveness }),
      ...(supportData?.supportChars === undefined ? {} : { supportChars: supportData.supportChars }),
      hardCapHits: hardCapFor(ctx, name, meta),
      feedback,
      qualityWarn,
      warn,
    }
  }

  /* ---------------- configuration (read at call time, never cached) ---------------- */

  #thresholds(): SkillHealthThresholds {
    const override = this.#opts.thresholds ?? {}
    const cfg = this.#host.config
    const softBodyTokens = override.softBodyTokens ?? positiveNumber(cfg.get('curator.healthSoftBodyTokens'))
    const softBodyChars = override.softBodyChars ?? positiveNumber(cfg.get('curator.healthSoftBodyChars'))
    return {
      ...(softBodyTokens === null ? {} : { softBodyTokens }),
      ...(softBodyChars === null ? {} : { softBodyChars }),
      stampDensityPerKb: override.stampDensityPerKb ?? positiveNumber(cfg.get('curator.healthStampDensityPerKb')) ?? DEFAULT_HEALTH_THRESHOLDS.stampDensityPerKb,
      churnMinPatches: override.churnMinPatches ?? positiveNumber(cfg.get('curator.healthChurnMinPatches')) ?? DEFAULT_HEALTH_THRESHOLDS.churnMinPatches,
      hardCapMinHits: override.hardCapMinHits ?? DEFAULT_HEALTH_THRESHOLDS.hardCapMinHits,
    }
  }

  #dedupOptions(opts: DriftOptions = {}): DriftOptions {
    const maxPairComparisons = opts.maxPairComparisons ?? this.#opts.dedupMaxPairComparisons
    return maxPairComparisons === undefined ? {} : { maxPairComparisons }
  }
}
