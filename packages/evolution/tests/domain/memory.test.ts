import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyMemoryBatch, byteGuardFor, DEFAULT_MEMORY_CHAR_LIMIT, DEFAULT_MEMORY_TOKENS, DEFAULT_USER_CHAR_LIMIT, DEFAULT_USER_TOKENS,
  ENTRY_DELIMITER, isOversized, limitFor, lockedState, memoryLogicalPath, normalizeEntries, renderEntries,
  usageOf, memoryFileFor,
} from '../../src/domain/memory/memory-model.ts'

const OPTS = { target: 'memory' as const, date: '2026-12-15' }
const LIMITS = { memoryCharLimit: 2200, userCharLimit: 1375 }

test('memory-model: entries/normalize/render/usage/limits/file names', () => {
  assert.equal(ENTRY_DELIMITER, '\n§\n')
  assert.equal(memoryFileFor('memory'), 'MEMORY.md')
  assert.equal(memoryFileFor('user'), 'USER.md')
  assert.equal(memoryLogicalPath('memory'), 'memory/MEMORY.md')
  assert.equal(memoryLogicalPath('user'), 'memory/USER.md')
  assert.deepEqual(normalizeEntries('a\n§\n b \n§\n\n§\nc'), ['a', 'b', 'c'])
  assert.equal(renderEntries(['a', 'b']), 'a\n§\nb\n')
  assert.equal(renderEntries([]), '\n')
  assert.deepEqual(usageOf(['a', 'b']), { chars: 'a\n§\nb'.length, tokens: usageOf(['a', 'b']).tokens })
  assert.equal(usageOf([]).chars, 0)
  assert.equal(usageOf([]).tokens, 0)
  assert.equal(limitFor('memory', LIMITS), DEFAULT_MEMORY_CHAR_LIMIT)
  assert.equal(limitFor('user', LIMITS), DEFAULT_USER_CHAR_LIMIT)
  assert.equal(limitFor('memory', { memoryTokenLimit: DEFAULT_MEMORY_TOKENS }), DEFAULT_MEMORY_TOKENS)
  assert.equal(limitFor('user', { userTokenLimit: DEFAULT_USER_TOKENS }), DEFAULT_USER_TOKENS)
  assert.equal(limitFor('memory', { memoryCharLimit: 0 }), 0)
  assert.equal(byteGuardFor('memory', LIMITS), 22000)
  assert.equal(byteGuardFor('memory', { memoryTokenLimit: 800 }), 32000)
  assert.equal(byteGuardFor('memory', { memoryTokenLimit: 100 }), 16384)
  assert.equal(isOversized('memory', 22000, LIMITS), false)
  assert.equal(isOversized('memory', 22001, LIMITS), true)
  assert.equal(isOversized('memory', null, LIMITS), false)
})

test('memory-model: lockedState empty/canonical/external/over-limit', () => {
  assert.equal(lockedState('memory', null, LIMITS), 'empty')
  assert.equal(lockedState('memory', '   \n', LIMITS), 'empty')
  assert.equal(lockedState('memory', '', LIMITS), 'empty')
  assert.equal(lockedState('memory', 'a\n§\nb\n', LIMITS), 'canonical')
  assert.equal(lockedState('memory', 'a\n§\nb', LIMITS), 'external')
  assert.equal(lockedState('memory', ' a \n§\nb\n', LIMITS), 'external')
  assert.equal(lockedState('memory', 'a\n§\n\n§\nb\n', LIMITS), 'external')
  const big = 'x'.repeat(2201)
  assert.equal(lockedState('memory', `${big}\n`, LIMITS), 'over-limit')
  assert.equal(lockedState('memory', `${big}\n`, { memoryCharLimit: 3000 }), 'canonical')
  assert.equal(lockedState('memory', `${big}\n`, { memoryCharLimit: 0 }), 'canonical')
  assert.equal(lockedState('memory', 'a\n§\nb\n', { memoryTokenLimit: 1 }), 'over-limit')
})

test('memory-model: add dedupe/date prefix/delimiter/payload rules', () => {
  const r = applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: 'f1' }, { action: 'add', content: 'f2' }], opts: OPTS })
  assert.equal(r.ok, true)
  assert.equal(r.nextContent, 'f1\n§\nf2\n')
  // duplicate add skipped (no date prefix: entry text is the key)
  const dup = applyMemoryBatch({ raw: 'f1\n§\nf2\n', operations: [{ action: 'add', facts: 'f1' }], opts: OPTS })
  assert.equal(dup.ok, true)
  assert.equal(dup.duplicate, true)
  assert.equal(dup.nextContent, 'f1\n§\nf2\n')
  // date prefix affects dedupe key: generated prefix is stripped for duplicate detection
  const dated = applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: 'f1' }], opts: { ...OPTS, addDatePrefix: true } })
  assert.equal(dated.nextContent, '## 2026-12-15\nf1\n')
  const dupDated = applyMemoryBatch({ raw: '## 2026-12-15\nf1\n', operations: [{ action: 'add', facts: 'f1' }], opts: { ...OPTS, addDatePrefix: true } })
  assert.equal(dupDated.duplicate, true)
  assert.equal(dupDated.nextContent, '## 2026-12-15\nf1\n')
  // facts/content mismatch or empty
  assert.equal(applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: 'a', content: 'b' }], opts: OPTS }).code, 'PLAN_INVALID')
  assert.equal(applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: '  ' }], opts: OPTS }).code, 'PLAN_INVALID')
  assert.equal(applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: 'a\n§\nb' }], opts: OPTS }).code, 'PLAN_INVALID')
  assert.equal(applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: 'a\n§' }], opts: OPTS }).code, 'PLAN_INVALID')
  // unknown action is loud, not replace
  assert.equal(applyMemoryBatch({ raw: null, operations: [{ action: 'upsert', facts: 'a' }], opts: OPTS }).code, 'PLAN_INVALID')
  assert.equal(applyMemoryBatch({ raw: null, operations: [], opts: OPTS }).code, 'PLAN_INVALID')
})

