/**
 * Health model, constants and the structure-health judgement (28 §6.6B;
 * old `skill-health.ts` + `skill-lint.ts` + `drift-signals.ts` constants).
 *
 * ONE place owns the thresholds, the stamp regex and the rule table; the drift
 * calculators, the probe, the rows and the service all read them from here. The
 * judgement is DERIVED: nothing is persisted and a missing measurement is
 * `unknown`/`null`, never a fabricated pass.
 */
import type { CitationReport } from '../reference-index.ts'
import { DEFAULT_SKILL_LIMITS } from '../skill-doc.ts'
import { measureText, measureUnit } from '../../text-metrics.ts'

export { AUTHORING_DESCRIPTION_BAR } from '../skill-doc.ts'

/** The 13 `maintenance_probe` signals, in the old declared order. */
export const PROBE_SIGNALS = [
  'dedup_group',
  'prefix_cluster',
  'usage_observed',
  'stamp_density',
  'body_size',
  'dup_heading',
  'overlong_line',
  'pointer_missing',
  'citation_resolution',
  'demand',
  'narrow_name',
  'description_chars',
  'quality_low',
] as const
export type ProbeSignal = (typeof PROBE_SIGNALS)[number]

/** Physical line length at/above which a body line is reported overlong. */
export const DRIFT_MAX_LINE_CHARS = 1_500
/** Signal-set version: bump whenever ids/thresholds change. */
export const DRIFT_SIGNALS_VERSION = '3'
/** Render-time nouns for the maintenance prompt placeholders (old vocabulary). */
export const DRIFT_SIGNAL_NOUNS: Readonly<Record<string, string>> = {
  dedup_group: '近重复组',
  prefix_cluster: '前缀聚类',
  stamp_density: 'stamp 密度',
  body_size: '正文体量',
  dup_heading: '重复标题',
  overlong_line: '超长行',
  pointer_missing: '缺失指针',
  citation_resolution: '引用解析',
  demand: '需求证据',
  description_chars: '描述长度',
  narrow_name: '窄名',
  usage_observed: '使用观察',
  quality_low: '质量分',
}

/** Stamp regex shared by the health assessment and the probe (old single source). */
export const HEALTH_STAMP_RE = new RegExp(
  String.raw`\brc\.\d+\b|\b(?=[0-9a-f]{7,40}\b)[0-9a-f]*[0-9][0-9a-f]*\b|\b\d{4}-\d{2}-\d{2}(?:T[0-9:.]+(?:Z|[+-]\d{2}:?\d{2})?)?\b`,
  'g',
)

/** Bodies below this size skip stamp-density assessment (a few dates are ordinary docs). */
export const MIN_STAMP_BODY_CHARS = 2_000
/** Upstream conversion basis for the deprecated character line (2.75 chars/token). */
const UPSTREAM_LIMIT_CHARS_PER_TOKEN = 2.75
/** Upstream authoring split line, in characters (20k). */
const AUTHORING_SPLIT_LINE_CHARS = 20_000
/** Default soft body budget in tokens: the 20k-char authoring line on the 2.75 basis (7273). */
export const DEFAULT_SOFT_BODY_TOKENS = Math.round(AUTHORING_SPLIT_LINE_CHARS / UPSTREAM_LIMIT_CHARS_PER_TOKEN)
/** Score below which a skill is flagged for review. */
export const LOW_QUALITY_THRESHOLD = 0.3
/** Lifecycle stale window: retirement candidates need at least this many idle days. */
export const DEFAULT_STALE_AFTER_DAYS = 30
/** Support-file count at/above which `references-sprawl` warns (uncalibrated, report-only). */
export const SUPPORT_SPRAWL_FILES = 60
/** Single-file content cap; support files above it are surfaced by `body_size` detail. */
export const MAX_SKILL_CONTENT_CHARS = DEFAULT_SKILL_LIMITS.maxSkillContentChars
/** Description preview cap in `description_chars` probe detail (graphemes). */
export const DESCRIPTION_PREVIEW_GRAPHEMES = 160
/** Feedback score below which the feedback warn flag flips (old default −0.25). */
export const FEEDBACK_WARN_THRESHOLD = -0.25
/** Rules whose threshold is not calibrated yet: named on screen, never counted. */
export const UNCALIBRATED_RULES: readonly string[] = ['references-sprawl']

