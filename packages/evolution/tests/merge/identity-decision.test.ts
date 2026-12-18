import assert from 'node:assert/strict'
import test from 'node:test'
import {
  pairKey,
  pairNames,
  rowIdForPair,
  rowIdOf,
} from '../../src/diagnosis/merge-scan.ts'
import { loadOracleCorpus } from './fixture.ts'

test('pair identity golden (17 §3.4.2): pairKey/rowId match expected/merge.json', () => {
  const corpus = loadOracleCorpus()
  const old = corpus.expected.cases['pair-identity'].old
  for (const positive of old.positives) {
    const key = pairKey(positive.a, positive.b)
    assert.equal(key, positive.pairKey, `pairKey ${positive.a} + ${positive.b}`)
    assert.equal(pairKey(positive.b, positive.a), positive.pairKey, 'pairKey is order-independent')
    assert.equal(rowIdOf(key), positive.rowId, `rowId ${positive.a} + ${positive.b}`)
    assert.equal(rowIdForPair(positive.a, positive.b), positive.rowId)
    assert.equal(rowIdForPair(positive.b, positive.a), positive.rowId)
    const [first, second] = [positive.a, positive.b].sort()
    assert.deepEqual(pairNames(key), { a: first, b: second })
    assert.equal(positive.pairKeyReversedEqual, true)
    assert.match(positive.rowId, new RegExp(`^${old.rowIdPrefix}[0-9a-z]{7}$`))
    assert.equal(positive.rowId.length, old.rowIdLength)
  }
  assert.equal(rowIdOf(pairKey(old.extraPair.a, old.extraPair.b)), old.extraPair.rowId)
  assert.equal(pairKey('deploy-alpha', 'deploy-beta'), old.extraPair.pairKey)
  // Identity helpers reject malformed keys instead of guessing.
  assert.equal(pairNames(''), null)
  assert.equal(pairNames('a'), null)
  assert.equal(pairNames('a\u0000a'), null)
  assert.equal(pairNames('b\u0000a'), null)
  assert.equal(pairNames('a\u0000b\u0000c'), null)
  assert.equal(pairNames('a\u0000b')?.a, 'a')
})

