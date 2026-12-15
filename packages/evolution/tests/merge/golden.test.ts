import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { evaluateMergeGolden, MERGE_GOLDEN_THRESHOLDS, predictionsOf, runMergeGolden } from '../../src/domain/merge/golden.ts'
import { ORACLE, ORACLE_HASHES, loadOracleCorpus } from './fixture.ts'

test('oracle copy is frozen: golden 19 skills / 171 pairs / 9 P / 162 N / 9 hard-N, hashes and thresholds match expected/merge.json', () => {
  const corpus = loadOracleCorpus()
  assert.equal(corpus.skills.length, 19)
  assert.equal(corpus.golden.skillCount, 19)
  assert.equal(corpus.golden.pairCount, 171)
  assert.equal(corpus.golden.positive.length, 9)
  assert.equal(corpus.golden.negative.length, 162)
  assert.equal(Object.keys(corpus.golden.hardNegativeRationale ?? {}).length, 9)
  assert.equal(9 + 162, 171)
  // Frozen oracle hashes (test-only copy; see tests/merge/fixtures/README.md).
  const goldenRaw = readFileSync(join(ORACLE, 'fixtures', 'merge', 'golden.json'), 'utf8')
  const expectedRaw = readFileSync(join(ORACLE, 'expected', 'merge.json'), 'utf8')
  assert.equal(sha256Hex(goldenRaw), ORACLE_HASHES.golden, 'golden.json must stay byte-identical to the frozen oracle')
  assert.equal(sha256Hex(expectedRaw), ORACLE_HASHES.expected, 'expected/merge.json must stay byte-identical to the frozen oracle')
  // Thresholds: default gate == expected/merge.json candidate-golden thresholds.
  const thresholds = corpus.expected.cases['candidate-golden'].target.thresholds
  assert.equal(thresholds.candidateRecall.min, MERGE_GOLDEN_THRESHOLDS.recallMin)
  assert.equal(thresholds.candidatePrecision.min, MERGE_GOLDEN_THRESHOLDS.precisionMin)
  assert.equal(thresholds.hardNegativeFalsePositives.max, MERGE_GOLDEN_THRESHOLDS.hardFpMax)
  assert.equal(thresholds.candidateCount.max, MERGE_GOLDEN_THRESHOLDS.candidateCountMax)
  // Gold labels: positives / negatives / hard negatives are pairwise consistent.
  const positives = new Set(corpus.golden.positive.map((pair) => pair.pairKey))
  assert.equal(positives.size, 9)
  for (const pair of corpus.golden.positive) {
    assert.equal(pair.pairKey, [pair.a, pair.b].sort().join('\u0000'))
  }
  const negatives = new Set(corpus.golden.negative.map((pair) => pair.pairKey))
  assert.equal(negatives.size, 162)
  for (const key of Object.keys(corpus.golden.hardNegativeRationale ?? {})) assert.equal(negatives.has(key), true)
  assert.equal([...positives].some((key) => negatives.has(key)), false)
})

test('deterministic prescreen passes the golden gate: recall 1.0 (9/9), precision >= 0.85, hardFP <= 2, candidates <= 20, 4 must-hit', () => {
  const corpus = loadOracleCorpus()
  const run = runMergeGolden(corpus.skills, corpus.golden)
  assert.equal(run.ok, true, `gate failed: ${JSON.stringify(run.checks.filter((check) => !check.ok))}`)
  assert.equal(run.evaluatedPairs, 171, 'all unordered pairs evaluated')
  assert.equal(run.candidates.length, 9, 'exactly the 9 positives are candidates (no noise)')
  assert.equal(run.metrics.tp, 9)
  assert.equal(run.metrics.fn, 0)
  assert.equal(run.metrics.fp, 0)
  assert.equal(run.metrics.hardFp, 0)
  assert.equal(run.metrics.recall, 1)
  assert.equal(run.metrics.precision, 1)
  assert.equal(run.metrics.f1, 1)
  assert.equal(run.metrics.candidateCount, 9)
  assert.ok(run.metrics.candidateCount <= MERGE_GOLDEN_THRESHOLDS.candidateCountMax)
  assert.equal(run.checks.every((check) => check.ok), true)
  // 4 must-hit pairs (17 §3.4.1 table).
  const mustHit = [
    ['pdf-export', 'pdf-export-tool'],
    ['release-notes', 'changelog-writer'],
    ['deploy-service', 'deploy-alpha'],
    ['deploy-service', 'deploy-beta'],
  ] as const
  const keys = new Set(run.candidates.map((candidate) => candidate.pairKey))
  for (const [a, b] of mustHit) assert.equal(keys.has([a, b].sort().join('\u0000')), true, `must-hit ${a} + ${b}`)
  // Hard negatives are never predicted.
  for (const key of Object.keys(corpus.golden.hardNegativeRationale ?? {})) assert.equal(keys.has(key), false, `hard negative ${key.replace('\u0000', ' + ')}`)
  // Candidate predictions map 1:1 to the evaluator input shape.
  const predictions = predictionsOf(run.candidates)
  assert.equal(predictions.length, 9)
  const recheck = evaluateMergeGolden(corpus.golden, predictions.map(([a, b]) => ({ a, b })))
  assert.equal(recheck.ok, true)
  assert.deepEqual(recheck.metrics, run.metrics)
})