export interface SkillHealthThresholds {
  /** Fixed soft body budget in tokens (judged quantity). */
  softBodyTokens?: number | undefined
  /** Deprecated character line; converted once on the 2.75 basis when tokens are absent. */
  softBodyChars?: number | undefined
  /** Stamp-density ceiling per KB of body text. */
  stampDensityPerKb: number
  /** Patch count at/above this with zero reads → write-ghost. */
  churnMinPatches: number
  /** Hard-cap hits at/above this with a large support closure → scope-overloaded. */
  hardCapMinHits: number
}

export const DEFAULT_HEALTH_THRESHOLDS: SkillHealthThresholds = {
  softBodyTokens: DEFAULT_SOFT_BODY_TOKENS,
  stampDensityPerKb: 2,
  churnMinPatches: 20,
  hardCapMinHits: 3,
}

/** Resolve the judged soft-body token budget, accepting the legacy character line. */
export function softBodyTokenBudget(thresholds: SkillHealthThresholds): number {
  if (thresholds.softBodyTokens !== undefined) return thresholds.softBodyTokens
  if (thresholds.softBodyChars !== undefined) return Math.round(thresholds.softBodyChars / UPSTREAM_LIMIT_CHARS_PER_TOKEN)
  return DEFAULT_SOFT_BODY_TOKENS
}

/* ------------------------------------------------------------------ */
/* Drift / health shapes (field names follow old drift-signals.ts)     */
/* ------------------------------------------------------------------ */

/** verdict=over means "relatively positioned above the threshold", never a violation. */
export type DriftVerdict = 'pass' | 'over' | 'unknown'

export interface DriftSignal {
  id: string
  verdict: DriftVerdict
  /** Human-readable measured value. */
  value: string
  /** Threshold reference, when the signal has one. */
  threshold?: string | undefined
  /** Extra evidence (matched shapes, line numbers, group members, reasons). */
  detail?: string | undefined
}

/** Retirement-proposal input for one skill. */
export interface SkillLiveness {
  /** Idle days since the lifecycle age anchor (`last activity ?? created_at`). */
  idleDays: number
}

/** Why a retirement report lists nothing. */
export type RetirementStatus = 'listed' | 'none' | 'no-age' | 'unscanned'

/** One support file proposed for retirement review. */
export interface RetirementCandidate {
  path: string
  /** Whole idle days of the owning skill at scan time. */
  idleDays: number
}

/** Retirement proposal for one skill: candidates plus the reason when empty. */
export interface RetirementReport {
  candidates: readonly RetirementCandidate[]
  status: RetirementStatus
}

/** One dangling/unverified citation with the file it was read from. */
export interface CitationHealthRef {
  /** `SKILL.md` or a support path. */
  file: string
  /** Skill-root-relative target (or the raw token when unresolved). */
  target: string
  /** 1-based line in that file. */
  line: number
}

/** Aggregated citation health over the body AND the support files. */
export interface CitationHealth {
  /** False when neither the body nor any support file was scanned. */
  scanned: boolean
  /** A scan stopped at its ref budget. */
  truncated: boolean
  /** At least one support file could not be read. */
  incomplete: boolean
  cited: number
  foreign: number
  dangling: readonly CitationHealthRef[]
  unverified: readonly CitationHealthRef[]
}

/** Usage observation window status; `unknown` never masquerades as `unobserved`. */
export type UsageObservedState = 'observed' | 'unobserved' | 'unknown'

/** Feedback read model folded from `feedback.recorded` events plus usage meta flags. */
export interface HealthFeedback {
  positive: number
  negative: number
  /** (positive − negative) / total; null when no feedback was observed. */
  score: number | null
  /** Feedback-owned warn flag; null = unknown (event read truncated and no recorded flag). */
  warn: boolean | null
  lastNote?: string | undefined
}

