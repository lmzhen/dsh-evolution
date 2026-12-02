// @tier pre-tag
import assert from 'node:assert/strict'
import { it } from 'vitest'
import { failureRouteOf } from '../src/domain/failure-route.ts'

it('routes every merge failure code to one ledger action', () => {
  assert.deepEqual(failureRouteOf('merge-over-limit'), { kind: 'skip-limit', reason: 'merge-over-limit' })
  assert.deepEqual(failureRouteOf('limit'), { kind: 'skip-limit', reason: 'merge-over-limit' })
  assert.deepEqual(failureRouteOf('target-changed'), { kind: 'terminal', code: 'target-taken' })
  assert.deepEqual(failureRouteOf('target-taken'), { kind: 'terminal', code: 'target-taken' })
  assert.deepEqual(failureRouteOf('support-changed'), { kind: 'terminal', code: 'source-changed' })
  assert.deepEqual(failureRouteOf('source-changed'), { kind: 'terminal', code: 'source-changed' })
  assert.deepEqual(failureRouteOf('source-gone'), { kind: 'remove', code: 'source-gone' })
  assert.deepEqual(failureRouteOf('source-missing'), { kind: 'record' })
  assert.deepEqual(failureRouteOf('commit-failed'), { kind: 'report-only' })
  assert.deepEqual(failureRouteOf('validation-failed'), { kind: 'report-only' })
  assert.deepEqual(failureRouteOf('merge-validation'), { kind: 'record' })
  assert.deepEqual(failureRouteOf('unknown-code'), { kind: 'record' })
})
