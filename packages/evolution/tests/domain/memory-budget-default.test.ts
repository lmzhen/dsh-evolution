import assert from 'node:assert/strict'
import test from 'node:test'
import { limitFor, readMemoryLimits, tokenLimitFor } from '../../src/domain/memory/memory-model.ts'

test('memory budget defaults to 800/500 tokens unless chars are explicit', () => {
  const defaults = readMemoryLimits(undefined)
  assert.equal(tokenLimitFor('memory', defaults), 800)
  assert.equal(tokenLimitFor('user', defaults), 500)
  const chars = readMemoryLimits({ get: (key: string) => key === 'memory.memoryChars' ? 2_200 : undefined } as never)
  assert.equal(tokenLimitFor('memory', chars), undefined)
  assert.equal(limitFor('memory', chars), 2_200)
})