/** Usage counters read from the skill's usage row (all → legacy fallback). */
export interface HealthUsageCounts {
  present: boolean
  viewCount: number
  patchCount: number
  useCount: number
}

/**
 * One skill's input facts for the health calculators. The service assembles
 * these from the DB; pure callers (tests, G3) may build them directly. Absent or
 * `null` fields mean "not measured / unknown" — never zero.
 */
export interface DriftSkillSnapshot {
  name: string
  /** Whole SKILL.md text (frontmatter included), or null when unreadable. */
  body: string | null
  /** Frontmatter description, only when non-empty. */
  description?: string | undefined
  /** Support-file relative paths; `null`/undefined = listing unknown (never folded to []). */
  supportFiles?: readonly string[] | null | undefined
  /** Why the support listing is unknown (diagnostic only). */
  supportListReason?: string | undefined
  /** Live support dirs holding a file; null/undefined = not measured. */
  supportDirs?: number | null | undefined
  /** Quality score 0..1 from usage meta; null/undefined = unknown. */
  quality?: number | null | undefined
  /** Library-wide usage window status; null/undefined = unknown. */
  usageObserved?: boolean | null | undefined
  /** Usage counters when a usage row exists (for churn findings). */
  usageCounts?: HealthUsageCounts | undefined
  /** Protection marker (`bundled`/`hub-installed`/`pinned`/`unknown`), when known. */
  protected?: string | null | undefined
  /** Frontmatter values the strict-YAML catalog cannot load. */
  catalogInvalid?: boolean | undefined
  /** Citation scan of the body; undefined = not scanned. */
  citations?: CitationReport | undefined
  /** Citation scans of support files by skill-root-relative path; undefined = not scanned. */
  supportCitations?: ReadonlyMap<string, CitationReport> | undefined
  /** False when at least one support file could not be read (a partial scan never reads clean). */
  supportCitationsComplete?: boolean | undefined
  /** Per-support-file read counts; undefined = no evidence. */
  demand?: Readonly<Record<string, number>> | undefined
  /** Idle age of the owning skill; undefined = no record to age. */
  liveness?: SkillLiveness | undefined
  /** Support-file character counts for files large enough to exceed the content cap. */
  supportChars?: Readonly<Record<string, number>> | undefined
  /** Mechanical hard-cap hits; null/undefined = unknown, never 0-as-unknown. */
  hardCapHits?: number | null | undefined
  /** Feedback read model (events + meta flags). */
  feedback?: HealthFeedback | undefined
  /** Quality-owned warn flag (recorded or derived from the score threshold). */
  qualityWarn?: boolean | undefined
  /** Union warn: quality_warn || feedback_warn; null = unknown. */
  warn?: boolean | null | undefined
}

/** One skill's drift signals plus the passthrough facts. */
export interface DriftSkillAssessment {
  name: string
  /** False when SKILL.md could not be read; content signals stay `unknown`. */
  readable: boolean
  signals: ReadonlyArray<DriftSignal>
  protected?: string | null | undefined
  catalogInvalid?: boolean | undefined
}

export interface DriftReport {
  /** Library-wide signals (dedup_group, prefix_cluster, usage_observed). */
  library: ReadonlyArray<DriftSignal>
  /** Per-skill signals, including unreadable skills (never skipped into "no issues"). */
  skills: ReadonlyArray<DriftSkillAssessment>
  /** True when the dedup pair-comparison budget was exhausted. */
  dedupTruncated: boolean
}

/* ------------------------------------------------------------------ */
/* Structure health (old skill-health.ts / skill-lint.ts)               */
/* ------------------------------------------------------------------ */

export type SkillHealthVerdict = 'healthy' | 'warn' | 'needs-restructure' | 'unreadable'

export interface SkillHealthDim {
  bodyChars: number
  /** The same body on the token scale (limit basis) — the judged quantity. */
  bodyTokens: number
  stampDensityPerKb: number | null
  /** Raw stamp hits — the number the stamp rule reports as `count`. */
  stampHits: number | null
  /** Support dirs holding a file; 0 when the listing is unknown. */
  supportGroups: number
  /** Support files; null = not measured / unknown (never 0-as-unknown). */
  supportFiles: number | null
  /** Usage churn facts; null when the caller supplied no counts (window closed). */
  churnPatches: number | null
  churnReads: number | null
  hardCapHits: number | null
}