test('memory-model: replace/remove unique matching and ambiguity', () => {
  const raw = 'alpha one\n§\nbeta two\n§\nalpha three\n'
  // ambiguous when needle hits two different entries
  assert.equal(applyMemoryBatch({ raw, operations: [{ action: 'remove', old_text: 'alpha' }], opts: OPTS }).code, 'SKILL_AMBIGUOUS_EDIT')
  assert.equal(applyMemoryBatch({ raw, operations: [{ action: 'replace', old_text: 'alpha', facts: 'x' }], opts: OPTS }).code, 'SKILL_AMBIGUOUS_EDIT')
  // unique replace replaces the whole entry
  const rep = applyMemoryBatch({ raw, operations: [{ action: 'replace', old_text: 'beta two', facts: 'beta new' }], opts: OPTS })
  assert.equal(rep.ok, true)
  assert.deepEqual(rep.entries, ['alpha one', 'beta new', 'alpha three'])
  // unique remove
  const rem = applyMemoryBatch({ raw, operations: [{ action: 'remove', old_text: 'beta' }], opts: OPTS })
  assert.deepEqual(rem.entries, ['alpha one', 'alpha three'])
  // identical duplicated entries (same text) are not ambiguous
  const same = applyMemoryBatch({ raw: 'same\n§\nsame\n', operations: [{ action: 'remove', old_text: 'same' }], opts: OPTS })
  assert.equal(same.ok, true)
  assert.equal(same.entries.length, 0) // read-side dedupe collapses identical entries; remove removes the entry
  // missing needle / empty old_text
  assert.equal(applyMemoryBatch({ raw, operations: [{ action: 'remove', old_text: 'nope' }], opts: OPTS }).code, 'SKILL_EDIT_NOT_FOUND')
  assert.equal(applyMemoryBatch({ raw, operations: [{ action: 'remove', old_text: ' ' }], opts: OPTS }).code, 'PLAN_INVALID')
  // replace with delimiter rejected; batch atomic (no partial)
  const bad = applyMemoryBatch({ raw, operations: [{ action: 'add', facts: 'ok' }, { action: 'replace', old_text: 'beta', facts: 'x\n§\ny' }], opts: OPTS })
  assert.equal(bad.ok, false)
  assert.equal(bad.entries.length, 3)
})

test('memory-model: char/token budgets, duplicate counting, over-limit shrink-only', () => {
  // 2200 chars; exactly at limit allowed; over -> MEMORY_LIMIT
  const exact = 'a'.repeat(2200)
  assert.equal(applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: exact }], opts: OPTS }).ok, true)
  const over = 'a'.repeat(2201)
  assert.equal(applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: over }], opts: OPTS }).code, 'MEMORY_LIMIT')
  // limit 0/negative = unbounded
  assert.equal(applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: over }], opts: { ...OPTS, memoryCharLimit: 0 } }).ok, true)
  // token mode judged by tokens; default 800 tokens
  const tokenOver = applyMemoryBatch({ raw: null, operations: [{ action: 'add', facts: 'a'.repeat(2401) }], opts: { target: 'memory', date: '2026-12-15', memoryTokenLimit: 800 } })
  assert.equal(tokenOver.code, 'MEMORY_LIMIT')
  assert.equal(tokenOver.tokenLimit, 800)
  // over-limit canonical file: grow refused, shrink allowed
  const big = 'x'.repeat(2201) + '\n'
  assert.equal(applyMemoryBatch({ raw: big, operations: [{ action: 'add', facts: 'y' }], opts: OPTS }).code, 'MEMORY_LIMIT')
  const shrink = applyMemoryBatch({ raw: big, operations: [{ action: 'remove', old_text: 'xxx' }], opts: OPTS })
  assert.equal(shrink.ok, true)
  assert.equal(shrink.nextContent, '\n') // the single entry was removed; canonical empty body is '\n'
})

test('memory-model: external drift refusal and oversize guard', () => {
  const drifted = 'a\n§\nb'
  assert.equal(applyMemoryBatch({ raw: drifted, operations: [{ action: 'add', facts: 'c' }], opts: OPTS }).code, 'MEMORY_DRIFT')
  assert.equal(applyMemoryBatch({ raw: 'a\n§\nb\n', size: 22001, operations: [{ action: 'add', facts: 'c' }], opts: OPTS }).code, 'MEMORY_OVERSIZE')
  assert.equal(applyMemoryBatch({ raw: 'a\n§\nb\n', size: 22000, operations: [{ action: 'add', facts: 'c' }], opts: OPTS }).ok, true)
})

test('WP3 memory replace rejects creating a duplicate of another entry', () => {
  const opts = { target: 'memory' as const, memoryCharLimit: 2200, date: '2026-12-19' }
  const duplicate = applyMemoryBatch({ raw: 'alpha\n§\nbeta\n', operations: [{ action: 'replace', old_text: 'alpha', facts: 'beta' }], opts })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.code, 'PLAN_INVALID')
  assert.equal(duplicate.position, 1)
  assert.deepEqual(duplicate.entries, ['alpha', 'beta'])
  const normal = applyMemoryBatch({ raw: 'alpha\n§\nbeta\n', operations: [{ action: 'replace', old_text: 'alpha', facts: 'gamma' }], opts })
  assert.equal(normal.ok, true)
  assert.equal(normal.nextContent, 'gamma\n§\nbeta\n')
  assert.equal(new Set(normal.entries).size, normal.entries.length)
})
