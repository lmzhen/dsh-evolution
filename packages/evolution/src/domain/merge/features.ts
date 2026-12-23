/**
 * Explainable deterministic features for merge candidate discovery (10 §6.5 / 17 §3.4.1).
 *
 * Pure text + metadata analysis: name tokens, description/body term vectors (IDF-weighted
 * cosine + Jaccard), shared support references, explicit cross-mentions (umbrella relations)
 * and usage/archive/protection signals. No model, no vendor engine, no IO.
 */
import { scanSupportRefs } from '../../diagnosis/reference-citations.ts'
import { readSkillDoc } from '../skills/skill-doc.ts'
import { pairKey, rowIdOf } from '../../diagnosis/merge-scan.ts'
import { mentionsName as e2MentionsName, tokenize as e2Tokenize } from '../../diagnosis/merge-scan.ts'

/** Unordered pairs the deterministic merge prescreen may evaluate by default (same bound as health dedup). */
export const DEFAULT_MERGE_MAX_PAIR_COMPARISONS = 250_000

export interface MergeSkillUsage {
  useCount?: number
  viewCount?: number
  patchCount?: number
}

/** Metadata signals that travel with a skill; absent values default to "managed, unprotected, live". */
export interface MergeSkillSignals {
  managed?: boolean
  protectedBy?: 'bundled' | 'hub-installed' | 'pinned' | null
  protectionUnknown?: boolean
  archived?: boolean
  usage?: MergeSkillUsage
}

export interface MergeSkillInput {
  name: string
  /** Full SKILL.md text. */
  content: string
  /** Skill-relative support file paths (sorted; file-only listing). */
  supportFiles?: readonly string[]
  signals?: MergeSkillSignals
}

export interface SkillFeatures {
  name: string
  description: string
  whenToUse: string
  body: string
  content: string
  supportFiles: string[]
  nameTokens: string[]
  descTokens: string[]
  bodyTokens: string[]
  supportRefs: string[]
  archived: boolean
  managed: boolean
  protectedBy: 'bundled' | 'hub-installed' | 'pinned' | null
  protectionUnknown: boolean
  usage: { useCount: number; viewCount: number; patchCount: number }
}

export interface PairFeatures {
  a: string
  b: string
  pairKey: string
  rowId: string
  sharedRefs: string[]
  nameOverlap: string[]
  descCosine: number
  bodyCosine: number
  descJaccard: number
  bodyJaccard: number
  mentionsAB: boolean
  mentionsBA: boolean
  commonUmbrellas: string[]
  siblingUnderUmbrella: boolean
  usage: { a: number; b: number }
}

/** Result of the budgeted pair sweep; `truncated` means unevaluated pairs remain. */
export interface PairScan {
  readonly pairs: PairFeatures[]
  readonly evaluatedPairs: number
  readonly totalPairs: number
  readonly truncated: boolean
}

interface WeightedToken {
  readonly token: string
  readonly count: number
  readonly weight: number
}

/** Per-skill pair inputs that depend only on that skill (counts, norms, sets, lowercased text, regex). */
interface PreparedSkill {
  readonly descCounts: Map<string, number>
  readonly bodyCounts: Map<string, number>
  readonly descVector: WeightedToken[]
  readonly bodyVector: WeightedToken[]
  readonly descNorm: number
  readonly bodyNorm: number
  readonly descSet: Set<string>
  readonly bodySet: Set<string>
  readonly nameSet: Set<string>
  readonly refSet: Set<string>
  readonly searchLower: string
  /** Corpus skill names this skill's searchable text mentions as whole hyphen-boundary tokens. */
  readonly mentionedNames: Set<string>
}

/** Generic word tokens (Unicode letters/digits; hyphen/slash split names and paths). */
export function tokenize(text: string): string[] {
  return e2Tokenize(text)
}

function uniqSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort()
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function stableNumber(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0
}

