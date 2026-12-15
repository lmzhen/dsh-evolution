import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMergeDecision } from '../../src/domain/merge/decision.ts'
import {
  MERGE_PAIR_STATES,
  canonicalPair,
  pairKey,
  pairNames,
  queueOf,
  reportPairId,
  rowIdForPair,
  rowIdOf,
  stageOf,
} from '../../src/domain/merge/identity.ts'
import { loadOracleCorpus } from './fixture.ts'

const PAIR = { a: 'deploy-alpha', b: 'deploy-beta' }

test('pair identity golden (17 §3.4.2): pairKey/rowId/reportPairId/4-queue+stage mapping match expected/merge.json', () => {
  const corpus = loadOracleCorpus()
  const old = corpus.expected.cases['pair-identity'].old
  for (const positive of old.positives) {
    const key = pairKey(positive.a, positive.b)
    assert.equal(key, positive.pairKey, `pairKey ${positive.a} + ${positive.b}`)
    assert.equal(pairKey(positive.b, positive.a), positive.pairKey, 'pairKey is order-independent')
    assert.equal(rowIdOf(key), positive.rowId, `rowId ${positive.a} + ${positive.b}`)
    assert.equal(rowIdForPair(positive.a, positive.b), positive.rowId)
    assert.equal(rowIdForPair(positive.b, positive.a), positive.rowId)
    assert.equal(reportPairId('run-golden', key), positive.reportPairId)
    assert.deepEqual(pairNames(key), canonicalPair(positive.a, positive.b))
    assert.equal(positive.pairKeyReversedEqual, true)
    assert.match(positive.rowId, new RegExp(`^${old.rowIdPrefix}[0-9a-z]{7}$`))
    assert.equal(positive.rowId.length, old.rowIdLength)
  }
  assert.equal(rowIdOf(pairKey(old.extraPair.a, old.extraPair.b)), old.extraPair.rowId)
  assert.equal(pairKey('deploy-alpha', 'deploy-beta'), old.extraPair.pairKey)
  // State -> queue/stage mapping is preserved for every data state.
  for (const [state, mapped] of Object.entries(old.stateMap) as Array<[string, { queue: string; stage: string | null }]>) {
    assert.equal(queueOf(state as 'verify' | 'pending' | 'approved' | 'fuse' | 'skipped'), mapped.queue, `queue of ${state}`)
    assert.equal(stageOf(state as 'verify' | 'pending' | 'approved' | 'fuse' | 'skipped'), mapped.stage, `stage of ${state}`)
  }
  assert.deepEqual([...MERGE_PAIR_STATES], ['verify', 'pending', 'approved', 'fuse', 'skipped'])
  // Identity helpers reject malformed keys instead of guessing.
  assert.equal(pairNames(''), null)
  assert.equal(pairNames('a'), null)
  assert.equal(pairNames('a\u0000a'), null)
  assert.equal(pairNames('b\u0000a'), null)
  assert.equal(pairNames('a\u0000b\u0000c'), null)
  assert.equal(pairNames('a\u0000b')?.a, 'a')
})

test('decision parse keeps old semantics: plain/fenced JSON, keep normalization, invalid shapes and messages', () => {
  const corpus = loadOracleCorpus()
  const old = corpus.expected.cases['decision-parse'].old
  const fixed = new Set(Object.keys(corpus.expected.cases['decision-parse'].target.expected))
  for (const [name, entry] of Object.entries(old) as Array<[string, { text: string; old: { ok: boolean; decision?: unknown; code?: string; message?: string } }]>) {
    if (fixed.has(name)) continue // MG-08 old failures; the fixed expectations are asserted below
    const parsed = parseMergeDecision(entry.text, PAIR)
    assert.equal(parsed.ok, entry.old.ok, `${name}: ok (target keeps old semantics)`)
    if (entry.old.ok) {
      assert.deepEqual(parsed.ok ? parsed.decision : null, entry.old.decision, `${name}: normalized decision`)
    } else {
      assert.equal(parsed.ok ? null : parsed.code, entry.old.code, `${name}: code`)
      assert.equal(parsed.ok ? null : parsed.message, entry.old.message, `${name}: message`)
    }
  }
  assert.equal(old['mg08-brace-in-string'].old.ok, false, 'old behavior recorded as failure (MG-08)')
})

