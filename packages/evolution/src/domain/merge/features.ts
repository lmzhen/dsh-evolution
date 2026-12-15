/**
 * Explainable deterministic features for merge candidate discovery (10 §6.5 / 17 §3.4.1).
 *
 * Pure text + metadata analysis: name tokens, description/body term vectors (IDF-weighted
 * cosine + Jaccard), shared support references, explicit cross-mentions (umbrella relations)
 * and usage/archive/protection signals. No model, no vendor engine, no IO.
 */
import { scanSupportRefs } from '../skills/reference-index.ts'
import { readSkillDoc } from '../skills/skill-doc.ts'
import { pairKey, rowIdOf } from './identity.ts'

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
}

/** Build the corpus index (sorted by name) and document frequencies for IDF weighting. */
export function buildCorpusIndex(skills: readonly MergeSkillInput[]): CorpusIndex {
  const features = skills.map(extractSkillFeatures).sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
  const byName = new Map(features.map((f) => [f.name, f]))
  const df = new Map<string, number>()
  for (const f of features) {
    for (const token of new Set([...f.nameTokens, ...f.descTokens, ...f.bodyTokens])) df.set(token, (df.get(token) ?? 0) + 1)
  }
  return { n: features.length, skills: features, byName, df }
}

function idf(index: CorpusIndex, token: string): number {
  return Math.log(1 + index.n / (index.df.get(token) ?? 1))
}

function counts(tokens: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const token of tokens) out.set(token, (out.get(token) ?? 0) + 1)
  return out
}

/** IDF-weighted cosine similarity over term counts. */
function weightedCosine(index: CorpusIndex, aTokens: readonly string[], bTokens: readonly string[]): number {
  const a = counts(aTokens)
  const b = counts(bTokens)
  let dot = 0
  let na = 0
  let nb = 0
  for (const [token, c] of a) {
    const w = idf(index, token)
    na += (c * w) ** 2
    const other = b.get(token)
    if (other !== undefined) dot += c * other * w * w
  }
  for (const [token, c] of b) {
    const w = idf(index, token)
    nb += (c * w) ** 2
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb)
}

function jaccard(aTokens: readonly string[], bTokens: readonly string[]): number {
  const a = new Set(aTokens)
  const b = new Set(bTokens)
  if (a.size === 0 && b.size === 0) return 0
  let inter = 0
  for (const token of a) if (b.has(token)) inter += 1
  return inter / (a.size + b.size - inter)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Whether `text` mentions the skill name `name` as a whole hyphen-boundary token. */
export function mentionsName(text: string, name: string): boolean {
  const pattern = new RegExp(`(^|[^a-z0-9-])${escapeRegExp(name.toLowerCase())}($|[^a-z0-9-])`)
  return pattern.test(text.toLowerCase())
}

function searchableText(f: SkillFeatures): string {
  return `${f.body}\n${f.description}\n${f.whenToUse}`
}

function rawPair(index: CorpusIndex, a: SkillFeatures, b: SkillFeatures): Omit<PairFeatures, 'commonUmbrellas' | 'siblingUnderUmbrella'> {
  const sharedRefs = a.supportRefs.filter((ref) => b.supportRefs.includes(ref)).sort()
  const nameOverlap = uniqSorted(a.nameTokens.filter((token) => b.nameTokens.includes(token)))
  return {
    a: a.name,
    b: b.name,
    pairKey: pairKey(a.name, b.name),
    rowId: rowIdOf(pairKey(a.name, b.name)),
    sharedRefs,
    nameOverlap,
    descCosine: stableNumber(weightedCosine(index, a.descTokens, b.descTokens)),
    bodyCosine: stableNumber(weightedCosine(index, a.bodyTokens, b.bodyTokens)),
    descJaccard: stableNumber(jaccard(a.descTokens, b.descTokens)),
    bodyJaccard: stableNumber(jaccard(a.bodyTokens, b.bodyTokens)),
    mentionsAB: mentionsName(searchableText(a), b.name),
    mentionsBA: mentionsName(searchableText(b), a.name),
    usage: {
      a: a.usage.useCount + a.usage.viewCount + a.usage.patchCount,
      b: b.usage.useCount + b.usage.viewCount + b.usage.patchCount,
    },
  }
}

/**
 * Build every unordered pair's features (canonical `a < b` order). Umbrella membership is derived
 * from explicit mentions across the whole corpus: when a child names an umbrella, two children of
 * the same umbrella are siblings (a child-child merge is redundant noise, not a candidate).
 */
export function buildPairFeatures(index: CorpusIndex): PairFeatures[] {
  const skills = index.skills
  const raw: Array<Omit<PairFeatures, 'commonUmbrellas' | 'siblingUnderUmbrella'>> = []
  for (let i = 0; i < skills.length; i += 1) {
    for (let j = i + 1; j < skills.length; j += 1) raw.push(rawPair(index, skills[i]!, skills[j]!))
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
  return raw.map((f) => {
    const ua = umbrellas.get(f.a) ?? new Set<string>()
    const ub = umbrellas.get(f.b) ?? new Set<string>()
    const common = [...ua].filter((name) => ub.has(name) && name !== f.a && name !== f.b).sort()
    return {
      ...f,
      commonUmbrellas: common,
      siblingUnderUmbrella: common.length > 0 && !f.mentionsAB && !f.mentionsBA,
    }
  })
}