/** Extract the explainable feature record for one skill from its SKILL.md bytes + metadata. */
export function extractSkillFeatures(input: MergeSkillInput): SkillFeatures {
  const doc = readSkillDoc(input.content)
  const body = doc?.body ?? input.content
  const description = str(doc?.frontmatter.description)
  const whenToUse = str(doc?.frontmatter.whenToUse)
  const supportFiles = uniqSorted(input.supportFiles ?? [])
  const supportRefs = uniqSorted([...scanSupportRefs(input.content), ...supportFiles])
  const signals = input.signals ?? {}
  return {
    name: input.name,
    description,
    whenToUse,
    body,
    content: input.content,
    supportFiles,
    nameTokens: tokenize(input.name.replace(/-/g, ' ')),
    descTokens: tokenize(`${description} ${whenToUse}`),
    bodyTokens: tokenize(body),
    supportRefs,
    archived: signals.archived === true,
    managed: signals.managed !== false,
    protectedBy: signals.protectedBy ?? null,
    protectionUnknown: signals.protectionUnknown === true,
    usage: {
      useCount: num(signals.usage?.useCount),
      viewCount: num(signals.usage?.viewCount),
      patchCount: num(signals.usage?.patchCount),
    },
  }
}

export interface CorpusIndex {
  n: number
  skills: SkillFeatures[]
  byName: Map<string, SkillFeatures>
  df: Map<string, number>
  /** Pair inputs precomputed once per skill (aligned with `skills`). */
  prepared: PreparedSkill[]
}

function idf(index: CorpusIndex, token: string): number {
  return Math.log(1 + index.n / (index.df.get(token) ?? 1))
}

function counts(tokens: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const token of tokens) out.set(token, (out.get(token) ?? 0) + 1)
  return out
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function mentionPatternOf(name: string): RegExp {
  return new RegExp(`(^|[^a-z0-9-])${escapeRegExp(name.toLowerCase())}($|[^a-z0-9-])`)
}

function prepareSkill(index: CorpusIndex, f: SkillFeatures): PreparedSkill {
  const descCounts = counts(f.descTokens)
  const bodyCounts = counts(f.bodyTokens)
  const vectorOf = (map: Map<string, number>): { vector: WeightedToken[]; norm: number } => {
    const vector: WeightedToken[] = []
    let norm = 0
    for (const [token, count] of map) {
      const weight = idf(index, token)
      vector.push({ token, count, weight })
      norm += (count * weight) ** 2
    }
    return { vector, norm }
  }
  const desc = vectorOf(descCounts)
  const body = vectorOf(bodyCounts)
  return {
    descCounts,
    bodyCounts,
    descVector: desc.vector,
    bodyVector: body.vector,
    descNorm: desc.norm,
    bodyNorm: body.norm,
    descSet: new Set(f.descTokens),
    bodySet: new Set(f.bodyTokens),
    nameSet: new Set(f.nameTokens),
    refSet: new Set(f.supportRefs),
    searchLower: `${f.body}\n${f.description}\n${f.whenToUse}`.toLowerCase(),
    mentionedNames: new Set<string>(),
  }
}

/** Resolve whole-token name mentions once per skill (same boundary rule as `mentionsName`). */
function fillMentionedNames(index: CorpusIndex): void {
  const simple = new Map<string, string[]>()
  const patterns: Array<{ name: string; pattern: RegExp }> = []
  for (const f of index.skills) {
    const lower = f.name.toLowerCase()
    if (/^[a-z0-9-]+$/.test(lower)) {
      const names = simple.get(lower) ?? []
      names.push(f.name)
      simple.set(lower, names)
    } else {
      patterns.push({ name: f.name, pattern: mentionPatternOf(f.name) })
    }
  }
  for (const prepared of index.prepared) {
    for (const token of prepared.searchLower.split(/[^a-z0-9-]+/)) {
      const names = simple.get(token)
      if (names !== undefined) for (const name of names) prepared.mentionedNames.add(name)
    }
    for (const { name, pattern } of patterns) if (pattern.test(prepared.searchLower)) prepared.mentionedNames.add(name)
  }
}

/** Build the corpus index (sorted by name), document frequencies for IDF, and prepared pair inputs. */
export function buildCorpusIndex(skills: readonly MergeSkillInput[]): CorpusIndex {
  const features = skills.map(extractSkillFeatures).sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
  const byName = new Map(features.map((f) => [f.name, f]))
  const df = new Map<string, number>()
  for (const f of features) {
    for (const token of new Set([...f.nameTokens, ...f.descTokens, ...f.bodyTokens])) df.set(token, (df.get(token) ?? 0) + 1)
  }
  const index: CorpusIndex = { n: features.length, skills: features, byName, df, prepared: [] }
  index.prepared = features.map((f) => prepareSkill(index, f))
  fillMentionedNames(index)
  return index
}

