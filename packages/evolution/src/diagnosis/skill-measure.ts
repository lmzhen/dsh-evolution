/** Content analysis + per-skill probe measurement (pure; extracted from signals.ts). */
import { AUTHORING_DESCRIPTION_BAR, codePointCount, graphemeCount, readSkillDoc, validateSkillDocument, type SkillDoc } from '../shared/skilldoc.ts'
import { fencedLineMask, isFileShapedPath } from '../shared/references.ts'
import { indexReferences, type CitationReport } from './reference-citations.ts'
import { LOW_QUALITY_THRESHOLD } from './quality.ts'
import type { CitationIssue, ContentFacts, DiagnosisConfig, DocIssue, DuplicatePair, PrefixCluster, ProbeSignalFact, SearchSkill, SkillProbeFacts, SkillStructureFacts, UsageObservedState } from './types.ts'

export const SUPPORT_SPRAWL_FILES = 60
export const MAX_LINE_CHARS = 1_500
export const MIN_STAMP_BODY_CHARS = 2_000
export const DEDUP_SIMILARITY_THRESHOLD = 0.95
export const DEDUP_MAX_PAIR_COMPARISONS = 250_000

/** Stamp regex shared by stamp_density (rc versions, sha-like hex, dates). */
export const HEALTH_STAMP_RE = new RegExp(
  String.raw`\brc\.\d+\b|\b(?=[0-9a-f]{7,40}\b)[0-9a-f]*[0-9][0-9a-f]*\b|\b\d{4}-\d{2}-\d{2}(?:T[0-9:.]+(?:Z|[+-]\d{2}:?\d{2})?)?\b`,
  'g',
)

const NARROW_NAME_PATTERNS: ReadonlyArray<{ readonly label: string; readonly re: RegExp }> = [
  { label: 'error-string', re: /^(?:err|error|exception|traceback|warn|fail)(?:[-_][a-z0-9]+)+$/i },
  { label: 'pr-number', re: /^(?:pr|issue)[-_]?\d{2,}$/i },
  { label: 'dated', re: /\d{4}-\d{2}-\d{2}/ },
  { label: 'session-verb', re: /^(?:fix|debug|audit|salvage|diagnose|investigate)[-_][a-z0-9-]+$/i },
]

export function narrowNameMatches(name: string): string[] {
  return NARROW_NAME_PATTERNS.filter(({ re }) => re.test(name)).map(({ label }) => label)
}

export function duplicateHeadings(body: string): Array<{ heading: string; count: number }> {
  const counts = new Map<string, number>()
  const lines = body.split('\n')
  const fenced = fencedLineMask(lines)
  for (let index = 0; index < lines.length; index += 1) {
    if (fenced[index] === true) continue
    const raw = lines[index] ?? ''
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const heading = /^##\s+(.+)$/.exec(line)?.[1]?.trim()
    if (heading) counts.set(heading, (counts.get(heading) ?? 0) + 1)
  }
  return [...counts.entries()].filter(([, count]) => count > 1).map(([heading, count]) => ({ heading, count }))
}

export function overlongLines(body: string, max = MAX_LINE_CHARS): Array<{ lineNo: number; chars: number }> {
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

/** Old vocabulary/Jaccard helpers for near-duplicate detection. */
export function normalizeContent(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

export function vocabulary(text: string): ReadonlySet<string> {
  return new Set(normalizeContent(text).split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean))
}

export function affinity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const token of a) if (b.has(token)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}

export function prefixClusters(names: readonly string[]): PrefixCluster[] {
  const groups = new Map<string, string[]>()
  for (const name of names) {
    const key = name.toLowerCase().split(/[^a-z0-9]+/)[0]
    if (!key) continue
    const bucket = groups.get(key)
    if (bucket) bucket.push(name)
    else groups.set(key, [name])
  }
  return [...groups.entries()]
    .filter(([, members]) => members.length >= 2)
    .map(([key, members]) => ({ key, members }))
    .sort((a, b) => b.members.length - a.members.length || a.key.localeCompare(b.key))
}

