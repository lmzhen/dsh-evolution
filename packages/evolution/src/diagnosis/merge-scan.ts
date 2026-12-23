/**
 * Deterministic merge candidate scan (pure, no IO/clock/model). Semantics from
 * frozen 0.70.1 merge features+prescreen: IDF-weighted cosine + Jaccard, shared
 * refs, cross-mentions/umbrellas, ordered rules, score/usage/pairKey ranking and
 * a configurable cap; archived skills never enter discovery, protected/pinned
 * skills are excluded at admission only. Golden thresholds are deliberately NOT here.
 */
import { readSkillDoc } from '../shared/skilldoc.ts'
import { scanSupportRefs } from './reference-citations.ts'
import type { EntryAttrs } from '../shared/model.ts'
import type {
  MergeCandidate, MergeCandidateFeatures, MergeExclusion, MergeExclusionReason, MergeFeedbackInput,
  MergeMentionRelation, MergeScanOptions, MergeScanResult, MergeScanSkill, MergeThresholds,
} from './types.ts'

export const DEFAULT_MERGE_THRESHOLDS: MergeThresholds = {
  nearDuplicateDescCosine: 0.75, nearDuplicateBodyCosine: 0.6, mentionBodyCosine: 0.25,
  sharedRefBodyCosine: 0.18, sharedRefDescCosine: 0.08, sharedNameBodyCosine: 0.2,
  sharedNameDescCosine: 0.15, highContentBodyCosine: 0.42, highContentDescCosine: 0.22, siblingNoise: true,
}
export const DEFAULT_MERGE_MAX_CANDIDATES = 20
/** Unordered pairs the legacy deterministic scan may evaluate by default (same bound as health dedup). */
export const DEFAULT_MERGE_MAX_PAIR_COMPARISONS = 250_000

