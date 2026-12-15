/**
 * Six-factor skill quality scoring + its usage write-back (old `core/src/quality.ts` and
 * `curator.scoreTree`; 03 §P1-1 / 34 G2-4b).
 *
 * Weights follow the Hermes six-factor model (usageFrequency 0.25, stability 0.20, recency 0.20,
 * references 0.10, mutationMaturity 0.20, richness 0.05; `warn` below 0.30). Field ownership is
 * strict: this module writes ONLY the curator-owned `quality_score`/`quality_warn` pair into the
 * usage `meta`; the feedback-owned `feedback_score`/`feedback_warn` pair is never read or written
 * here (the lifecycle union reads both).
 *
 * The pure scorer lives in `domain/review/quality.ts` (the review analyzers read it); the write
 * path is the curator's B state tx (`kind:'curator.state'`, usage ops with CAS + bounded retry),
 * so no second store is introduced and the transaction stays atomic per batch.
 */
import { isEvolutionError } from '../../shared/errors.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { HomeKernel } from '../../kernel/home.ts'
import type { HomeReader } from '../../kernel/read.ts'
import type { UsageOp } from '../../kernel/state.ts'
import { emptyRecord, normalizeUsageRecord, type UsageMap, type UsageRecord } from '../skills/usage-model.ts'
import { relatedSkillNames } from '../skills/skill-doc-yaml.ts'

export interface QualityFactors {
  /** 0.25 — skill LOADS per day of age (view_count + use_count), capped at 1. */
  usageFrequency: number
  /** 0.20 — 1 − patch/load (zero loads = stable). */
  stability: number
  /** 0.20 — 1 under 30 idle days, linear decay to 0 at 180. */
  recency: number
  /** 0.10 — in-degree / 3 (graph references), capped at 1. */
  references: number
  /** 0.20 — patch cadence maturity (DSH approximation of the trend formula). */
  mutationMaturity: number
  /** 0.05 — non-empty support subdirectories × 0.175, capped at 1. */
  richness: number
}

export interface QualityScore {
  score: number
  factors: QualityFactors
  warn: boolean
}

export const QUALITY_WEIGHTS = {
  usageFrequency: 0.25,
  stability: 0.20,
  recency: 0.20,
  references: 0.10,
  mutationMaturity: 0.20,
  richness: 0.05,
} as const

/** Score below which a skill is flagged for review (old `LOW_QUALITY_THRESHOLD`). */
export const LOW_QUALITY_THRESHOLD = 0.3

const DAY_MS = 86_400_000

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function daysBetween(from: string, nowMs: number): number {
  const t = Date.parse(from)
  if (!Number.isFinite(t)) return 0
  return Math.max(0, (nowMs - t) / DAY_MS)
}

function latestActivityAt(record: UsageRecord): string | null {
  const values = [record.last_used_at, record.last_viewed_at, record.last_patched_at].filter(
    (value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)),
  )
  if (values.length === 0) return null
  return values.reduce((latest, value) => (Date.parse(value) > Date.parse(latest) ? value : latest))
}

/** In-degree over explicit `related_skills` frontmatter references (one edge per referrer/target). */
export function referenceCounts(contents: ReadonlyMap<string, string>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const [name, content] of contents) {
    for (const target of relatedSkillNames(content, name)) counts.set(target, (counts.get(target) ?? 0) + 1)
  }
  return counts
}

/**
 * Compute the six-factor score for every usage record (pure; old `computeQualityScores` math).
 * @param input.usage - normalized usage map (one record per skill).
 * @param input.referenceCounts - in-degree per skill (default empty).
 * @param input.supportDirs - non-empty support dir count per skill (default empty).
 * @param input.nowMs - clock for age/idle/recency.
 */
export function computeQualityScores(input: {
  usage: UsageMap
  referenceCounts?: ReadonlyMap<string, number>
  supportDirs?: ReadonlyMap<string, number>
  nowMs?: number
}): Map<string, QualityScore> {
  const nowMs = input.nowMs ?? Date.now()
  const scores = new Map<string, QualityScore>()
  for (const [name, record] of input.usage) {
    const ageDays = Math.max(1, daysBetween(record.created_at, nowMs))
    const idle = daysBetween(latestActivityAt(record) ?? record.created_at, nowMs)
    const patchCount = record.patch_count
    const loadCount = record.use_count + record.view_count
    const usageFrequency = clamp01(loadCount / ageDays)
    const stability = loadCount === 0 ? 1 : clamp01(1 - patchCount / loadCount)
    const recency = idle < 30 ? 1 : clamp01(1 - (idle - 30) / 150)
    const references = clamp01((input.referenceCounts?.get(name) ?? 0) / 3)
    const mutationMaturity = patchCount === 0 ? 0.3 : patchCount === 1 ? 0.4 : clamp01((patchCount - 1) / Math.max(1, ageDays / 30))
    const richness = clamp01((input.supportDirs?.get(name) ?? 0) * 0.175)
    const factors: QualityFactors = { usageFrequency, stability, recency, references, mutationMaturity, richness }
    const score = usageFrequency * QUALITY_WEIGHTS.usageFrequency
      + stability * QUALITY_WEIGHTS.stability
      + recency * QUALITY_WEIGHTS.recency
      + references * QUALITY_WEIGHTS.references
      + mutationMaturity * QUALITY_WEIGHTS.mutationMaturity
      + richness * QUALITY_WEIGHTS.richness
    scores.set(name, { score, factors, warn: score < LOW_QUALITY_THRESHOLD })
  }
  return scores
}

