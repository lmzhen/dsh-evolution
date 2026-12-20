import assert from 'node:assert/strict'
import test from 'node:test'
import { runMergeCommand, type MergeCommandContext, type MergeCommandDiscovery } from '../../src/domain/merge/commands.ts'
import { DEFAULT_MERGE_MAX_PAIR_COMPARISONS, type MergeSkillInput } from '../../src/domain/merge/features.ts'
import {
  prescreenSkills,
} from '../../src/domain/merge/prescreen.ts'
import {
  DEFAULT_MERGE_MAX_PAIR_COMPARISONS as DIAGNOSIS_MAX_PAIR_COMPARISONS,
  scanMergeCandidates,
  type MergeScanSkill,
} from '../../src/diagnosis/merge-scan.ts'

/** All pairs are exact duplicates, so every evaluated pair becomes a candidate (capped at 20). */
function identicalSkills(count: number, archivedLast = false): MergeSkillInput[] {
  return Array.from({ length: count }, (_, i) => {
    const name = `topic-${String(i).padStart(2, '0')}`
    return {
      name,
      content: `---\nname: ${name}\ndescription: "identical capability"\n---\n\nDo the same thing.\n`,
      supportFiles: [],
      signals: archivedLast && i === count - 1 ? { archived: true } : {},
    }
  })
}

type StoryDiscovery = MergeCommandDiscovery & { maxCandidates: number; maxPairComparisons: number }

function scanStory(partial: Partial<StoryDiscovery>): StoryDiscovery {
  return {
    candidates: [], selected: [], excluded: [], skills: 0, evaluatedPairs: 28, totalPairs: 28, truncated: false,
    maxCandidates: 20, maxPairComparisons: DEFAULT_MERGE_MAX_PAIR_COMPARISONS, ...partial,
  }
}

test('prescreen: complete scan keeps evaluatedPairs=totalPairs and the default pair budget', () => {
  const full = prescreenSkills(identicalSkills(8))
  assert.equal(full.totalPairs, 28)
  assert.equal(full.evaluatedPairs, 28, 'untruncated scan evaluates every unordered pair')
  assert.equal(full.truncated, false)
  assert.equal(full.maxPairComparisons, DEFAULT_MERGE_MAX_PAIR_COMPARISONS)
  assert.equal(full.maxCandidates, 20)
  assert.equal(full.candidates.length, 20)
  assert.deepEqual(full.candidates.map((c) => c.reasons), Array.from({ length: 20 }, () => ['duplicate']))
  // An explicit budget at (or above) the total is identical to the default full scan.
  for (const budget of [28, 100, Number.POSITIVE_INFINITY]) {
    const explicit = prescreenSkills(identicalSkills(8), { maxPairComparisons: budget })
    assert.equal(explicit.totalPairs, 28)
    assert.equal(explicit.evaluatedPairs, 28)
    assert.equal(explicit.truncated, false)
    assert.deepEqual(explicit.candidates, full.candidates)
  }
})

test('prescreen: pair budget bounds evaluation, marks truncated, and is deterministic under input order', () => {
  const skills = identicalSkills(8)
  const limited = prescreenSkills(skills, { maxPairComparisons: 5 })
  assert.equal(limited.totalPairs, 28)
  assert.equal(limited.evaluatedPairs, 5)
  assert.equal(limited.truncated, true, 'partial sweep must be advertised')
  assert.equal(limited.maxPairComparisons, 5)
  assert.equal(limited.candidates.length, 5)
  assert.equal(limited.candidates.every((c) => c.a < c.b && c.reasons[0] === 'duplicate'), true)
  const reversed = prescreenSkills([...skills].reverse(), { maxPairComparisons: 5 })
  assert.deepEqual(reversed.candidates, limited.candidates, 'skills sort by name before the deterministic (i,j) sweep')
  assert.equal(reversed.evaluatedPairs, 5)
  assert.equal(reversed.truncated, true)
  const almost = prescreenSkills(skills, { maxPairComparisons: 27 })
  assert.equal(almost.evaluatedPairs, 27)
  assert.equal(almost.totalPairs, 28)
  assert.equal(almost.truncated, true)
  assert.equal(almost.candidates.length, 20, 'candidate cap still applies after the budgeted sweep')
  const exact = prescreenSkills(skills, { maxPairComparisons: 28 })
  assert.equal(exact.evaluatedPairs, 28)
  assert.equal(exact.truncated, false)
  assert.deepEqual(exact.candidates, prescreenSkills(skills).candidates)
})

