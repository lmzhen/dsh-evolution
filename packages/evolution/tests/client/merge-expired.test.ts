import assert from 'node:assert/strict'
import { test } from 'node:test'
import { showExpiredToggle } from '../../src/client/adapters-pages.ts'

test('merge expired-only toolbar stays reachable when only expired rows remain', () => {
  assert.equal(showExpiredToggle('pending', 0, 2), true)
  assert.equal(showExpiredToggle('pending', 2, 0), true)
  assert.equal(showExpiredToggle('pending', 0, 0), false)
  assert.equal(showExpiredToggle('verify', 2, 2), false)
})
