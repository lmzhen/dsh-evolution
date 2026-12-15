/**
 * Drift-signal calculators shared by the facts report, the probe and the rows
 * (28 §6.6B; old `drift-signals.ts` + the row projection from
 * `curator/health-view.ts` + `skill-health.ts`).
 *
 * Pure functions over snapshots: no IO, no writes. A signal whose input is
 * missing or unreadable stays `unknown` — a partial scan never reads as clean
 * (CS-06 support listing, CS-09 resolved pointers, CS-10 unknown support
 * counts, unreadable SKILL.md rows). The probe and the facts block call the
 * same calculators, so they cannot disagree about a value.
 */
import { fencedLineMask, scanBodyHooks } from '../document-body.ts'
import {
  isFileShapedPath,
  missingSupportPointers,
  unhookedSupportPointers,
  type CitationReport,
} from '../reference-index.ts'
import { graphemeCount } from '../../text-metrics.ts'
import {
  AUTHORING_DESCRIPTION_BAR,
  DEFAULT_HEALTH_THRESHOLDS,
  DEFAULT_STALE_AFTER_DAYS,
  DRIFT_MAX_LINE_CHARS,
  LOW_QUALITY_THRESHOLD,
  MAX_SKILL_CONTENT_CHARS,
  UNCALIBRATED_RULES,
  assessStructureHealth,
  lintSkill,
  softBodyTokenBudget,
  type CitationHealth,
  type CitationHealthRef,
  type DriftReport,
  type DriftSignal,
  type DriftSkillAssessment,
  type DriftSkillSnapshot,
  type DriftVerdict,
  type LintFacts,
  type LintFinding,
  type RetirementCandidate,
  type RetirementReport,
  type RetirementStatus,
  type SkillDims,
  type SkillHealthThresholds,
  type SkillHealthWireDims,
  type SkillHealthWireFinding,
  type SkillHealthWireRow,
} from './health-model.ts'
import { computeDedupGroups, computePrefixClusters } from './health-similarity.ts'

/** Optional dedup pair-comparison budget for callers that need to prove truncation handling. */
export interface DriftOptions {
  maxPairComparisons?: number | undefined
}

const NARROW_NAME_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'error-string', re: /^(?:err|error|exception|traceback|warn|fail)(?:[-_][a-z0-9]+)+$/i },
  { label: 'pr-number', re: /^(?:pr|issue)[-_]?\d{2,}$/i },
  { label: 'dated', re: /\d{4}-\d{2}-\d{2}/ },
  { label: 'session-verb', re: /^(?:fix|debug|audit|salvage|diagnose|investigate)[-_][a-z0-9-]+$/i },
]

/** Pure calculator result for one skill's support pointers (shared by drift + probe). */
export interface PointerFacts {
  /** Support files no body/support pointer or keep marker names (CS-09 resolved targets). */
  missing: string[]
  /** Body-only unpointed support files (same rule, without support-file association). */
  unhooked: string[]
  /** True when a listed support file could not be read: unpointed is not proven. */
  partial: boolean
}

function sig(id: string, verdict: DriftVerdict, value: string, threshold?: string, detail?: string): DriftSignal {
  return { id, verdict, value, ...(threshold === undefined ? {} : { threshold }), ...(detail === undefined ? {} : { detail }) }
}