export interface ContentAnalysisInput {
  readonly id: string
  readonly text: string | null
}

/** Library-level duplicate/similar/prefix analysis (pure, bounded pair comparisons). */
export function analyzeContent(skills: readonly ContentAnalysisInput[], config: DiagnosisConfig): ContentFacts {
  const readable = skills.filter((skill): skill is { id: string; text: string } => skill.text !== null).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const unreadable = skills.filter((skill) => skill.text === null).map((skill) => skill.id).sort()
  const threshold = config.analysis.duplicateSimilarity
  const budget = config.analysis.maxPairComparisons
  const exact = new Map<string, string[]>()
  for (const skill of readable) {
    const key = normalizeContent(skill.text)
    const bucket = exact.get(key)
    if (bucket) bucket.push(skill.id)
    else exact.set(key, [skill.id])
  }
  const byFirstId = (a: readonly string[], b: readonly string[]): number => (a[0] as string).localeCompare(b[0] as string)
  const duplicateGroups = [...exact.values()].filter((group) => group.length > 1).map((group) => [...group].sort()).sort(byFirstId)
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    const root = parent.get(x) ?? x
    if (root !== x) parent.set(x, find(root))
    return parent.get(x) ?? x
  }
  const union = (a: string, b: string): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(rb, ra)
  }
  for (const group of duplicateGroups) for (let index = 1; index < group.length; index += 1) union(group[0] as string, group[index] as string)
  const vocab = new Map<string, ReadonlySet<string>>()
  const vocabOf = (skill: { id: string; text: string }): ReadonlySet<string> => {
    let set = vocab.get(skill.id)
    if (set === undefined) {
      set = vocabulary(skill.text)
      vocab.set(skill.id, set)
    }
    return set
  }
  const similarPairs: DuplicatePair[] = []
  let compared = 0
  let truncated = false
  for (let i = 0; i < readable.length && !truncated; i += 1) {
    const a = readable[i] as { id: string; text: string }
    for (let j = i + 1; j < readable.length; j += 1) {
      if (compared >= budget) {
        truncated = true
        break
      }
      compared += 1
      const b = readable[j] as { id: string; text: string }
      const ta = vocabOf(a)
      const tb = vocabOf(b)
      if (Math.max(ta.size, tb.size) / Math.max(1, Math.min(ta.size, tb.size)) > 5) continue
      const score = affinity(ta, tb)
      if (score < threshold) continue
      union(a.id, b.id)
      if (normalizeContent(a.text) !== normalizeContent(b.text)) similarPairs.push({ a: a.id, b: b.id, affinity: Math.round(score * 10000) / 10000 })
    }
  }
  similarPairs.sort((a, b) => (a.a !== b.a ? (a.a < b.a ? -1 : 1) : a.b < b.b ? -1 : a.b > b.b ? 1 : 0))
  const groups = new Map<string, string[]>()
  for (const skill of readable) {
    const root = find(skill.id)
    const bucket = groups.get(root)
    if (bucket) bucket.push(skill.id)
    else groups.set(root, [skill.id])
  }
  const dedupGroups = [...groups.values()].filter((group) => group.length > 1).map((group) => [...group].sort()).sort(byFirstId)
  return {
    duplicateGroups,
    similarPairs,
    prefixClusters: prefixClusters(skills.map((skill) => skill.id).sort()),
    dedupGroups,
    dedupTruncated: truncated,
    unreadableSkills: unreadable,
  }
}

const NAME_ISSUE_REASONS = new Set(['name', 'name-shape', 'name-length', 'name-mismatch'])

export interface SkillMeasureInput {
  readonly skillId: string; readonly text: string | null; readonly supportFiles: readonly string[]
  readonly supportTexts: ReadonlyMap<string, string>; readonly supportUnreadable: boolean
  readonly supportReads: Readonly<Record<string, number>>; readonly usageObserved: UsageObservedState
  readonly qualityScore: number | null
}
export interface SkillMeasureResult {
  readonly readable: boolean; readonly doc: SkillDoc | null; readonly description?: string
  readonly descriptionMissing: boolean; readonly docIssues: readonly DocIssue[]; readonly nameIssues: readonly DocIssue[]
  readonly structure: SkillStructureFacts; readonly probes: SkillProbeFacts; readonly searchSkill?: SearchSkill
}