export interface SkillHealthAssessment {
  verdict: SkillHealthVerdict
  dims: SkillHealthDim
  findings: LintFinding[]
}

export interface SkillHealthSnapshot {
  skillName: string
  bodyChars: number
  bodyText?: string | undefined
  /** Number of support dirs holding a file. */
  supportGroups: number
  /** Support FILES under references/templates/scripts/assets; undefined = not measured. */
  supportFiles?: number | undefined
  patchCount?: number | undefined
  readCount?: number | undefined
  hardCapHits?: number | null | undefined
}

export type LintSeverity = 'warn' | 'error'

export interface LintFinding {
  severity: LintSeverity
  /** Stable rule id; findings are diffed by (rule, count), never by message text. */
  rule: string
  message: string
  /** How many times the rule bit. */
  count: number
}

/** Size facts the deciding engine already measured; `null` means NOT MEASURED. */
export interface SkillDims {
  bodyChars: number | null
  bodyTokens: number | null
  stampDensityPerKb: number | null
  supportGroups: number
  supportFiles: number | null
  stampHits: number | null
  churnPatches: number | null
  churnReads: number | null
  hardCapHits: number | null
}

/** The judgement itself, computed by assessStructureHealth; lint never recomputes it. */
export interface LintFacts {
  skillName: string
  dims: SkillDims
  softLineTokens: number
  overSoftLine: boolean
  overTwiceSoftLine: boolean
  stampLimitPerKb: number
  churnMinPatches: number
  hardCapMinHits: number
  /** True when the caller could read the body at all. */
  readable: boolean
}

interface LintRule {
  readonly id: string
  readonly severity: LintSeverity
  run(facts: LintFacts): LintFinding | null
}

const msg = (parts: readonly (string | number)[]): string => parts.map((part) => (typeof part === 'string' ? part : String(part))).join('')

/** One rule yields AT MOST one finding. `body-oversize-2x` escalates to needs-restructure. */
const LINT_RULES: readonly LintRule[] = [
  {
    id: 'unreadable-skill',
    severity: 'error',
    run: (facts) => facts.readable && facts.dims.bodyChars !== null
      ? null
      : { severity: 'error', rule: 'unreadable-skill', message: msg([facts.skillName, ': SKILL.md could not be read — no health claim is possible']), count: 1 },
  },
  {
    id: 'body-oversize-2x',
    severity: 'error',
    run: (facts) => facts.overTwiceSoftLine
      ? { severity: 'error', rule: 'body-oversize-2x', message: msg([facts.skillName, ': body is at or past twice the soft line (', facts.softLineTokens, ' tokens); keeping the current skill is valid']), count: 1 }
      : null,
  },
  {
    id: 'body-oversize',
    severity: 'warn',
    run: (facts) => !facts.overTwiceSoftLine && facts.overSoftLine
      ? { severity: 'warn', rule: 'body-oversize', message: msg([facts.skillName, ': body is at or above the soft line (', facts.softLineTokens, ' tokens); keep is valid — size alone does not require a split']), count: 1 }
      : null,
  },
  {
    id: 'stamp-density',
    severity: 'warn',
    run: (facts) => {
      const density = facts.dims.stampDensityPerKb
      const hits = facts.dims.stampHits
      if (density === null || hits === null || density < facts.stampLimitPerKb) return null
      return { severity: 'warn', rule: 'stamp-density', message: msg([facts.skillName, ': stamp density ', density.toFixed(1), '/KB (rc/sha/date lines — log-like content)']), count: hits }
    },
  },
  {
    id: 'body-without-support',
    severity: 'warn',
    // CS-10: an unknown support listing is not zero files — never warn "no support" on a listing we could not read.
    run: (facts) => facts.dims.supportGroups === 0 && facts.dims.supportFiles !== null && facts.dims.bodyTokens !== null && facts.dims.bodyTokens >= facts.softLineTokens / 2
      ? { severity: 'warn', rule: 'body-without-support', message: msg([facts.skillName, ': large body (', facts.dims.bodyTokens, ' tokens) with NO support files']), count: 1 }
      : null,
  },
  {
    id: 'references-sprawl',
    severity: 'warn',
    run: (facts) => {
      const files = facts.dims.supportFiles
      if (files === null || files < SUPPORT_SPRAWL_FILES) return null
      return { severity: 'warn', rule: 'references-sprawl', message: msg([facts.skillName, ': ', files, ' support files']), count: files }
    },
  },
  {
    id: 'scope-overloaded',
    severity: 'warn',
    run: (facts) => {
      const hits = facts.dims.hardCapHits
      const files = facts.dims.supportFiles
      if (hits === null || files === null || hits < facts.hardCapMinHits || files < 3) return null
      return { severity: 'warn', rule: 'scope-overloaded', message: msg([facts.skillName, ': ', hits, ' hard-cap hit(s) with ', files, ' support files — remaining growth may be scope']), count: hits }
    },
  },
  {
    id: 'write-ghost',
    severity: 'warn',
    run: (facts) => {
      const patches = facts.dims.churnPatches
      const reads = facts.dims.churnReads
      if (patches === null || reads === null || patches < facts.churnMinPatches || reads > 0) return null
      return { severity: 'warn', rule: 'write-ghost', message: msg([facts.skillName, ': ', patches, ' patch(es), never read']), count: patches }
    },
  },
]

