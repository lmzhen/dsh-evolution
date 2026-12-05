// @tier pre-tag
import { expect, it } from 'vitest'
import { selectCandidates, selectWithErrors } from '@deepseek-ai/dsh-evolution-merge-engine'

it('engine selector keeps judge errors in reportOnly for every level', () => {
  const selection = selectWithErrors({ pairs_final: [
    { a: 'a', b: 'b', level: 'L0', verdict_id: -1, reason: 'judge down', error: true },
    { a: 'c', b: 'd', level: 'L2', verdict_id: -1, reason: 'judge down', error: true },
  ] })
  expect(selection.candidates).toHaveLength(0)
  expect(selection.skipped).toHaveLength(0)
  expect(selection.reportOnly).toHaveLength(2)
})

it('keeps an L1 verdict=1 MERGE as a candidate', () => {
  const selection = selectWithErrors({ pairs_final: [
    { a: 'a', b: 'b', level: 'L1', verdict_id: 1, action: 'MERGE', reason: 'same capability', gate: { level: 'L1', verdict: 1 } },
  ] })
  expect(selection.candidates).toHaveLength(1)
})

it('DCR-04: the worker filter is exactly a deterministic subset of selectCandidates', () => {
  const report = { pairs_final: [
    { a: 'a', b: 'b', level: 'L1', verdict_id: 1, action: 'MERGE', reason: 'merge', gate: { level: 'L1', verdict: 1 } },
    { a: 'c', b: 'd', level: 'L1', verdict_id: 0, action: 'KEEP', reason: 'different', gate: { level: 'L1', verdict: 0 } },
    { a: 'e', b: 'f', level: 'L2', verdict_id: 0, action: 'KEEP', reason: 'audit', gate: { level: 'L2', verdict: 0 } },
    { a: 'g', b: 'h', level: 'L1', verdict_id: 1, action: 'MERGE', reason: 'judge down', error: true, gate: { level: 'L1', verdict: 1 } },
  ] }
  const base = selectCandidates(report) as { candidates: Array<{ a: string; b: string; score?: number }> }
  const filtered = (selectWithErrors(report) as { candidates: Array<{ a: string; b: string; score?: number }> }).candidates
  const expected = base.candidates.filter(candidate => (candidate.a !== 'g' && candidate.b !== 'h')
    && (candidate.a === 'e' || candidate.a === 'a'))
  expect(filtered.map(candidate => [candidate.a, candidate.b, candidate.score])).toEqual(expected.map(candidate => [candidate.a, candidate.b, candidate.score]))
})
