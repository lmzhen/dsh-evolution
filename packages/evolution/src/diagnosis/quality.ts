/**
 * Two independent quality metrics (SP-02). Six-factor skill quality preserves the
 * frozen 0.70.1 math: usageFrequency 0.25, stability 0.20, recency 0.20 (decay
 * 30→180), references 0.10 (in-degree/3), mutationMaturity 0.20, richness 0.05
 * (support dirs × 0.175); warn under 0.3. Feedback aggregate is pos/(pos+neg)
 * with minSamples=3, warnThreshold=0.5; neither metric calls the other.
 */
import { readSkillDoc, SKILL_NAME_RE } from '../shared/skilldoc.ts'
import type { FeedbackScore, FeedbackStatus, QualityFactors, SixFactorQuality } from './types.ts'

export const QUALITY_WEIGHTS = {
  usageFrequency: 0.25, stability: 0.20, recency: 0.20, references: 0.10, mutationMaturity: 0.20, richness: 0.05,
} as const
/** Six-factor warning threshold (kept fixed per SP-02; not a Config field). */
export const LOW_QUALITY_THRESHOLD = 0.3
/** Feedback warning defaults (Config `feedback.minSamples` / `feedback.warnThreshold`). */
export const FEEDBACK_MIN_SAMPLES = 3
export const FEEDBACK_WARN_THRESHOLD = 0.5

const DAY_MS = 86_400_000
function clamp01(value: number): number { return Math.max(0, Math.min(1, value)) }
function round6(value: number): number { return Math.round(value * 1e6) / 1e6 }
function days(from: number, now: number): number { return Math.max(0, (now - from) / DAY_MS) }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }

/**
 * Skill names referenced by `related_skills` (nested metadata.hermes.related_skills
 * or the flat frontmatter key), mirroring the frozen 0.70.1 `relatedSkillNames`.
 */
export function relatedSkillNames(content: string, exclude?: string): string[] {
  const doc = readSkillDoc(content)
  if (doc === null || doc.body.trim() === '') return []
  let raw: string | undefined = doc.frontmatter['related_skills']
  if (raw === undefined) {
    const hermes = doc.metadata?.['hermes']
    const nested = isRecord(hermes) ? hermes['related_skills'] : undefined
    if (Array.isArray(nested)) raw = `[${nested.map((item) => String(item)).join(', ')}]`
  }
  if (typeof raw !== 'string') return []
  const names = new Set<string>()
  for (const match of raw.matchAll(/(?<![A-Za-z0-9_-])[a-z0-9][a-z0-9-]*(?![A-Za-z0-9_-])/g)) {
    const target = match[0]
    if (target && SKILL_NAME_RE.test(target) && target !== exclude) names.add(target)
  }
  return [...names]
}

/** In-degree over explicit `related_skills` references (one edge per referrer/target). */
export function referenceCounts(contents: ReadonlyMap<string, string>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const [name, content] of contents) {
    for (const target of relatedSkillNames(content, name)) counts.set(target, (counts.get(target) ?? 0) + 1)
  }
  return counts
}

export interface SixFactorInput {
  readonly reads: number; readonly patches: number; readonly createdAt: number | null
  readonly lastActivityAt: number | null; readonly now: number
  readonly referenceCount?: number; readonly supportDirs?: number
}

/**
 * Compute the six-factor score for one skill (pure; same math as frozen
 * `computeQualityScores`). A missing creation time anchors at `now`.
 */
export function computeSixFactorQuality(input: SixFactorInput): SixFactorQuality {
  const createdAt = input.createdAt ?? input.now
  const ageDays = Math.max(1, days(createdAt, input.now))
  const idle = input.lastActivityAt === null ? days(createdAt, input.now) : days(input.lastActivityAt, input.now)
  const patchCount = Math.max(0, input.patches)
  const loadCount = Math.max(0, input.reads)
  const usageFrequency = clamp01(loadCount / ageDays)
  const stability = loadCount === 0 ? 1 : clamp01(1 - patchCount / loadCount)
  const recency = idle < 30 ? 1 : clamp01(1 - (idle - 30) / 150)
  const references = clamp01((input.referenceCount ?? 0) / 3)
  const mutationMaturity = patchCount === 0 ? 0.3 : patchCount === 1 ? 0.4 : clamp01((patchCount - 1) / Math.max(1, ageDays / 30))
  const richness = clamp01((input.supportDirs ?? 0) * 0.175)
  const factors: QualityFactors = { usageFrequency, stability, recency, references, mutationMaturity, richness }
  const score = usageFrequency * QUALITY_WEIGHTS.usageFrequency + stability * QUALITY_WEIGHTS.stability
    + recency * QUALITY_WEIGHTS.recency + references * QUALITY_WEIGHTS.references
    + mutationMaturity * QUALITY_WEIGHTS.mutationMaturity + richness * QUALITY_WEIGHTS.richness
  return { score: round6(score), warn: score < LOW_QUALITY_THRESHOLD, factors }
}

export interface FeedbackInput {
  readonly positive: number; readonly negative: number; readonly minSamples?: number
  readonly warnThreshold?: number; readonly lastNote?: string; readonly lastAt?: number
}

/**
 * Aggregate feedback score: `pos/(pos+neg)`, warning only when the sample count
 * reaches `minSamples` and the score is below `warnThreshold`.
 */
export function computeFeedbackScore(input: FeedbackInput): FeedbackScore {
  const positive = Math.max(0, Math.floor(input.positive))
  const negative = Math.max(0, Math.floor(input.negative))
  const total = positive + negative
  const minSamples = input.minSamples ?? FEEDBACK_MIN_SAMPLES
  const warnThreshold = input.warnThreshold ?? FEEDBACK_WARN_THRESHOLD
  const raw = total === 0 ? null : positive / total
  const sufficient = total >= minSamples && total > 0
  const warn = sufficient && raw !== null && raw < warnThreshold
  const status: FeedbackStatus = total === 0 ? 'no-samples' : !sufficient ? 'insufficient' : warn ? 'warn' : 'ok'
  return {
    positive, negative, total, score: raw === null ? null : round6(raw), sufficient, warn, status, minSamples, warnThreshold,
    ...(input.lastNote === undefined ? {} : { lastNote: input.lastNote }),
    ...(input.lastAt === undefined ? {} : { lastAt: input.lastAt }),
  }
}

/** Read-events/read-count elapsed day helper shared with facts construction. */
export function idleDaysSince(lastActivityAt: number | null, createdAt: number | null, now: number): number {
  return days(lastActivityAt ?? createdAt ?? now, now)
}
