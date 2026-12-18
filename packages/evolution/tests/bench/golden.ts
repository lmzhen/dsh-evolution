/**
 * Merge candidate golden evaluator (17 §3.4.1 / DCR-OR-1).
 *
 * The gate is deterministic and label-driven: recall 1.0 (all 9 positives), precision >= 0.85,
 * hard-negative false positives <= 2, candidate count <= 20, and 4 must-hit pairs. No LLM judge,
 * no vendor engine. The golden labels are hand-assigned; the lab corpus is the oracle and tests
 * copy the small `fixtures/merge` subset (or point `EVOLUTION_ORACLE_CORPUS` at it).
 */
import type { MergeSkillInput } from '../../src/domain/merge/features.ts'
import { pairKey } from '../../src/diagnosis/merge-scan.ts'
import { prescreenSkills } from '../../src/domain/merge/prescreen.ts'
import type { MergeCandidate } from '../../src/domain/merge/types.ts'

export interface MergeGoldenPair {
  a: string
  b: string
  pairKey?: string
  rationale?: string
}

export interface MergeGolden {
  skillCount: number
  pairCount: number
  positive: MergeGoldenPair[]
  negative: MergeGoldenPair[]
  hardNegativeRationale?: Record<string, string>
}

export interface MergeGoldenThresholds {
  recallMin: number
  precisionMin: number
  hardFpMax: number
  candidateCountMax: number
  mustHit: ReadonlyArray<readonly [string, string]>
}

/** Thresholds from `expected/merge.json#/cases/candidate-golden/target/thresholds`. */
export const MERGE_GOLDEN_THRESHOLDS: MergeGoldenThresholds = {
  recallMin: 1,
  precisionMin: 0.85,
  hardFpMax: 2,
  candidateCountMax: 20,
  mustHit: [
    ['pdf-export', 'pdf-export-tool'],
    ['release-notes', 'changelog-writer'],
    ['deploy-service', 'deploy-alpha'],
    ['deploy-service', 'deploy-beta'],
  ],
}

export interface GoldenMetrics {
  predictions: number
  gold: { skills: number; pairs: number; positives: number; negatives: number; hardNegatives: number }
  tp: number
  fn: number
  fp: number
  hardFp: number
  recall: number
  precision: number
  f1: number
  candidateCount: number
}

export interface GoldenCheck {
  name: string
  ok: boolean
  got: unknown
  want: unknown
}

export interface GoldenEvaluation {
  ok: boolean
  metrics: GoldenMetrics
  checks: GoldenCheck[]
  missed: string[]
  falsePositives: string[]
  hardFalsePositives: string[]
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function labelOf(key: string): string {
  return key.split('\u0000').join(' + ')
}

/**
 * Evaluate a candidate prediction list against the golden labels and thresholds.
 * @param golden - golden label set (positive/negative/hard-negative rationale).
 * @param predictions - predicted pairs (`{a,b}` objects).
 * @param thresholds - gate thresholds (defaults: 17 §3.4.1).
 * @returns metrics, per-threshold checks and the missed/FP labels.
 */
export function evaluateMergeGolden(
  golden: MergeGolden,
  predictions: ReadonlyArray<{ a: string; b: string }>,
  thresholds: MergeGoldenThresholds = MERGE_GOLDEN_THRESHOLDS,
): GoldenEvaluation {
  const positives = new Set(golden.positive.map((pair) => pairKey(pair.a, pair.b)))
  const hard = new Set(Object.keys(golden.hardNegativeRationale ?? {}))
  const predicted = new Set(predictions.map((pair) => pairKey(pair.a, pair.b)))
  const tp = [...predicted].filter((key) => positives.has(key))
  const fp = [...predicted].filter((key) => !positives.has(key))
  const hardFp = fp.filter((key) => hard.has(key))
  const fn = [...positives].filter((key) => !predicted.has(key))
  const recall = positives.size === 0 ? 0 : tp.length / positives.size
  const precision = predicted.size === 0 ? 0 : tp.length / predicted.size
  const f1 = tp.length === 0 ? 0 : (2 * tp.length) / (2 * tp.length + fp.length + fn.length)
  const metrics: GoldenMetrics = {
    predictions: predicted.size,
    gold: {
      skills: golden.skillCount,
      pairs: golden.pairCount,
      positives: positives.size,
      negatives: golden.negative.length,
      hardNegatives: hard.size,
    },
    tp: tp.length,
    fn: fn.length,
    fp: fp.length,
    hardFp: hardFp.length,
    recall: round4(recall),
    precision: round4(precision),
    f1: round4(f1),
    candidateCount: predicted.size,
  }
  const checks: GoldenCheck[] = []
  const check = (name: string, ok: boolean, got: unknown, want: unknown): void => {
    checks.push({ name, ok, got, want })
  }
  check('recall', recall >= thresholds.recallMin, round4(recall), thresholds.recallMin)
  check('precision', precision >= thresholds.precisionMin, round4(precision), thresholds.precisionMin)
  check('hardNegativeFalsePositives', hardFp.length <= thresholds.hardFpMax, hardFp.length, thresholds.hardFpMax)
  check('candidateCount', predicted.size <= thresholds.candidateCountMax, predicted.size, thresholds.candidateCountMax)
  for (const [a, b] of thresholds.mustHit) {
    const key = pairKey(a, b)
    check(`must-hit:${labelOf(key)}`, predicted.has(key), predicted.has(key), true)
  }
  const sortedLabels = (keys: readonly string[]): string[] => keys.map(labelOf).sort()
  return {
    ok: checks.every((item) => item.ok),
    metrics,
    checks,
    missed: sortedLabels(fn),
    falsePositives: sortedLabels(fp),
    hardFalsePositives: sortedLabels(hardFp),
  }
}

export interface GoldenRun extends GoldenEvaluation {
  candidates: MergeCandidate[]
  evaluatedPairs: number
}

/**
 * Run the deterministic prescreen over a skill corpus and evaluate it against the golden set.
 * @param skills - the corpus skills (fixtures/merge/skills).
 * @param golden - the golden label set (fixtures/merge/golden.json).
 * @param thresholds - gate thresholds.
 * @param opts - candidate cap (default 20).
 */
export function runMergeGolden(
  skills: readonly MergeSkillInput[],
  golden: MergeGolden,
  thresholds: MergeGoldenThresholds = MERGE_GOLDEN_THRESHOLDS,
  opts: { maxCandidates?: number } = {},
): GoldenRun {
  const prescreen = prescreenSkills(skills, opts)
  const evaluation = evaluateMergeGolden(golden, prescreen.candidates, thresholds)
  return { ...evaluation, candidates: prescreen.candidates, evaluatedPairs: prescreen.evaluatedPairs }
}

/** Serialize predictions for the evaluator/audit shape (`{predictions:[[a,b],...]}`). */
export function predictionsOf(candidates: readonly { a: string; b: string }[]): Array<[string, string]> {
  return candidates.map((candidate) => [candidate.a, candidate.b])
}