/** Stable pair key: names sorted, joined by NUL. */
export function pairKey(a: string, b: string): string { return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}` }

export function pairNames(key: string): { readonly a: string; readonly b: string } | null {
  const parts = key.split('\u0000')
  if (parts.length !== 2) return null
  const [a, b] = parts
  return a === undefined || b === undefined || a === '' || b === '' || a >= b ? null : { a, b }
}

/** Deterministic row id: FNV-1a 32 → `mr_` + base36 padded to 7 (golden identity). */
export function rowIdOf(key: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `mr_${hash.toString(36).padStart(7, '0')}`
}

export function rowIdForPair(a: string, b: string): string { return rowIdOf(pairKey(a, b)) }

const STOPWORDS = new Set(
  'the and for with in on by from use when see this is are be or as at it its that an their every only then into than not to of a do does can may must should will would you your we our they them has have had was were which who whom what how all any each other some such no nor too very just also more most'.split(' '),
)

/** Generic word tokens (Unicode letters/digits; hyphen/slash split names and paths). */
export function tokenize(text: string): string[] {
  const out: string[] = []
  for (const match of text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0]
    if (token.length > 1 && !STOPWORDS.has(token)) out.push(token)
  }
  return out
}

function uniqSorted(values: Iterable<string>): string[] { return [...new Set(values)].sort() }
function num(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0 }
function stableNumber(value: number): number { return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0 }
function round4(value: number): number { return Math.round(value * 10000) / 10000 }

interface SkillFeatures {
  name: string; content: string; description: string; whenToUse: string; body: string
  supportFiles: string[]; supportRefs: string[]; nameTokens: string[]; descTokens: string[]; bodyTokens: string[]
  archived: boolean; managed: boolean; protectedBy: readonly string[]; protectionUnknown: boolean
  usage: { useCount: number; viewCount: number; patchCount: number }
  feedback: { positive: number; negative: number }
}
interface CorpusIndex { n: number; skills: SkillFeatures[]; df: Map<string, number> }
interface PairFeatures extends Omit<MergeCandidateFeatures, 'mentions'> {
  a: string; b: string; pairKey: string; rowId: string; mentionsAB: boolean; mentionsBA: boolean; siblingUnderUmbrella: boolean
}

function protectionOf(attrs: EntryAttrs | undefined, protectedSkillNames: readonly string[], name: string): string[] {
  const reasons: string[] = []
  if (attrs?.bundled === true) reasons.push('bundled')
  if (attrs?.hubInstalled === true) reasons.push('hub-installed')
  if (attrs?.pinned === true) reasons.push('pinned')
  if (attrs?.protectedName === true || protectedSkillNames.includes(name)) reasons.push('protected-name')
  return reasons
}

function feedbackRatio(feedback: MergeFeedbackInput | undefined): number | null {
  const positive = num(feedback?.positive)
  const negative = num(feedback?.negative)
  return positive + negative === 0 ? null : stableNumber(positive / (positive + negative))
}

function extractFeatures(input: MergeScanSkill, protectedSkillNames: readonly string[]): SkillFeatures {
  const doc = readSkillDoc(input.content)
  const body = doc?.body ?? input.content
  const description = typeof doc?.frontmatter['description'] === 'string' ? doc.frontmatter['description'] : ''
  const whenToUse = typeof doc?.frontmatter['whenToUse'] === 'string' ? doc.frontmatter['whenToUse'] : ''
  const supportFiles = uniqSorted(input.supportFiles ?? [])
  const supportRefs = uniqSorted([...scanSupportRefs(input.content), ...supportFiles])
  const attrs = input.attrs
  return {
    name: input.name, content: input.content, description, whenToUse, body, supportFiles, supportRefs,
    nameTokens: tokenize(input.name.replace(/-/g, ' ')), descTokens: tokenize(`${description} ${whenToUse}`), bodyTokens: tokenize(body),
    archived: input.archived === true, managed: attrs?.managed !== false,
    protectedBy: protectionOf(attrs, protectedSkillNames, input.name), protectionUnknown: input.protectionUnknown === true,
    usage: { useCount: num(input.usage?.useCount), viewCount: num(input.usage?.viewCount), patchCount: num(input.usage?.patchCount) },
    feedback: { positive: num(input.feedback?.positive), negative: num(input.feedback?.negative) },
  }
}

function buildCorpus(skills: readonly MergeScanSkill[], protectedSkillNames: readonly string[]): CorpusIndex {
  const features = skills.map((skill) => extractFeatures(skill, protectedSkillNames)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const df = new Map<string, number>()
  for (const item of features) {
    for (const token of new Set([...item.nameTokens, ...item.descTokens, ...item.bodyTokens])) df.set(token, (df.get(token) ?? 0) + 1)
  }
  return { n: features.length, skills: features, df }
}

function idf(index: CorpusIndex, token: string): number { return Math.log(1 + index.n / (index.df.get(token) ?? 1)) }

function counts(tokens: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const token of tokens) out.set(token, (out.get(token) ?? 0) + 1)
  return out
}

function weightedCosine(index: CorpusIndex, aTokens: readonly string[], bTokens: readonly string[]): number {
  const a = counts(aTokens); const b = counts(bTokens)
  let dot = 0; let na = 0; let nb = 0
  for (const [token, count] of a) {
    const weight = idf(index, token)
    na += (count * weight) ** 2
    const other = b.get(token)
    if (other !== undefined) dot += count * other * weight * weight
  }
  for (const [token, count] of b) {
    const weight = idf(index, token)
    nb += (count * weight) ** 2
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb)
}

function jaccard(aTokens: readonly string[], bTokens: readonly string[]): number {
  const a = new Set(aTokens); const b = new Set(bTokens)
  if (a.size === 0 && b.size === 0) return 0
  let inter = 0
  for (const token of a) if (b.has(token)) inter += 1
  return inter / (a.size + b.size - inter)
}

function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

export function mentionsName(text: string, name: string): boolean {
  return new RegExp(`(^|[^a-z0-9-])${escapeRegExp(name.toLowerCase())}($|[^a-z0-9-])`).test(text.toLowerCase())
}

function searchableText(item: SkillFeatures): string { return `${item.body}\n${item.description}\n${item.whenToUse}` }

function rawPair(index: CorpusIndex, a: SkillFeatures, b: SkillFeatures): Omit<PairFeatures, 'commonUmbrellas' | 'siblingUnderUmbrella'> {
  const key = pairKey(a.name, b.name)
  return {
    a: a.name, b: b.name, pairKey: key, rowId: rowIdOf(key),
    sharedRefs: a.supportRefs.filter((ref) => b.supportRefs.includes(ref)).sort(),
    nameOverlap: uniqSorted(a.nameTokens.filter((token) => b.nameTokens.includes(token))),
    descCosine: stableNumber(weightedCosine(index, a.descTokens, b.descTokens)),
    bodyCosine: stableNumber(weightedCosine(index, a.bodyTokens, b.bodyTokens)),
    descJaccard: stableNumber(jaccard(a.descTokens, b.descTokens)),
    bodyJaccard: stableNumber(jaccard(a.bodyTokens, b.bodyTokens)),
    mentionsAB: mentionsName(searchableText(a), b.name), mentionsBA: mentionsName(searchableText(b), a.name),
    usage: {
      a: a.usage.useCount + a.usage.viewCount + a.usage.patchCount,
      b: b.usage.useCount + b.usage.viewCount + b.usage.patchCount,
    },
    feedback: { a: feedbackRatio(a.feedback), b: feedbackRatio(b.feedback) },
  }
}

interface PairScan {
  pairs: PairFeatures[]
  evaluatedPairs: number
  totalPairs: number
  truncated: boolean
}

function buildPairFeatures(index: CorpusIndex, maxPairs: number): PairScan {
  const totalPairs = index.skills.length < 2 ? 0 : (index.skills.length * (index.skills.length - 1)) / 2
  const limit = Number.isFinite(maxPairs) ? Math.max(0, Math.floor(maxPairs)) : totalPairs
  const raw: Array<Omit<PairFeatures, 'commonUmbrellas' | 'siblingUnderUmbrella'>> = []
  for (let i = 0; i < index.skills.length && raw.length < limit; i += 1) {
    for (let j = i + 1; j < index.skills.length && raw.length < limit; j += 1) {
      raw.push(rawPair(index, index.skills[i] as SkillFeatures, index.skills[j] as SkillFeatures))
    }
  }
  const umbrellas = new Map<string, Set<string>>()
  const add = (child: string, umbrella: string): void => {
    const set = umbrellas.get(child) ?? new Set<string>()
    set.add(umbrella); umbrellas.set(child, set)
  }
  for (const pair of raw) {
    if (pair.mentionsAB) add(pair.a, pair.b)
    if (pair.mentionsBA) add(pair.b, pair.a)
  }
  const pairs = raw.map((pair): PairFeatures => {
    const ua = umbrellas.get(pair.a) ?? new Set<string>(); const ub = umbrellas.get(pair.b) ?? new Set<string>()
    const common = [...ua].filter((name) => ub.has(name) && name !== pair.a && name !== pair.b).sort()
    return { ...pair, commonUmbrellas: common, siblingUnderUmbrella: common.length > 0 && !pair.mentionsAB && !pair.mentionsBA }
  })
  return { pairs, evaluatedPairs: raw.length, totalPairs, truncated: raw.length < totalPairs }
}

type PairClassification =
  | { readonly candidate: false; readonly reason: 'sibling-noise' | 'below-threshold' }
  | { readonly candidate: true; readonly reasons: readonly string[]; readonly score: number }

/** Ordered classifier rules from the frozen prescreen; thresholds come from config. */
function classifyPair(f: PairFeatures, t: MergeThresholds): PairClassification {
  const hit = (reason: string, score: number): PairClassification => ({ candidate: true, reasons: [reason], score })
  const nearDuplicate = f.descCosine >= t.nearDuplicateDescCosine && f.bodyCosine >= t.nearDuplicateBodyCosine
  if (f.siblingUnderUmbrella && !nearDuplicate && t.siblingNoise) return { candidate: false, reason: 'sibling-noise' }
  if (nearDuplicate) return hit('duplicate', 0.9 + 0.5 * f.bodyCosine + 0.3 * f.descCosine)
  const mentions = f.mentionsAB || f.mentionsBA
  if (mentions && (f.sharedRefs.length > 0 || f.bodyCosine >= t.mentionBodyCosine)) {
    const both = f.mentionsAB && f.mentionsBA ? 0.05 : 0
    return hit('explicit-mention+content', 0.75 + 0.35 * f.bodyCosine + 0.1 * Math.min(2, f.sharedRefs.length) + both)
  }
  if (f.sharedRefs.length > 0 && f.bodyCosine >= t.sharedRefBodyCosine && f.descCosine >= t.sharedRefDescCosine) {
    return hit('shared-ref+content', 0.6 + 0.35 * f.bodyCosine + 0.15 * f.descCosine + 0.05 * Math.min(2, f.sharedRefs.length))
  }
  if (f.nameOverlap.length > 0 && f.bodyCosine >= t.sharedNameBodyCosine && f.descCosine >= t.sharedNameDescCosine) {
    return hit('shared-name-token+content', 0.45 + 0.4 * f.bodyCosine + 0.2 * f.descCosine + 0.05 * Math.min(2, f.nameOverlap.length))
  }
  if (f.bodyCosine >= t.highContentBodyCosine && f.descCosine >= t.highContentDescCosine) {
    return hit('high-content-overlap', 0.35 + 0.4 * f.bodyCosine + 0.2 * f.descCosine)
  }
  return { candidate: false, reason: 'below-threshold' }
}

function mentionRelation(f: PairFeatures): MergeMentionRelation {
  return f.mentionsAB && f.mentionsBA ? 'both' : f.mentionsAB ? 'ab' : f.mentionsBA ? 'ba' : 'none'
}

function toCandidate(f: PairFeatures, classified: { readonly reasons: readonly string[]; readonly score: number }): MergeCandidate {
  const features: MergeCandidateFeatures = {
    sharedRefs: f.sharedRefs, nameOverlap: f.nameOverlap, descCosine: f.descCosine, bodyCosine: f.bodyCosine,
    descJaccard: f.descJaccard, bodyJaccard: f.bodyJaccard, mentions: mentionRelation(f),
    commonUmbrellas: f.commonUmbrellas, usage: f.usage, feedback: f.feedback,
  }
  return { a: f.a, b: f.b, pairKey: f.pairKey, rowId: f.rowId, score: round4(classified.score), reasons: classified.reasons, features, source: 'prescreen' }
}

function byRank(x: MergeCandidate, y: MergeCandidate): number {
  if (y.score !== x.score) return y.score - x.score
  const ux = x.features.usage.a + x.features.usage.b; const uy = y.features.usage.a + y.features.usage.b
  if (uy !== ux) return uy - ux
  return x.pairKey < y.pairKey ? -1 : x.pairKey > y.pairKey ? 1 : 0
}

function normalizeMaxCandidates(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_MERGE_MAX_CANDIDATES
  return Math.max(0, Math.floor(value))
}

function normalizePairBudget(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_MERGE_MAX_PAIR_COMPARISONS
  return Math.max(0, Math.floor(value))
}

function resolveThresholds(patch: Partial<MergeThresholds> | undefined): MergeThresholds {
  const out = { ...DEFAULT_MERGE_THRESHOLDS }
  for (const key of Object.keys(DEFAULT_MERGE_THRESHOLDS) as Array<keyof MergeThresholds>) {
    const value = patch?.[key]
    if (value !== undefined) (out as Record<string, unknown>)[key] = value
  }
  return out
}

interface Admission { readonly eligible: boolean; readonly reason?: MergeExclusionReason; readonly protection?: readonly string[] }

function admissionOf(f: SkillFeatures): Admission {
  if (f.protectionUnknown) return { eligible: false, reason: 'protection-unknown' }
  if (f.protectedBy.length > 0) return { eligible: false, reason: 'protected', protection: f.protectedBy }
  if (f.archived) return { eligible: false, reason: 'archived' }
  if (!f.managed) return { eligible: false, reason: 'not-managed' }
  return { eligible: true }
}

/**
 * Scan skills for deterministic merge candidates. Archived skills are removed
 * before pair feature building; protected/pinned skills stay in discovery and
 * are excluded at admission (typed reasons).
 */
export function scanMergeCandidates(skills: readonly MergeScanSkill[], options: MergeScanOptions = {}): MergeScanResult {
  const maxCandidates = normalizeMaxCandidates(options.maxCandidates)
  const maxPairComparisons = normalizePairBudget(options.maxPairComparisons)
  const thresholds = resolveThresholds(options.thresholds)
  const protectedSkillNames = options.protectedSkillNames ?? []
  const archivedCount = skills.filter((skill) => skill.archived === true).length
  const present = skills.filter((skill) => skill.archived !== true)
  const index = buildCorpus(present, protectedSkillNames)
  const scan = buildPairFeatures(index, maxPairComparisons)
  const candidates: MergeCandidate[] = []
  let belowThreshold = 0; let siblingNoise = 0
  for (const pair of scan.pairs) {
    const classified = classifyPair(pair, thresholds)
    if (!classified.candidate) {
      if (classified.reason === 'sibling-noise') siblingNoise += 1
      else belowThreshold += 1
      continue
    }
    candidates.push(toCandidate(pair, classified))
  }
  candidates.sort(byRank)
  const capped = candidates.slice(0, maxCandidates)
  const decision = new Map<string, Admission>()
  for (const skill of index.skills) decision.set(skill.name, admissionOf(skill))
  const admitted: MergeCandidate[] = []; const excluded: MergeExclusion[] = []
  for (const candidate of capped) {
    const da = decision.get(candidate.a) ?? { eligible: false, reason: 'unknown-skill' as const }
    const db = decision.get(candidate.b) ?? { eligible: false, reason: 'unknown-skill' as const }
    if (da.eligible && db.eligible) {
      admitted.push(candidate)
      continue
    }
    const side = !da.eligible && !db.eligible ? 'both' : !da.eligible ? 'a' : 'b'
    const reason = !da.eligible ? (da.reason ?? 'not-managed') : (db.reason ?? 'not-managed')
    const protection = [...(da.protection ?? []), ...(db.protection ?? [])]
    excluded.push({
      pairKey: candidate.pairKey, a: candidate.a, b: candidate.b, reason, side,
      ...(protection.length === 0 ? {} : { protection: [...new Set(protection)].sort() }),
    })
  }
  return {
    candidates: capped, admitted, excluded, evaluatedPairs: scan.evaluatedPairs, totalPairs: scan.totalPairs,
    truncated: scan.truncated, maxCandidates, maxPairComparisons,
    rejected: { belowThreshold, siblingNoise, archivedSkills: archivedCount },
  }
}