test('candidates are explainable and ranked deterministically: rule+features+score, stable under input order', () => {
  const corpus = loadOracleCorpus()
  const first = runMergeGolden(corpus.skills, corpus.golden)
  const reversed = runMergeGolden([...corpus.skills].reverse(), corpus.golden)
  assert.deepEqual(predictionsOf(reversed.candidates), predictionsOf(first.candidates), 'input order must not change candidates/ranking')
  assert.deepEqual(reversed.metrics, first.metrics)
  const allowedReasons = new Set(['duplicate', 'explicit-mention+content', 'shared-ref+content', 'shared-name-token+content', 'high-content-overlap'])
  for (const candidate of first.candidates) {
    assert.ok(candidate.a < candidate.b, 'canonical a < b')
    assert.equal(candidate.pairKey, `${candidate.a}\u0000${candidate.b}`)
    assert.match(candidate.rowId, /^mr_[0-9a-z]{7}$/)
    assert.equal(candidate.source, 'prescreen')
    assert.equal(candidate.reasons.length, 1)
    assert.equal(allowedReasons.has(candidate.reasons[0] as string), true, `explainable reason: ${candidate.reasons.join(',')}`)
    assert.ok(candidate.score > 0)
    assert.equal(typeof candidate.features.descCosine, 'number')
    assert.equal(typeof candidate.features.bodyCosine, 'number')
    assert.ok(Array.isArray(candidate.features.sharedRefs))
    assert.ok(Array.isArray(candidate.features.nameOverlap))
    assert.ok(['none', 'ab', 'ba', 'both'].includes(candidate.features.mentions))
  }
  // Ranked: score desc, then usage desc, then pairKey asc.
  for (let i = 1; i < first.candidates.length; i += 1) {
    const prev = first.candidates[i - 1]!
    const next = first.candidates[i]!
    const ordered = prev.score > next.score
      || (prev.score === next.score && prev.features.usage.a + prev.features.usage.b >= next.features.usage.a + next.features.usage.b)
    assert.equal(ordered, true, `rank order at ${i}: ${prev.a}+${prev.b} before ${next.a}+${next.b}`)
  }
  // The duplicate/rename pairs explain themselves as duplicates; the umbrella children via the mention rule.
  const byPair = new Map(first.candidates.map((candidate) => [candidate.pairKey, candidate]))
  assert.deepEqual(byPair.get('pdf-export\u0000pdf-export-tool')?.reasons, ['duplicate'])
  assert.deepEqual(byPair.get('changelog-writer\u0000release-notes')?.reasons, ['duplicate'])
  assert.deepEqual(byPair.get('deploy-alpha\u0000deploy-service')?.reasons, ['explicit-mention+content'])
  assert.deepEqual(byPair.get('deploy-beta\u0000deploy-service')?.reasons, ['explicit-mention+content'])
  // Umbrella children share the umbrella mention; their sibling pair is suppressed, not a candidate.
  assert.equal(byPair.has('deploy-alpha\u0000deploy-beta'), false)
})

test('golden gate rejects a noisy pool: old 0.69.1-like 12-pair pool (3 FP, 2 hard FP) fails precision at 0.75', () => {
  const corpus = loadOracleCorpus()
  const positives = corpus.golden.positive.map((pair) => ({ a: pair.a, b: pair.b }))
  const hard = Object.keys(corpus.golden.hardNegativeRationale ?? {}).map((key) => {
    const [a, b] = key.split('\u0000')
    return { a: a as string, b: b as string }
  })
  const noisy = [...positives, ...hard.slice(0, 2), { a: 'memory-curation', b: 'release-notes' }]
  const gate = evaluateMergeGolden(corpus.golden, noisy)
  assert.equal(gate.ok, false)
  assert.equal(gate.metrics.tp, 9)
  assert.equal(gate.metrics.fp, 3)
  assert.equal(gate.metrics.hardFp, 2)
  assert.equal(gate.metrics.precision, 0.75)
  assert.equal(gate.metrics.recall, 1)
  const failed = gate.checks.filter((check) => !check.ok).map((check) => check.name)
  assert.deepEqual(failed, ['precision'])
  // Missing a must-hit pair is caught even when aggregate recall would still be high for larger sets.
  const missingOne = positives.filter((pair) => !(pair.a === 'deploy-service' && pair.b === 'deploy-alpha'))
  const missed = evaluateMergeGolden(corpus.golden, missingOne)
  assert.equal(missed.ok, false)
  assert.equal(missed.metrics.recall, 0.8889)
  assert.equal(missed.checks.filter((check) => !check.ok).some((check) => check.name.startsWith('must-hit:')), true)
  assert.equal(missed.missed.includes('deploy-alpha + deploy-service'), true)
})

test('candidate cap: never more than 20 candidates; 0/negative caps are clamped, not errors', () => {
  const corpus = loadOracleCorpus()
  const capped = runMergeGolden(corpus.skills, corpus.golden, { ...MERGE_GOLDEN_THRESHOLDS, candidateCountMax: 5 }, { maxCandidates: 5 })
  assert.equal(capped.candidates.length, 5)
  assert.equal(capped.evaluatedPairs, 171)
  assert.equal(capped.metrics.candidateCount, 5)
  assert.equal(capped.ok, false, '5 candidates cannot hit recall 1.0 or all must-hit')
  const none = runMergeGolden(corpus.skills, corpus.golden, MERGE_GOLDEN_THRESHOLDS, { maxCandidates: 0 })
  assert.equal(none.candidates.length, 0)
  const clamped = runMergeGolden(corpus.skills, corpus.golden, MERGE_GOLDEN_THRESHOLDS, { maxCandidates: 10_000 })
  assert.equal(clamped.candidates.length, 9, 'clamped to the 20 cap, only 9 qualify')
})