/** The `quality_score`/`quality_warn` pair written into one skill's usage meta. */
export interface QualityPair {
  quality_score: number
  quality_warn: boolean
}

export function qualityPairOf(score: QualityScore): QualityPair {
  return { quality_score: Math.round(score.score * 1e6) / 1e6, quality_warn: score.warn }
}

/** Build CAS usage ops for the curator-owned quality pair (existing meta preserved; no feedback touch). */
export function buildQualityUsageOps(
  reader: HomeReader,
  scores: ReadonlyMap<string, QualityScore>,
  nowMs: number,
): UsageOp[] {
  const rows = reader.getUsage({ prefix: 'skill:' })
  const all = new Map<string, { count: number; meta: unknown; updatedRev: number | null }>()
  for (const row of rows) {
    if (row.window !== 'all' || !row.key.startsWith('skill:')) continue
    all.set(row.key.slice('skill:'.length), { count: row.count, meta: row.meta, updatedRev: row.updatedRev })
  }
  const ops: UsageOp[] = []
  for (const [name, score] of scores) {
    const row = all.get(name)
    const record = row === undefined ? emptyRecord(nowMs) : normalizeUsageRecord(row.meta, nowMs)
    record.quality_score = Math.round(score.score * 1e6) / 1e6
    record.quality_warn = score.warn
    ops.push({
      key: `skill:${name}`,
      window: 'all',
      count: row?.count ?? 0,
      expectRev: row?.updatedRev ?? null,
      meta: record,
    })
  }
  return ops
}

/** Max usage ops per state tx (kernel `applyState` caps usage ops at 256; keep a margin). */
export const QUALITY_BATCH_SIZE = 200

export interface QualityWriteResult {
  written: number
  txIds: string[]
  retries: number
  skipped: boolean
}

/**
 * Write the six-factor quality pair for every live skill through `curator.state` B transactions.
 * Batched (≤200 usage ops per tx) with CAS rebuild + bounded retry on STALE; never writes feedback
 * fields; an empty score map is a no-op. Used by the curator run and callable standalone.
 * @param home - open kernel (state write path).
 * @param scores - scores from `computeQualityScores`.
 * @param opts.actor - actor for the B tx (default system).
 * @param opts.nowMs - clock for absent records.
 */
export async function writeQualityScores(
  home: Pick<HomeKernel, 'read' | 'state'>,
  scores: ReadonlyMap<string, QualityScore>,
  opts: { actor?: Actor; nowMs?: number } = {},
): Promise<QualityWriteResult> {
  const names = [...scores.keys()].sort()
  if (names.length === 0) return { written: 0, txIds: [], retries: 0, skipped: true }
  const actor: Actor = opts.actor ?? { type: 'system' }
  const nowMs = opts.nowMs ?? Date.now()
  const txIds: string[] = []
  let retries = 0
  for (let start = 0; start < names.length; start += QUALITY_BATCH_SIZE) {
    const chunk = names.slice(start, start + QUALITY_BATCH_SIZE)
    const chunkScores = new Map<string, QualityScore>()
    for (const name of chunk) chunkScores.set(name, scores.get(name)!)
    let done = false
    for (let attempt = 0; attempt < 3 && !done; attempt += 1) {
      const ops = home.read((reader) => buildQualityUsageOps(reader, chunkScores, nowMs))
      try {
        const receipt = await home.state({ kind: 'curator.state', actor, usage: ops })
        txIds.push(receipt.txId)
        done = true
      } catch (error) {
        if (isEvolutionError(error) && error.code === 'STALE' && attempt < 2) {
          retries += 1
          continue
        }
        throw error
      }
    }
    if (!done) throw new Error('quality write-back retry exhausted')
  }
  return { written: names.length, txIds, retries, skipped: false }
}