/** IDF-weighted cosine from precomputed counts/norms: dot accumulates in `a`'s first-occurrence order. */
function cosineOf(a: PreparedSkill, b: PreparedSkill, field: 'desc' | 'body'): number {
  const aNorm = field === 'desc' ? a.descNorm : a.bodyNorm
  const bNorm = field === 'desc' ? b.descNorm : b.bodyNorm
  if (aNorm === 0 || bNorm === 0) return 0
  const aVector = field === 'desc' ? a.descVector : a.bodyVector
  const bCounts = field === 'desc' ? b.descCounts : b.bodyCounts
  let dot = 0
  for (const { token, count, weight } of aVector) {
    const other = bCounts.get(token)
    if (other !== undefined) dot += count * other * weight * weight
  }
  return dot / Math.sqrt(aNorm * bNorm)
}

function jaccardSets(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0
  let inter = 0
  for (const token of a) if (b.has(token)) inter += 1
  return inter / (a.size + b.size - inter)
}

/** Whether `text` mentions the skill name `name` as a whole hyphen-boundary token. */
export function mentionsName(text: string, name: string): boolean {
  return e2MentionsName(text, name)
}

type RawPair = Omit<PairFeatures, 'commonUmbrellas' | 'siblingUnderUmbrella'>

function rawPair(index: CorpusIndex, ai: number, bi: number): RawPair {
  const a = index.skills[ai] as SkillFeatures
  const b = index.skills[bi] as SkillFeatures
  const pa = index.prepared[ai] as PreparedSkill
  const pb = index.prepared[bi] as PreparedSkill
  const key = pairKey(a.name, b.name)
  return {
    a: a.name,
    b: b.name,
    pairKey: key,
    rowId: rowIdOf(key),
    sharedRefs: a.supportRefs.filter((ref) => pb.refSet.has(ref)).sort(),
    nameOverlap: uniqSorted(a.nameTokens.filter((token) => pb.nameSet.has(token))),
    descCosine: stableNumber(cosineOf(pa, pb, 'desc')),
    bodyCosine: stableNumber(cosineOf(pa, pb, 'body')),
    descJaccard: stableNumber(jaccardSets(pa.descSet, pb.descSet)),
    bodyJaccard: stableNumber(jaccardSets(pa.bodySet, pb.bodySet)),
    mentionsAB: pa.mentionedNames.has(b.name),
    mentionsBA: pb.mentionedNames.has(a.name),
    usage: {
      a: a.usage.useCount + a.usage.viewCount + a.usage.patchCount,
      b: b.usage.useCount + b.usage.viewCount + b.usage.patchCount,
    },
  }
}

/**
 * Build features for unordered pairs in canonical `a < b` (sorted-name) order, evaluating at
 * most `maxPairs` pairs (default: all). Umbrella membership is derived from explicit mentions
 * in the evaluated pairs: when a child names an umbrella, two children of the same umbrella
 * are siblings (a child-child merge is redundant noise, not a candidate).
 */
export function buildPairFeatures(index: CorpusIndex, maxPairs: number = Number.POSITIVE_INFINITY): PairScan {
  const skills = index.skills
  const totalPairs = skills.length < 2 ? 0 : (skills.length * (skills.length - 1)) / 2
  const limit = Number.isFinite(maxPairs) ? Math.max(0, Math.floor(maxPairs)) : totalPairs
  const raw: RawPair[] = []
  for (let i = 0; i < skills.length && raw.length < limit; i += 1) {
    for (let j = i + 1; j < skills.length && raw.length < limit; j += 1) raw.push(rawPair(index, i, j))
  }
  const umbrellas = new Map<string, Set<string>>()
  const add = (child: string, umbrella: string): void => {
    const set = umbrellas.get(child) ?? new Set<string>()
    set.add(umbrella)
    umbrellas.set(child, set)
  }
  for (const f of raw) {
    if (f.mentionsAB) add(f.a, f.b)
    if (f.mentionsBA) add(f.b, f.a)
  }
  const pairs = raw.map((f): PairFeatures => {
    const ua = umbrellas.get(f.a) ?? new Set<string>()
    const ub = umbrellas.get(f.b) ?? new Set<string>()
    const common = [...ua].filter((name) => ub.has(name) && name !== f.a && name !== f.b).sort()
    return {
      ...f,
      commonUmbrellas: common,
      siblingUnderUmbrella: common.length > 0 && !f.mentionsAB && !f.mentionsBA,
    }
  })
  return { pairs, evaluatedPairs: raw.length, totalPairs, truncated: raw.length < totalPairs }
}
