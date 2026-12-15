import assert from 'node:assert/strict'
import test from 'node:test'
import {
  admissionDecision,
  admissionOfSignals,
  eligibilityOf,
  filterSelection,
  prescreenSkills,
  selectCandidates,
  type MergeAdmission,
  type SelectionInput,
} from '../../src/domain/merge/prescreen.ts'
import type { MergeSkillInput as FeatureSkillInput } from '../../src/domain/merge/features.ts'
import type { MergeCandidate as CandidateType } from '../../src/domain/merge/types.ts'

function candidate(a: string, b: string): CandidateType {
  const key = [a, b].sort().join('\u0000')
  return {
    a: a < b ? a : b,
    b: a < b ? b : a,
    pairKey: key,
    rowId: 'mr_0000000',
    score: 0.5,
    reasons: ['duplicate'],
    features: { sharedRefs: [], nameOverlap: [], descCosine: 1, bodyCosine: 1, descJaccard: 1, bodyJaccard: 1, mentions: 'none', commonUmbrellas: [], usage: { a: 0, b: 0 } },
    source: 'prescreen',
  }
}

test('admission projection (MG-23): protectionUnknown fails closed everywhere; protected / not-managed / archived are typed reasons', () => {
  const base: MergeAdmission = { managed: true, protectedBy: null, protectionUnknown: false, archived: false }
  assert.deepEqual(admissionDecision(base), { eligible: true })
  assert.deepEqual(admissionDecision(undefined), { eligible: false, reason: 'unknown-skill' })
  assert.deepEqual(admissionDecision({ ...base, protectionUnknown: true }), { eligible: false, reason: 'protection-unknown' })
  // unknown protection wins even when managed and no marker was observed
  assert.deepEqual(admissionDecision({ ...base, protectionUnknown: true, protectedBy: 'pinned' }), { eligible: false, reason: 'protection-unknown' })
  assert.deepEqual(admissionDecision({ ...base, protectedBy: 'pinned' }), { eligible: false, reason: 'protected' })
  assert.deepEqual(admissionDecision({ ...base, protectedBy: 'bundled' }), { eligible: false, reason: 'protected' })
  assert.deepEqual(admissionDecision({ ...base, managed: false }), { eligible: false, reason: 'not-managed' })
  assert.deepEqual(admissionDecision({ ...base, archived: true }), { eligible: false, reason: 'archived' })
  // signals mapping defaults: absent signals = managed/unprotected/live
  assert.deepEqual(admissionOfSignals(undefined), { managed: true, protectedBy: null, protectionUnknown: false, archived: false })
})

test('selection policy: candidates+skipped filtered by the same eligibility projection, reportOnly untouched (old filterSelection semantics + protectionUnknown fail-closed)', () => {
  const input: SelectionInput = {
    candidates: [candidate('a', 'b'), candidate('a', 'd'), candidate('a', 'f')],
    skipped: [
      { pairKey: 'a\u0000d', a: 'a', b: 'd' },
      { pairKey: 'a\u0000f', a: 'a', b: 'f' },
      { pairKey: 'a\u0000b', a: 'a', b: 'b' },
    ],
    reportOnly: [{ a: 'a', b: 'e' }],
  }
  const cards: Record<string, MergeAdmission> = {
    a: { managed: true, protectedBy: null, protectionUnknown: false },
    b: { managed: true, protectedBy: null, protectionUnknown: false },
    d: { managed: true, protectedBy: 'pinned', protectionUnknown: false },
    f: { managed: true, protectedBy: null, protectionUnknown: true },
    e: { managed: false, protectedBy: null, protectionUnknown: false },
  }
  const eligible = (name: string): boolean => admissionDecision(cards[name]).eligible
  const filtered = filterSelection(input, eligible)
  assert.deepEqual(filtered.candidates.map((item) => `${item.a}+${item.b}`), ['a+b'])
  assert.deepEqual(filtered.skipped.map((item) => `${item.a}+${item.b}`), ['a+b'])
  assert.deepEqual(filtered.reportOnly, [{ a: 'a', b: 'e' }], 'reportOnly rows are never rewritten')
  // selectCandidates attaches the typed exclusion reason, preserving candidate order.
  const selection = selectCandidates(input.candidates, (name) => admissionDecision(cards[name]))
  assert.deepEqual(selection.selected.map((item) => `${item.a}+${item.b}`), ['a+b'])
  assert.deepEqual(selection.excluded, [
    { pairKey: 'a\u0000d', a: 'a', b: 'd', reason: 'protected' },
    { pairKey: 'a\u0000f', a: 'a', b: 'f', reason: 'protection-unknown' },
  ])
  // eligibilityOf maps skill signals to the same decisions
  const skills = [
    { name: 'ok', content: '', signals: { managed: true } },
    { name: 'unknown', content: '', signals: { protectionUnknown: true } },
    { name: 'loose', content: '', signals: { managed: false } },
  ] satisfies FeatureSkillInput[]
  const map = eligibilityOf(skills)
  assert.deepEqual([map.get('ok')?.eligible, map.get('unknown')?.reason, map.get('loose')?.reason], [true, 'protection-unknown', 'not-managed'])
})

test('archived skills never enter discovery: identical archived skills produce no candidate; live duplicates do', () => {
  const make = (name: string, archived: boolean): FeatureSkillInput => ({
    name,
    content: `---\nname: ${name}\ndescription: "same"\n---\n\n# ${name}\n\n## Steps\n\nDo the same thing.\n`,
    supportFiles: [],
    signals: archived ? { archived: true } : {},
  })
  const archivedBoth = prescreenSkills([make('old-a', true), make('old-b', true)])
  assert.equal(archivedBoth.candidates.length, 0)
  assert.equal(archivedBoth.evaluatedPairs, 0, 'archived skills are filtered before pair evaluation')
  const mixed = prescreenSkills([make('old-a', true), make('fresh-b', false)])
  assert.equal(mixed.candidates.length, 0)
  assert.equal(mixed.evaluatedPairs, 0)
  const livePair = prescreenSkills([make('fresh-a', false), make('fresh-b', false)])
  assert.equal(livePair.evaluatedPairs, 1)
  assert.equal(livePair.candidates.length, 1)
  assert.deepEqual(livePair.candidates[0]?.reasons, ['duplicate'])
  // admission projection is separate: a protected live pair still appears in discovery, then selection excludes it.
  const pinned = prescreenSkills([make('fresh-a', false), make('fresh-b', false)])
  assert.equal(pinned.candidates.length, 1)
  const admission = { 'fresh-a': { managed: true, protectedBy: 'pinned' as const, protectionUnknown: false }, 'fresh-b': { managed: true, protectedBy: null, protectionUnknown: false } }
  const selection = selectCandidates(pinned.candidates, (name) => admissionDecision(admission[name as 'fresh-a' | 'fresh-b']))
  assert.equal(selection.selected.length, 0)
  assert.deepEqual(selection.excluded[0]?.reason, 'protected')
})