interface CitationAggregate {
  cited: number
  foreign: number
  dangling: CitationIssue[]
  unverified: CitationIssue[]
  truncated: boolean
}

function aggregateCitations(reports: ReadonlyArray<{ file: string; report: CitationReport }>): CitationAggregate {
  const out: CitationAggregate = { cited: 0, foreign: 0, dangling: [], unverified: [], truncated: false }
  for (const { file, report } of reports) {
    out.cited += report.refs.filter((ref) => ref.kind === 'citation').length
    out.foreign += report.foreign.length
    out.truncated = out.truncated || report.truncated
    for (const ref of report.dangling) out.dangling.push({ file, target: ref.target ?? ref.raw, line: ref.line })
    for (const ref of report.unverified) out.unverified.push({ file, target: ref.target ?? ref.raw, line: ref.line })
  }
  return out
}

function collectSkillDocIssues(input: SkillMeasureInput, config: DiagnosisConfig, rawDoc: SkillDoc | null): { docIssues: DocIssue[]; nameIssues: DocIssue[] } {
  const docIssues: DocIssue[] = []
  const nameIssues: DocIssue[] = []
  if (input.text === null) {
    docIssues.push({ code: 'SKILL_UNREADABLE', reason: 'unreadable' })
  } else {
    const validation = validateSkillDocument(input.text, {
      expectedName: input.skillId,
      limits: {
        maxNameLength: config.write.maxSkillNameLength,
        maxDescriptionLength: config.write.maxSkillDescriptionChars,
        maxSkillContentChars: config.write.skillContentChars,
      },
    })
    if (!validation.ok) {
      const reason = String(validation.params['reason'] ?? validation.code)
      const issue: DocIssue = { code: validation.code, reason, params: validation.params }
      if (NAME_ISSUE_REASONS.has(reason)) nameIssues.push(issue)
      else docIssues.push(issue)
    } else if (rawDoc !== null && rawDoc.catalogInvalid) {
      docIssues.push({
        code: 'SKILL_INVALID',
        reason: rawDoc.strictFailed ? 'yaml' : rawDoc.platformStringSplit.length > 0 ? 'platform-string' : 'unsafe-value',
      })
    }
  }
  return { docIssues, nameIssues }
}