/**
 * Re-express the engine's measured facts as findings (one per rule, in rule order).
 * @param facts - the judgement facts the deciding engine already computed.
 * @returns findings with stable rule ids, severities and counts.
 */
export function lintSkill(facts: LintFacts): LintFinding[] {
  const out: LintFinding[] = []
  for (const rule of LINT_RULES) {
    const hit = rule.run(facts)
    if (hit !== null) out.push(hit)
  }
  return out
}

/** What a write introduced, what got worse, what got fixed (diff by rule + count). */
export function diffFindings(
  before: readonly LintFinding[],
  after: readonly LintFinding[],
): { introduced: LintFinding[]; worsened: LintFinding[]; resolved: string[] } {
  const beforeByRule = new Map(before.map((finding) => [finding.rule, finding]))
  const afterByRule = new Map(after.map((finding) => [finding.rule, finding]))
  const introduced = after.filter((finding) => !beforeByRule.has(finding.rule))
  const worsened = after.filter((finding) => {
    const old = beforeByRule.get(finding.rule)
    return old !== undefined && finding.count > old.count
  })
  const resolved = before.filter((finding) => !afterByRule.has(finding.rule)).map((finding) => finding.rule)
  return { introduced, worsened, resolved }
}

/**
 * Structure-health facts for one skill (old `assessStructureHealth`): body chars /
 * tokens from the WHOLE SKILL.md text, stamp density gated at
 * MIN_STAMP_BODY_CHARS (code-point basis, old health unit), plus optional usage
 * counts and hard-cap hits. Missing inputs stay null; nothing is persisted.
 * @param snapshot - the caller's measured facts; no IO here.
 * @param thresholds - configured thresholds; defaults to the shipped ones.
 * @returns verdict, measured dims and findings.
 */