test('MG-08 fixed: valid JSON with unbalanced braces inside strings parses (no brace counting, no regex extraction)', () => {
  const corpus = loadOracleCorpus()
  const old = corpus.expected.cases['decision-parse'].old
  const expected = corpus.expected.cases['decision-parse'].target.expected
  for (const name of ['mg08-brace-in-string', 'mg08-close-brace-in-string', 'json-with-unescaped-braces-in-summary'] as const) {
    const parsed = parseMergeDecision(old[name].text, PAIR)
    assert.equal(parsed.ok, true, `${name}: must parse`)
    const want = expected[name].decision
    if (want !== undefined) assert.deepEqual(parsed.ok ? parsed.decision : null, want, `${name}: normalized decision`)
    if (name === 'json-with-unescaped-braces-in-summary') {
      assert.equal(parsed.ok ? parsed.decision.aSummary : null, 'alpha {deploy}')
      assert.equal(parsed.ok ? parsed.decision.bSummary : null, 'beta }deploy{')
      assert.equal(parsed.ok ? parsed.decision.rationale : null, 'ok')
    }
  }
  // Extra MG-08 shapes: escaped quotes around braces, nested objects inside strings, fenced block with prose.
  const escaped = JSON.stringify({ should_merge: true, mode: 'create-umbrella', target: 'fam', sources: ['deploy-alpha', 'deploy-beta'], rationale: 'keep "{" and "}" pairs and {{x}}' })
  const parsedEscaped = parseMergeDecision(escaped, PAIR)
  assert.equal(parsedEscaped.ok, true)
  assert.equal(parsedEscaped.ok ? parsedEscaped.decision.rationale : null, 'keep "{" and "}" pairs and {{x}}')
  const fenced = `analysis with {noise} before\n\n\`\`\`json\n${old['mg08-brace-in-string'].text}\n\`\`\`\n\ntrailing {noise}`
  const parsedFenced = parseMergeDecision(fenced, PAIR)
  assert.equal(parsedFenced.ok, true)
  assert.equal(parsedFenced.ok ? parsedFenced.decision.rationale : null, 'combine the {alpha and beta deploy steps')
  const prose = `Here: {"shouldMerge":true,"mode":"merge-into-existing","target":"deploy-service","sources":["deploy-alpha","deploy-beta"],"rationale":"a } b"} done.`
  const parsedProse = parseMergeDecision(prose, PAIR)
  assert.equal(parsedProse.ok, true)
  assert.equal(parsedProse.ok ? parsedProse.decision.target : null, 'deploy-service')
})

test('decision parse normalization details: trimming, snake/camel summaries, confidence, keep, invalid tails', () => {
  const raw = {
    should_merge: true,
    mode: 'merge-into-existing',
    target: '  deploy-service  ',
    sources: [' deploy-alpha ', 7, 'deploy-beta'],
    rationale: '  children of the umbrella  ',
    confidence: 0.8,
    a_summary: ' alpha ',
    b_summary: ' beta ',
  }
  const parsed = parseMergeDecision(JSON.stringify(raw), PAIR)
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.ok ? parsed.decision : null, {
    shouldMerge: true,
    mode: 'merge-into-existing',
    target: 'deploy-service',
    sources: ['deploy-alpha', 'deploy-beta'],
    rationale: 'children of the umbrella',
    aSummary: 'alpha',
    bSummary: 'beta',
    confidence: 0.8,
  })
  // Extra source names are allowed by the parser (the plan builder rejects non-pair sources).
  const extra = parseMergeDecision(JSON.stringify({ ...raw, sources: ['deploy-alpha', 'deploy-beta', 'deploy-service'] }), PAIR)
  assert.equal(extra.ok, true)
  assert.deepEqual(extra.ok ? extra.decision.sources : [], ['deploy-alpha', 'deploy-beta', 'deploy-service'])
  // shouldMerge missing / false both normalize to keep; mode keep always keeps.
  for (const value of [
    { mode: 'merge-into-existing', target: 't', sources: ['deploy-alpha', 'deploy-beta'] },
    { shouldMerge: false, mode: 'merge-into-existing', target: 't', sources: ['deploy-alpha', 'deploy-beta'] },
    { shouldMerge: true, mode: 'keep', target: 't', sources: ['deploy-alpha'], rationale: 'no' },
  ]) {
    const result = parseMergeDecision(JSON.stringify(value), PAIR)
    assert.equal(result.ok, true)
    assert.equal(result.ok ? result.decision.shouldMerge : null, false)
    assert.equal(result.ok ? result.decision.mode : null, 'keep')
  }
  // A bad mode is invalid even when shouldMerge is false (old order).
  const badKeep = parseMergeDecision(JSON.stringify({ shouldMerge: false, mode: 'merge', target: 't', sources: [] }), PAIR)
  assert.equal(badKeep.ok, false)
  assert.equal(badKeep.ok ? null : badKeep.message, 'mode must be merge-into-existing, create-umbrella or keep')
  // Strings that never close still fail; non-object JSON fails.
  assert.equal(parseMergeDecision('{"shouldMerge":true,"rationale":"unclosed }', PAIR).ok, false)
  assert.equal(parseMergeDecision('42', PAIR).ok, false)
  assert.equal(parseMergeDecision('no json here', PAIR).ok, false)
  assert.equal(parseMergeDecision(undefined, PAIR).ok, false)
  const missingSources = parseMergeDecision(JSON.stringify({ shouldMerge: true, mode: 'create-umbrella', target: 'x', sources: [] }), PAIR)
  assert.equal(missingSources.ok, false)
  assert.equal(missingSources.ok ? null : missingSources.message, 'merge decision needs sources')
})