function buildSkillProbes(input: SkillMeasureInput, config: DiagnosisConfig, structure: SkillStructureFacts): SkillProbeFacts {
  const fact = (verdict: ProbeSignalFact['verdict'], value: string, extra: Partial<ProbeSignalFact> = {}): ProbeSignalFact => ({
    verdict,
    value,
    ...(extra.threshold === undefined ? {} : { threshold: extra.threshold }),
    ...(extra.detail === undefined ? {} : { detail: extra.detail }),
    ...(extra.data === undefined ? {} : { data: extra.data }),
  })
  const compared = (over: boolean, value: string, threshold: string, data?: Readonly<Record<string, unknown>>): ProbeSignalFact =>
    fact(over ? 'over' : 'pass', value, { threshold, ...(data === undefined ? {} : { data }) })
  const unreadable = (): ProbeSignalFact => fact('unknown', 'unreadable')
  const softBody = config.health.softBodyChars
  const stampDensity = structure.stampDensityPerKb
  const descriptionBar = `${AUTHORING_DESCRIPTION_BAR}`
  const stamp: ProbeSignalFact = input.text === null ? unreadable() : stampDensity === null ? fact('pass', 'below-min-body')
    : compared(stampDensity >= config.health.stampDensityPerKb, `${stampDensity.toFixed(2)}/KB`, `${config.health.stampDensityPerKb}/KB`, { density: stampDensity, hits: structure.stampHits })
  const bodySize: ProbeSignalFact = input.text === null ? unreadable()
    : compared((structure.textChars as number) >= softBody, `${structure.textChars} chars`, `${softBody} chars`, { chars: structure.textChars, softBodyChars: softBody })
  const dupHeading: ProbeSignalFact = input.text === null ? unreadable() : structure.dupHeadings.length === 0
    ? fact('pass', 'none', { threshold: 'count >= 2' })
    : fact('over', structure.dupHeadings.map((item) => `${item.heading}(${item.count})`).join(', '), { threshold: 'count >= 2' })
  const overlongLine: ProbeSignalFact = input.text === null ? unreadable() : structure.overlongLines.length === 0
    ? fact('pass', 'none', { threshold: `${MAX_LINE_CHARS}` })
    : fact('over', structure.overlongLines.map((line) => `${line.lineNo}:${line.chars}`).join(', '), { threshold: `${MAX_LINE_CHARS}` })
  const pointer: ProbeSignalFact = input.text === null ? unreadable() : structure.supportPartial
    ? fact('unknown', `unpointed=${structure.orphanSupport.length} (support scan incomplete)`, { data: { orphanSupport: [...structure.orphanSupport], supportPartial: true } })
    : structure.orphanSupport.length === 0 ? fact('pass', 'none', { data: { orphanSupport: [] } })
      : fact('over', structure.orphanSupport.join(', '), { data: { orphanSupport: [...structure.orphanSupport] } })
  const citation: ProbeSignalFact = input.text === null ? fact('unknown', 'not-scanned') : structure.citationTruncated
    ? fact('unknown', `truncated at ${structure.cited} refs`, { data: { truncated: true, cited: structure.cited } })
    : structure.citationIncomplete
      ? fact('unknown', `partial support scan (dangling=${structure.dangling.length} so far)`, { data: { incomplete: true, dangling: structure.dangling } })
      : structure.dangling.length > 0
        ? fact('over', `dangling=${structure.dangling.length}/${structure.cited}`, { threshold: 'dangling=0', data: { cited: structure.cited, foreign: structure.foreign, dangling: structure.dangling, unverified: structure.unverified } })
        : fact('pass', `citations=${structure.cited} foreign=${structure.foreign}${structure.unverified.length === 0 ? '' : ` unverified=${structure.unverified.length}`}`, { threshold: 'dangling=0', data: { cited: structure.cited, foreign: structure.foreign, dangling: [], unverified: structure.unverified } })
  const demand: ProbeSignalFact = input.supportFiles.length === 0
    ? fact('unknown', 'not-enumerated')
    : input.usageObserved !== 'observed'
      ? fact('unknown', 'window-closed', { data: { usageObserved: input.usageObserved } })
      : structure.coldSupport.length === 0
        ? fact('pass', `${input.supportFiles.length} warm`, { threshold: 'cold=0' })
        : fact('over', `cold=${structure.coldSupport.length}/${input.supportFiles.length}`, { threshold: 'cold=0', data: { coldSupport: [...structure.coldSupport] } })
  const narrow: ProbeSignalFact = structure.narrowNameShapes.length === 0
    ? fact('pass', 'none')
    : fact('over', structure.narrowNameShapes.join(', '), { data: { shapes: [...structure.narrowNameShapes] } })
  const descriptionProbe: ProbeSignalFact = input.text === null
    ? fact('unknown', 'unreadable', { threshold: descriptionBar })
    : structure.descriptionMissing
      ? fact('unknown', 'missing', { threshold: descriptionBar })
      : compared((structure.descriptionChars as number) > AUTHORING_DESCRIPTION_BAR, `${structure.descriptionChars}`, descriptionBar, { chars: structure.descriptionChars })
  const qualityProbe: ProbeSignalFact = input.qualityScore === null
    ? fact('unknown', 'not-assessed', { threshold: `${LOW_QUALITY_THRESHOLD}` })
    : compared(input.qualityScore < LOW_QUALITY_THRESHOLD, input.qualityScore.toFixed(2), `${LOW_QUALITY_THRESHOLD}`, { score: input.qualityScore })
  return {
    stamp_density: stamp, body_size: bodySize, dup_heading: dupHeading, overlong_line: overlongLine,
    pointer_missing: pointer, citation_resolution: citation, demand, narrow_name: narrow,
    description_chars: descriptionProbe, quality_low: qualityProbe,
  }
}