export function assessStructureHealth(
  snapshot: SkillHealthSnapshot,
  thresholds: SkillHealthThresholds = DEFAULT_HEALTH_THRESHOLDS,
): SkillHealthAssessment {
  const text = snapshot.bodyText
  const hasText = typeof text === 'string' && text.length > 0
  const tokenBudget = softBodyTokenBudget(thresholds)
  const bodyTokens = hasText
    ? measureText(text).tokens.value
    : Math.round(snapshot.bodyChars / UPSTREAM_LIMIT_CHARS_PER_TOKEN)
  const dims: SkillHealthDim = {
    bodyChars: snapshot.bodyChars,
    bodyTokens,
    stampDensityPerKb: null,
    stampHits: null,
    supportGroups: snapshot.supportGroups,
    supportFiles: snapshot.supportFiles ?? null,
    churnPatches: null,
    churnReads: null,
    hardCapHits: snapshot.hardCapHits ?? null,
  }
  if (hasText) {
    const codePoints = measureUnit(text, 'codePoints')
    if (codePoints >= MIN_STAMP_BODY_CHARS) {
      const kb = Math.max(1, codePoints / 1024)
      const stamps = text.match(HEALTH_STAMP_RE)?.length ?? 0
      dims.stampDensityPerKb = stamps / kb
      dims.stampHits = stamps
    }
  }
  if (snapshot.patchCount !== undefined && snapshot.readCount !== undefined) {
    dims.churnPatches = snapshot.patchCount
    dims.churnReads = snapshot.readCount
  }
  const overLine = bodyTokens >= tokenBudget
  const overTwice = bodyTokens >= tokenBudget * 2
  const findings = lintSkill({
    skillName: snapshot.skillName,
    dims,
    softLineTokens: tokenBudget,
    overSoftLine: overLine,
    overTwiceSoftLine: overTwice,
    stampLimitPerKb: thresholds.stampDensityPerKb,
    churnMinPatches: thresholds.churnMinPatches,
    hardCapMinHits: thresholds.hardCapMinHits,
    readable: true,
  })
  const verdict: SkillHealthVerdict = findings.some((finding) => finding.rule === 'body-oversize-2x')
    ? 'needs-restructure'
    : findings.length > 0 ? 'warn' : 'healthy'
  return { verdict, dims, findings }
}

/* ------------------------------------------------------------------ */
/* Health wire rows (old SkillHealthWireRow, route/read-model shape)    */
/* ------------------------------------------------------------------ */

export interface SkillHealthWireFinding {
  rule: string
  count: number
  line: string | null
  countIsMeaningful: boolean
  severity?: 'warn' | 'error'
  message?: string
}

export interface SkillHealthWireDims {
  bodyChars: number | null
  bodyTokens: number | null
  supportGroups: number
  supportFiles: number | null
  churnPatches: number | null
  churnReads: number | null
  stampDensityPerKb: number | null
}

/** One health row on the wire; `unreadable` is its own verdict, never healthy. */
export interface SkillHealthWireRow {
  name: string
  verdict: 'healthy' | 'warn' | 'error' | 'unreadable' | 'needs-restructure'
  findings: SkillHealthWireFinding[]
  dims?: SkillHealthWireDims | null
  protection?: string | null
  hardCapHits?: number | null
}

/** One probe answer (`maintenance_probe` shape): `target` present only when the query carried one. */
export interface ProbeResult {
  signal: string
  target?: string
  detail: string[]
}

/** Scan completeness of one health report: any unreadable/unknown/truncated input makes it partial. */
export interface HealthScanInfo {
  status: 'complete' | 'partial'
  unreadable: readonly string[]
  /** Skills whose support listing was unavailable (unknown, never folded to empty). */
  supportUnknown: readonly string[]
  /** Skills with at least one listed support file whose content could not be read. */
  supportIncomplete: readonly string[]
  /** Some bounded read (dedup pair budget, citation ref budget, event window) hit its limit. */
  truncated: boolean
  reasons: readonly string[]
}

/** One DB snapshot: every live skill (unreadable ones included) plus library-wide reads. */
export interface HealthSnapshot {
  skills: DriftSkillSnapshot[]
  usageObserved: UsageObservedState
  unreadable: string[]
  supportUnknown: string[]
  /** Bounded reads that hit their limit: event windows only (dedup/citation limits are computed by the report). */
  truncated: { feedback: boolean; hardCap: boolean }
  rev: number
}

/** The full read model returned by `HealthService.assessHealth()` (28 §6.6B/§6.7). */
export interface HealthReport {
  rows: SkillHealthWireRow[]
  library: ReadonlyArray<DriftSignal>
  skills: ReadonlyArray<DriftSkillAssessment>
  /** Skills whose union warn (quality_warn || feedback_warn) is true. */
  warned: string[]
  /** Skills whose feedback warn is unknown (event read truncated and no recorded flag). */
  warnUnknown: string[]
  usageObserved: UsageObservedState
  scan: HealthScanInfo
  signalsVersion: string
  rev: number
}