test('prescreen: zero/negative/fractional budgets are clamped; non-finite budgets fall back to the default', () => {
  const skills = identicalSkills(8)
  for (const budget of [0, -4]) {
    const none = prescreenSkills(skills, { maxPairComparisons: budget })
    assert.equal(none.evaluatedPairs, 0)
    assert.equal(none.totalPairs, 28)
    assert.equal(none.truncated, true)
    assert.equal(none.candidates.length, 0)
    assert.equal(none.maxPairComparisons, 0)
  }
  const fractional = prescreenSkills(skills, { maxPairComparisons: 3.9 })
  assert.equal(fractional.evaluatedPairs, 3)
  assert.equal(fractional.maxPairComparisons, 3)
  assert.equal(fractional.truncated, true)
  for (const budget of [Number.NaN, Number.NEGATIVE_INFINITY]) {
    const fallback = prescreenSkills(skills, { maxPairComparisons: budget })
    assert.equal(fallback.maxPairComparisons, DEFAULT_MERGE_MAX_PAIR_COMPARISONS)
    assert.equal(fallback.evaluatedPairs, 28)
    assert.equal(fallback.truncated, false)
  }
  // Zero live pairs is a complete empty scan, not a truncated one.
  const empty = prescreenSkills([], { maxPairComparisons: 0 })
  assert.deepEqual([empty.evaluatedPairs, empty.totalPairs, empty.truncated, empty.candidates.length], [0, 0, false, 0])
})

test('prescreen: archived skills leave the pair universe; totalPairs counts only live skills', () => {
  const mixed = prescreenSkills(identicalSkills(4, true))
  assert.equal(mixed.totalPairs, 3, 'three live skills => C(3,2)')
  assert.equal(mixed.evaluatedPairs, 3)
  assert.equal(mixed.truncated, false)
  assert.equal(mixed.candidates.length, 3)
  const partial = prescreenSkills(identicalSkills(4, true), { maxPairComparisons: 2 })
  assert.equal(partial.totalPairs, 3)
  assert.equal(partial.evaluatedPairs, 2)
  assert.equal(partial.truncated, true)
})

test('legacy diagnosis scanMergeCandidates is bounded too and reports the same honesty fields', () => {
  const legacy: MergeScanSkill[] = identicalSkills(8).map(({ name, content, supportFiles }) => ({ name, content, ...(supportFiles === undefined ? {} : { supportFiles }) }))
  const full = scanMergeCandidates(legacy)
  assert.equal(full.totalPairs, 28)
  assert.equal(full.evaluatedPairs, 28)
  assert.equal(full.truncated, false)
  assert.equal(full.maxPairComparisons, DIAGNOSIS_MAX_PAIR_COMPARISONS)
  assert.equal(DIAGNOSIS_MAX_PAIR_COMPARISONS, DEFAULT_MERGE_MAX_PAIR_COMPARISONS)
  assert.equal(full.candidates.length, 20)
  assert.equal(full.admitted.length, 20)
  assert.deepEqual(full.rejected, { belowThreshold: 0, siblingNoise: 0, archivedSkills: 0 })
  const limited = scanMergeCandidates(legacy, { maxPairComparisons: 5 })
  assert.equal(limited.totalPairs, 28)
  assert.equal(limited.evaluatedPairs, 5)
  assert.equal(limited.truncated, true)
  assert.equal(limited.maxPairComparisons, 5)
  assert.equal(limited.candidates.length, 5)
  assert.equal(limited.admitted.length, 5)
  assert.deepEqual(limited.rejected, { belowThreshold: 0, siblingNoise: 0, archivedSkills: 0 })
  const none = scanMergeCandidates(legacy, { maxPairComparisons: 0 })
  assert.deepEqual([none.evaluatedPairs, none.totalPairs, none.truncated, none.candidates.length], [0, 28, true, 0])
})

test('merge scan command surfaces a truncated prescreen instead of presenting partial results as complete', async () => {
  const status = {
    authoring: { available: false, code: 'NEEDS_LIVE_SESSION', detail: 'no live parent' },
    screening: { auxModel: { available: false, code: 'AUX_UNAVAILABLE' } },
    config: { approval: false, skippedTtlDays: 7, runTimeoutMinutes: 10, pairTimeoutMinutes: 5 },
  }
  const context = (discovery: ReturnType<typeof scanStory>): MergeCommandContext => ({
    discovery: () => discovery,
    status: () => status,
  } as unknown as MergeCommandContext)
  const partial = scanStory({ evaluatedPairs: 5, totalPairs: 28, truncated: true })
  const text = await runMergeCommand(context(partial), 'merge scan')
  assert.match(text, /确定性预筛候选 0 对（评估 5 对 \/ 0 技能）/)
  assert.match(text, /已达评估预算（5\/28 对），候选不完整/)
  const complete = scanStory({ evaluatedPairs: 28, totalPairs: 28, truncated: false })
  const clean = await runMergeCommand(context(complete), 'merge candidates')
  assert.match(clean, /确定性预筛候选 0 对（评估 28 对 \/ 0 技能）/)
  assert.equal(clean.includes('候选不完整'), false)
  assert.equal(clean.includes('评估预算'), false)
})