/** Duplicate `## heading` occurrences; fenced headings and CR line endings never count. */
export function duplicateHeadings(body: string): Array<{ heading: string; count: number }> {
  const counts = new Map<string, number>()
  const lines = body.split('\n')
  const fenced = fencedLineMask(lines)
  for (let index = 0; index < lines.length; index += 1) {
    if (fenced[index] === true) continue
    const raw = lines[index] ?? ''
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const match = /^##\s+(.+)$/.exec(line)
    if (match?.[1]) {
      const heading = match[1].trim()
      if (heading) counts.set(heading, (counts.get(heading) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([heading, count]) => ({ heading, count }))
}

/** Physical lines over `max` graphemes: `{ lineNo, chars }`, 1-based line numbers; CR is a terminator. */
export function overlongLines(body: string, max = DRIFT_MAX_LINE_CHARS): Array<{ lineNo: number; chars: number }> {
  const out: Array<{ lineNo: number; chars: number }> = []
  const lines = body.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? ''
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const length = graphemeCount(line)
    if (length > max) out.push({ lineNo: index + 1, chars: length })
  }
  return out
}

/** Narrow-name shapes detected in a skill name (empty = none). */
export function narrowNameMatches(name: string): string[] {
  return NARROW_NAME_PATTERNS.filter(({ re }) => re.test(name)).map(({ label }) => label)
}

/** The shared pointer facts for a readable skill with an enumerated support list. */
export function pointerFacts(snapshot: DriftSkillSnapshot, supportFiles: readonly string[]): PointerFacts {
  const body = snapshot.body ?? ''
  return {
    missing: missingSupportPointers(body, supportFiles, snapshot.supportCitations),
    unhooked: unhookedSupportPointers(body, supportFiles),
    partial: snapshot.supportCitations !== undefined && snapshot.supportCitationsComplete === false,
  }
}

/**
 * Aggregate the body and support-file citation reports of one snapshot.
 * A partial scan (truncated budget, unreadable support file) is marked
 * incomplete so callers report unknown — never a clean pass.
 * @param snapshot - the skill's citation facts.
 * @returns counts plus dangling/unverified refs with their owning file.
 */
export function citationHealth(snapshot: DriftSkillSnapshot): CitationHealth {
  const reports: Array<{ file: string; report: CitationReport }> = []
  if (snapshot.citations !== undefined) reports.push({ file: 'SKILL.md', report: snapshot.citations })
  for (const [file, report] of snapshot.supportCitations ?? []) reports.push({ file, report })
  const dangling: CitationHealthRef[] = []
  const unverified: CitationHealthRef[] = []
  let cited = 0
  let foreign = 0
  let truncated = false
  for (const { file, report } of reports) {
    cited += report.refs.filter((ref) => ref.kind === 'citation').length
    foreign += report.foreign.length
    truncated = truncated || report.truncated
    for (const ref of report.dangling) dangling.push({ file, target: ref.target ?? ref.raw, line: ref.line })
    for (const ref of report.unverified) unverified.push({ file, target: ref.target ?? ref.raw, line: ref.line })
  }
  return {
    scanned: reports.length > 0,
    truncated,
    incomplete: snapshot.supportCitationsComplete === false,
    cited,
    foreign,
    dangling,
    unverified,
  }
}

/**
 * Support files with no readers, no citations and no `keep` marker whose owning
 * skill has been idle for at least the stale window. PROPOSAL INPUT only, and an
 * unmeasurable input yields an empty list WITH its reason, never a silent
 * "nothing qualifies".
 * @param snapshot - the skill's drift facts.
 * @param supportFiles - its enumerated support files, in listing order.
 * @returns the candidates plus the status that explains an empty list.
 */
export function retirementReport(snapshot: DriftSkillSnapshot, supportFiles: readonly string[]): RetirementReport {
  const idle = snapshot.liveness?.idleDays
  if (idle === undefined) return { candidates: [], status: 'no-age' }
  if (snapshot.citations === undefined) return { candidates: [], status: 'unscanned' }
  // A partial support scan cannot prove a file is uncited: report the reason, never a list.
  if (snapshot.supportCitationsComplete === false) return { candidates: [], status: 'unscanned' }
  if (idle < DEFAULT_STALE_AFTER_DAYS) return { candidates: [], status: 'none' }
  const cited = new Set<string>()
  for (const report of [snapshot.citations, ...(snapshot.supportCitations?.values() ?? [])]) {
    for (const ref of report.refs) if (ref.kind === 'citation' && ref.target !== null) cited.add(ref.target)
  }
  const { kept } = scanBodyHooks(snapshot.body ?? '')
  const demand = snapshot.demand ?? {}
  const candidates: RetirementCandidate[] = supportFiles
    .filter((path) => isFileShapedPath(path) && (demand[path] ?? 0) === 0 && !cited.has(path) && !kept.has(path))
    .map((path) => ({ path, idleDays: Math.floor(idle) }))
  return { candidates, status: candidates.length === 0 ? 'none' : 'listed' }
}

const RETIREMENT_STATUS_TEXT: Readonly<Record<RetirementStatus, string>> = {
  listed: 'listed',
  none: 'none',
  'no-age': 'age unknown',
  unscanned: 'citations unscanned',
}

/** V4 (design §16.6): only support files PROVEN over the content cap are named; absent map claims nothing. */
function oversizeSupportNote(supportChars: Readonly<Record<string, number>> | undefined): string {
  if (supportChars === undefined) return ''
  const oversize = Object.entries(supportChars)
    .filter(([, chars]) => chars > MAX_SKILL_CONTENT_CHARS)
    .sort((a, b) => b[1] - a[1])
  if (oversize.length === 0) return ''
  const shown = oversize.slice(0, 3).map(([path, chars]) => `${path}(${chars})`)
  return `; oversize support file(s): ${shown.join(', ')}${oversize.length > shown.length ? ' …' : ''}`
}

/** Dangling-citation verdict: a partial scan is `unknown`, never a clean pass. */
function citationSignal(snapshot: DriftSkillSnapshot): DriftSignal {
  if (snapshot.body === null) return sig('citation_resolution', 'unknown', 'not-scanned', undefined, 'SKILL.md could not be read')
  const health = citationHealth(snapshot)
  if (!health.scanned) return sig('citation_resolution', 'unknown', 'not-scanned', undefined, 'support-file list missing')
  if (health.truncated) return sig('citation_resolution', 'unknown', `truncated at ${health.cited} refs`, undefined, 'partial scan — not a clean verdict')
  if (health.incomplete) return sig('citation_resolution', 'unknown', `partial support scan (dangling=${health.dangling.length} so far)`, undefined, 'a support file could not be read — not a clean verdict')
  if (health.dangling.length > 0) {
    const missing = health.dangling.slice(0, 5).map((ref) => `${ref.file}:${ref.target}`).join(', ')
    return sig('citation_resolution', 'over', `dangling=${health.dangling.length}/${health.cited}`, 'dangling=0', `missing: ${missing}`)
  }
  return sig('citation_resolution', 'pass', `citations=${health.cited} foreign=${health.foreign}${health.unverified.length === 0 ? '' : ` unverified=${health.unverified.length}`}`)
}

/** Cold-support-file verdict: zero reads are evidence only while the window is open and the list is known. */
function demandSignal(snapshot: DriftSkillSnapshot, supportFiles: readonly string[], supportEnumerated: boolean): DriftSignal {
  if (!supportEnumerated || supportFiles.length === 0) {
    return sig('demand', 'unknown', 'not-enumerated', undefined, 'support files not enumerated')
  }
  if (snapshot.usageObserved !== true) {
    return sig('demand', 'unknown', 'window-closed', undefined, 'no observed reads yet: zero is not evidence')
  }
  const demand = snapshot.demand ?? {}
  const cold = supportFiles.filter((path) => (demand[path] ?? 0) === 0)
  const retire = retirementReport(snapshot, supportFiles)
  const retireDetail = retire.candidates.length === 0
    ? `retire: ${RETIREMENT_STATUS_TEXT[retire.status]}`
    : `retire≥${DEFAULT_STALE_AFTER_DAYS}d: ${retire.candidates.slice(0, 5).map((candidate) => `${candidate.path}(${candidate.idleDays}d)`).join(', ')}`
  if (cold.length === 0) return sig('demand', 'pass', `${supportFiles.length} warm`, 'cold=0', retireDetail)
  const sample = cold.slice(0, 5).join(', ')
  return sig('demand', 'over', `cold=${cold.length}/${supportFiles.length}`, 'cold=0', `never read: ${sample} · ${retireDetail}`)
}

function stampDensitySignal(snapshot: DriftSkillSnapshot, thresholds: SkillHealthThresholds): DriftSignal {
  if (snapshot.body === null) return sig('stamp_density', 'unknown', 'unreadable', undefined, 'SKILL.md could not be read')
  const health = assessStructureHealth({ skillName: snapshot.name, bodyChars: snapshot.body.length, bodyText: snapshot.body, supportGroups: 0 }, thresholds)
  const density = health.dims.stampDensityPerKb
  if (density === null) return sig('stamp_density', 'pass', 'below-min-body')
  return sig(
    'stamp_density',
    density >= thresholds.stampDensityPerKb ? 'over' : 'pass',
    `${density.toFixed(2)}/KB`,
    `${thresholds.stampDensityPerKb}/KB`,
  )
}

function bodySizeSignal(snapshot: DriftSkillSnapshot, thresholds: SkillHealthThresholds): DriftSignal {
  if (snapshot.body === null) return sig('body_size', 'unknown', 'unreadable', undefined, 'SKILL.md could not be read')
  const health = assessStructureHealth({ skillName: snapshot.name, bodyChars: snapshot.body.length, bodyText: snapshot.body, supportGroups: 0 }, thresholds)
  const bodyTokens = health.dims.bodyTokens
  const tokenBudget = softBodyTokenBudget(thresholds)
  return sig(
    'body_size',
    bodyTokens >= tokenBudget ? 'over' : 'pass',
    `${bodyTokens} tokens / ${snapshot.body.length} chars`,
    `${tokenBudget} tokens`,
    `body=${(bodyTokens / tokenBudget).toFixed(1)}x${oversizeSupportNote(snapshot.supportChars)}`,
  )
}

function dupHeadingSignal(snapshot: DriftSkillSnapshot): DriftSignal {
  if (snapshot.body === null) return sig('dup_heading', 'unknown', 'unreadable', undefined, 'SKILL.md could not be read')
  const dupes = duplicateHeadings(snapshot.body)
  return dupes.length === 0
    ? sig('dup_heading', 'pass', 'none')
    : sig('dup_heading', 'over', dupes.map((dupe) => `${dupe.heading}(${dupe.count})`).join(', '), 'count >= 2')
}

function overlongLineSignal(snapshot: DriftSkillSnapshot): DriftSignal {
  if (snapshot.body === null) return sig('overlong_line', 'unknown', 'unreadable', undefined, 'SKILL.md could not be read')
  const long = overlongLines(snapshot.body)
  return long.length === 0
    ? sig('overlong_line', 'pass', 'none')
    : sig('overlong_line', 'over', long.map((line) => `${line.lineNo}:${line.chars}`).join(', '), `${DRIFT_MAX_LINE_CHARS}`)
}

function pointerMissingSignal(snapshot: DriftSkillSnapshot): DriftSignal {
  if (snapshot.body === null) return sig('pointer_missing', 'unknown', 'unreadable', undefined, 'SKILL.md could not be read')
  const supportFiles = snapshot.supportFiles ?? null
  if (supportFiles === null) return sig('pointer_missing', 'unknown', 'not-enumerated', undefined, 'support files not enumerated')
  const facts = pointerFacts(snapshot, supportFiles)
  // "unhooked" is the body-only view of the same rule: surface files reachable only through a support citation.
  const unhookedExtra = facts.unhooked.filter((path) => !facts.missing.includes(path))
  const unhookedDetail = unhookedExtra.length === 0 ? undefined : `unhooked=${unhookedExtra.length}: ${unhookedExtra.slice(0, 5).join(', ')}`
  if (facts.missing.length === 0) return sig('pointer_missing', 'pass', 'none', undefined, unhookedDetail)
  if (facts.partial) {
    return sig(
      'pointer_missing',
      'unknown',
      `unpointed=${facts.missing.length} (support scan incomplete)`,
      undefined,
      `${facts.missing.slice(0, 5).join(', ')}${unhookedDetail === undefined ? '' : ' · ' + unhookedDetail}`,
    )
  }
  return sig('pointer_missing', 'over', facts.missing.join(', '), undefined, unhookedDetail)
}

function narrowNameSignal(name: string): DriftSignal {
  const narrow = narrowNameMatches(name)
  return narrow.length === 0
    ? sig('narrow_name', 'pass', 'none')
    : sig('narrow_name', 'over', narrow.join(', '), undefined, `name=${name}`)
}

function descriptionSignal(snapshot: DriftSkillSnapshot): DriftSignal {
  if (snapshot.body === null) return sig('description_chars', 'unknown', 'unreadable', `${AUTHORING_DESCRIPTION_BAR}`)
  const description = snapshot.description
  if (description === undefined) return sig('description_chars', 'unknown', 'missing', `${AUTHORING_DESCRIPTION_BAR}`)
  const length = graphemeCount(description)
  return sig(
    'description_chars',
    length > AUTHORING_DESCRIPTION_BAR ? 'over' : 'pass',
    `${length}`,
    `${AUTHORING_DESCRIPTION_BAR}`,
  )
}

function qualitySignal(quality: number | null | undefined): DriftSignal {
  return quality === null || quality === undefined
    ? sig('quality_low', 'unknown', 'not-assessed')
    : sig('quality_low', quality < LOW_QUALITY_THRESHOLD ? 'over' : 'pass', quality.toFixed(2), `${LOW_QUALITY_THRESHOLD}`)
}

function skillSignals(snapshot: DriftSkillSnapshot, thresholds: SkillHealthThresholds): DriftSignal[] {
  const supportFiles = snapshot.supportFiles ?? null
  const supportEnumerated = supportFiles !== null
  return [
    stampDensitySignal(snapshot, thresholds),
    bodySizeSignal(snapshot, thresholds),
    dupHeadingSignal(snapshot),
    overlongLineSignal(snapshot),
    pointerMissingSignal(snapshot),
    citationSignal(snapshot),
    demandSignal(snapshot, supportFiles ?? [], supportEnumerated),
    narrowNameSignal(snapshot.name),
    descriptionSignal(snapshot),
    qualitySignal(snapshot.quality),
  ]
}

/** Library-wide signals: dedup groups, prefix clusters, usage-window tri-state. */
function librarySignals(snapshots: readonly DriftSkillSnapshot[], opts: DriftOptions): { signals: DriftSignal[]; dedupTruncated: boolean } {
  const readable = snapshots.filter((snapshot): snapshot is DriftSkillSnapshot & { body: string } => snapshot.body !== null)
  const unreadableCount = snapshots.length - readable.length
  const dedup = computeDedupGroups({
    contents: new Map(readable.map((snapshot) => [snapshot.name, snapshot.body])),
    ...(opts.maxPairComparisons === undefined ? {} : { maxPairComparisons: opts.maxPairComparisons }),
  })
  const truncation = dedup.truncated ? ' (dedup scan truncated at the pair-comparison budget)' : ''
  const unreadableSuffix = unreadableCount > 0 ? ` (${unreadableCount} unreadable skill(s) not compared)` : ''
  const signals: DriftSignal[] = []
  if (dedup.groups.length === 0) {
    if (dedup.truncated) {
      signals.push(sig('dedup_group', 'unknown', 'truncated', 'size >= 2', 'the pair-comparison budget was exhausted before every pair was examined; no groups found so far is not "none"'))
    } else if (unreadableCount > 0) {
      signals.push(sig('dedup_group', 'unknown', 'incomplete', 'size >= 2', `${unreadableCount} unreadable skill(s) not compared; no groups found so far is not "none"`))
    } else {
      signals.push(sig('dedup_group', 'pass', 'none', 'size >= 2'))
    }
  } else {
    const members = dedup.groups.map((group) => group.join('|')).join(';')
    signals.push(sig(
      'dedup_group',
      'over',
      `${dedup.groups.map((group) => group.join(', ')).join(' | ')}${truncation}${unreadableSuffix}`,
      'size >= 2',
      `members=${members}${unreadableCount > 0 ? `; ${unreadableCount} unreadable skill(s) not compared` : ''}`,
    ))
  }
  const clusters = computePrefixClusters(snapshots.map((snapshot) => snapshot.name))
  signals.push(clusters.length === 0
    ? sig('prefix_cluster', 'pass', 'none', 'size >= 2')
    : sig('prefix_cluster', 'over', clusters.map((cluster) => cluster.members.join(', ')).join(' | '), 'size >= 2', `key=${clusters.map((cluster) => cluster.key).join('|')}`))
  // E-36: a missing usage-window value is unknown; a definite all-false set is unobserved; all-true is observed.
  const allProvided = snapshots.length > 0 && snapshots.every((snapshot) => snapshot.usageObserved !== null && snapshot.usageObserved !== undefined)
  signals.push(!allProvided
    ? sig('usage_observed', 'unknown', 'not-observed', undefined, 'usage window status missing')
    : snapshots.every((snapshot) => snapshot.usageObserved === true)
      ? sig('usage_observed', 'pass', 'observed')
      : sig('usage_observed', 'pass', 'unobserved'))
  return { signals, dedupTruncated: dedup.truncated }
}

/**
 * Compute all drift signals for a snapshot set. Missing inputs (quality, usage
 * window, support listing, readable body) yield `unknown` — never a fabricated
 * verdict; unreadable skills are kept as explicit `readable:false` assessments.
 * @param snapshots - skill facts in display order.
 * @param thresholds - configured thresholds; defaults to the shipped ones.
 * @param opts - optional dedup pair-comparison budget (for truncation handling).
 * @returns library signals, per-skill assessments and the dedup truncation flag.
 */
export function computeDriftSignals(
  snapshots: readonly DriftSkillSnapshot[],
  thresholds: SkillHealthThresholds = DEFAULT_HEALTH_THRESHOLDS,
  opts: DriftOptions = {},
): DriftReport {
  const { signals: library, dedupTruncated } = librarySignals(snapshots, opts)
  const skills: DriftSkillAssessment[] = snapshots.map((snapshot) => ({
    name: snapshot.name,
    readable: snapshot.body !== null,
    signals: skillSignals(snapshot, thresholds),
    ...(snapshot.protected !== undefined && snapshot.protected !== null ? { protected: snapshot.protected } : {}),
    ...(snapshot.catalogInvalid !== undefined ? { catalogInvalid: snapshot.catalogInvalid } : {}),
  }))
  return { library, skills, dedupTruncated }
}

/* ------------------------------------------------------------------ */
/* Health rows (old buildCuratorHealthView → SkillHealthWireRow)        */
/* ------------------------------------------------------------------ */

const EMPTY_DIMS: SkillHealthWireDims = {
  bodyChars: null,
  bodyTokens: null,
  supportGroups: 0,
  supportFiles: null,
  churnPatches: null,
  churnReads: null,
  stampDensityPerKb: null,
}

const EMPTY_LINT_DIMS: SkillDims = {
  bodyChars: null,
  bodyTokens: null,
  stampDensityPerKb: null,
  supportGroups: 0,
  supportFiles: null,
  stampHits: null,
  churnPatches: null,
  churnReads: null,
  hardCapHits: null,
}

function supportGroupsFor(snapshot: DriftSkillSnapshot): number {
  if (typeof snapshot.supportDirs === 'number') return snapshot.supportDirs
  const files = snapshot.supportFiles ?? null
  if (files === null) return 0
  return new Set(files.map((path) => path.split('/')[0]).filter(Boolean)).size
}

function wireFindings(findings: readonly LintFinding[]): SkillHealthWireFinding[] {
  return findings.map((finding) => ({
    rule: finding.rule,
    count: finding.count,
    line: null,
    countIsMeaningful: !UNCALIBRATED_RULES.includes(finding.rule),
    severity: finding.severity,
    message: finding.message,
  }))
}

function lintBasis(thresholds: SkillHealthThresholds): Pick<LintFacts, 'softLineTokens' | 'stampLimitPerKb' | 'churnMinPatches' | 'hardCapMinHits'> {
  return {
    softLineTokens: softBodyTokenBudget(thresholds),
    stampLimitPerKb: thresholds.stampDensityPerKb,
    churnMinPatches: thresholds.churnMinPatches,
    hardCapMinHits: thresholds.hardCapMinHits,
  }
}

/** Wire projection of one unreadable row: explicit verdict, null measurements, hard-cap/protection kept. */
function unreadableRow(snapshot: DriftSkillSnapshot, thresholds: SkillHealthThresholds): SkillHealthWireRow {
  const findings = lintSkill({
    skillName: snapshot.name,
    dims: EMPTY_LINT_DIMS,
    ...lintBasis(thresholds),
    overSoftLine: false,
    overTwiceSoftLine: false,
    readable: false,
  })
  const hardCapHits = snapshot.hardCapHits ?? null
  return {
    name: snapshot.name,
    verdict: 'unreadable',
    findings: wireFindings(findings),
    dims: { ...EMPTY_DIMS },
    hardCapHits,
    ...(typeof snapshot.protected === 'string' ? { protection: snapshot.protected } : {}),
  }
}

function readableRow(snapshot: DriftSkillSnapshot & { body: string }, thresholds: SkillHealthThresholds): SkillHealthWireRow {
  const churn = snapshot.usageObserved === true && snapshot.usageCounts?.present === true
    ? { patchCount: snapshot.usageCounts.patchCount, readCount: snapshot.usageCounts.viewCount }
    : undefined
  const supportFiles = snapshot.supportFiles ?? null
  const assessment = assessStructureHealth({
    skillName: snapshot.name,
    bodyChars: snapshot.body.length,
    bodyText: snapshot.body,
    supportGroups: supportGroupsFor(snapshot),
    ...(supportFiles === null ? {} : { supportFiles: supportFiles.length }),
    ...(churn === undefined ? {} : { patchCount: churn.patchCount, readCount: churn.readCount }),
    hardCapHits: snapshot.hardCapHits ?? null,
  }, thresholds)
  const dims: SkillHealthWireDims = {
    bodyChars: assessment.dims.bodyChars,
    bodyTokens: assessment.dims.bodyTokens,
    supportGroups: assessment.dims.supportGroups,
    supportFiles: assessment.dims.supportFiles,
    churnPatches: assessment.dims.churnPatches,
    churnReads: assessment.dims.churnReads,
    stampDensityPerKb: assessment.dims.stampDensityPerKb,
  }
  return {
    name: snapshot.name,
    verdict: assessment.verdict,
    findings: wireFindings(assessment.findings),
    dims,
    hardCapHits: snapshot.hardCapHits ?? null,
    ...(typeof snapshot.protected === 'string' ? { protection: snapshot.protected } : {}),
  }
}

/**
 * Project snapshots into health rows: unreadable skills become explicit
 * `unreadable` rows (never skipped), readable ones carry the structure-health
 * verdict/dims/findings plus hardCapHits and protection.
 * @param snapshots - skill facts in display order.
 * @param thresholds - configured thresholds; defaults to the shipped ones.
 * @returns one wire row per snapshot, in input order.
 */
export function buildHealthRows(
  snapshots: readonly DriftSkillSnapshot[],
  thresholds: SkillHealthThresholds = DEFAULT_HEALTH_THRESHOLDS,
): SkillHealthWireRow[] {
  return snapshots.map((snapshot) => snapshot.body === null
    ? unreadableRow(snapshot, thresholds)
    : readableRow(snapshot as DriftSkillSnapshot & { body: string }, thresholds))
}
