// @tier fast
/**
 * SYS-G8-ENGINE (P1-13): both screen paths return ONE report envelope, and the
 * cross-package pair identity stays the join key.
 *
 * The persisted per-domain ids (merge `rowIdOf` FNV, engine pair id,
 * `stageKeyOf`, target-claim content hash) are deliberately NOT unified: each is
 * a durable key with existing on-disk data and collapsing them would invalidate
 * stored rows/reports/stages. The decision is pinned here as stable goldens, so
 * an accidental unification is visible.
 */
import { expect, it } from 'vitest'
import { pairKeyOf, reportEnvelope, toReportPair } from '@deepseek-ai/dsh-evolution-merge-engine'
import { pairKey } from '../src/contracts.ts'

it('SYS-G8-ENGINE: both screen paths build one report envelope and never leak the internal ok flag', () => {
  const scan = { ok: true, reportDoc: { stage: 'prefilter' }, sections: { one: true }, degradation: { degraded: false }, strictFail: false }
  const report = reportEnvelope(scan, '/corpus', '/out')
  // The published field set is exactly EngineReport. The deepseek path used to
  // spread the pipeline result, which published `ok: true` and gave the two
  // paths different key sets.
  expect(Object.keys(report).sort()).toEqual(['degradation', 'envelope', 'reportDoc', 'sections', 'strictFail'])
  expect(report.reportDoc).toEqual({ stage: 'prefilter' })
  expect(report.sections).toEqual({ one: true })
  expect(report.degradation).toEqual({ degraded: false })
  expect(report.strictFail).toBe(false)
  expect(report.envelope).toMatchObject({ corpusDir: '/corpus', outDir: '/out' })
  expect(report.envelope.engineVersion).toBe('0.29.0')
  expect('ok' in report).toBe(false)
})

it('SYS-G8-ENGINE: pairKeyOf is the cross-package join key; the durable per-domain ids stay stable', () => {
  // The merge side and the engine side compute the SAME pair key (sorted names
  // joined by NUL) — this is what run reports join against ledger rows on.
  for (const [a, b] of [['alpha', 'beta'], ['beta', 'alpha'], ['a-b', 'a_b'], ['x', 'x']] as ReadonlyArray<readonly [string, string]>) {
    expect(pairKeyOf(a, b)).toBe(pairKey(a, b))
  }
  // Engine pair id pinned: runId + first 16 hex of sha256(pairKey). Kept (not
  // unified with rowIdOf/stageKeyOf) because it is embedded in stored reports.
  expect(toReportPair({ a: 'alpha', b: 'beta', verdict_id: 1, reason: 'r' }, 'run-1')).toMatchObject({
    pairKey: 'alpha\u0000beta',
    id: 'run-1:4163834372780d81',
  })
})