/** Measure one skill: validation, structure/probe facts and optional searchable summary. */
export function measureSkill(input: SkillMeasureInput, config: DiagnosisConfig): SkillMeasureResult {
  const rawDoc = input.text === null ? null : readSkillDoc(input.text)
  const { docIssues, nameIssues } = collectSkillDocIssues(input, config, rawDoc)
  const descriptionRaw = rawDoc?.frontmatter['description']
  const description = descriptionRaw !== undefined && descriptionRaw !== '' ? descriptionRaw : undefined
  const descriptionMissing = description === undefined
  const body = rawDoc?.body ?? (input.text ?? '')
  const citationReports: Array<{ file: string; report: CitationReport }> = []
  const citedTargets = new Set<string>()
  const addReport = (file: string, content: string): void => {
    const report = indexReferences({ content, file, files: input.supportFiles })
    citationReports.push({ file, report })
    for (const ref of report.refs) if (ref.kind === 'citation' && ref.target !== null) citedTargets.add(ref.target)
  }
  if (input.text !== null) {
    addReport('SKILL.md', rawDoc?.body ?? input.text)
    for (const path of input.supportFiles) {
      const content = input.supportTexts.get(path)
      if (content !== undefined) addReport(path, content)
    }
  }
  const citations = aggregateCitations(citationReports)
  const orphanSupport = input.text === null ? [] : input.supportFiles.filter((path) => isFileShapedPath(path) && !citedTargets.has(path)).sort()
  const coldSupport = input.usageObserved === 'observed' ? input.supportFiles.filter((path) => (input.supportReads[path] ?? 0) === 0).sort() : []
  const textChars = input.text === null ? null : codePointCount(input.text)
  let stampDensity: number | null = null
  let stampHits: number | null = null
  if (input.text !== null && textChars !== null && textChars >= MIN_STAMP_BODY_CHARS) {
    stampHits = (input.text.match(HEALTH_STAMP_RE) ?? []).length
    stampDensity = stampHits / Math.max(1, textChars / 1024)
  }
  const dupHeadings = input.text === null ? [] : duplicateHeadings(body)
  const overlong = input.text === null ? [] : overlongLines(body)
  const supportPartial = input.text !== null && input.supportUnreadable
  const narrowShapes = narrowNameMatches(input.skillId)
  const descriptionChars = description === undefined ? null : graphemeCount(description)
  const structure: SkillStructureFacts = {
    textChars, bodyChars: input.text === null ? null : codePointCount(body), descriptionChars, descriptionMissing,
    stampDensityPerKb: stampDensity, stampHits, dupHeadings, overlongLines: overlong,
    cited: citations.cited, dangling: citations.dangling, unverified: citations.unverified, foreign: citations.foreign,
    citationTruncated: citations.truncated, citationIncomplete: input.text !== null && input.supportUnreadable,
    orphanSupport, supportPartial, coldSupport, narrowNameShapes: narrowShapes, docIssues, nameIssues,
  }
  const probes = buildSkillProbes(input, config, structure)
  const valid = input.text !== null && rawDoc !== null && docIssues.length === 0 && nameIssues.length === 0 && rawDoc.body.trim() !== ''
  const searchSkill: SearchSkill | undefined = valid && rawDoc !== null
    ? {
        id: input.skillId,
        name: rawDoc.frontmatter['name'] ?? input.skillId,
        description: rawDoc.frontmatter['description'] ?? '',
        ...(rawDoc.frontmatter['whenToUse'] === undefined ? {} : { whenToUse: rawDoc.frontmatter['whenToUse'] }),
        body: rawDoc.body,
      }
    : undefined
  return {
    readable: input.text !== null, doc: rawDoc, ...(description === undefined ? {} : { description }),
    descriptionMissing, docIssues, nameIssues, structure, probes, ...(searchSkill === undefined ? {} : { searchSkill }),
  }
}
