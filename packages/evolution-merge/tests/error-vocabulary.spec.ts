// @tier pre-tag
/**
 * SYS-G8-ERRORS (P1-11): ONE error vocabulary owns the unit codes, the block
 * codes, the failure→ledger route and the code→HTTP rendering. The layers used
 * to declare their own lists and the HTTP status was re-decided at each return.
 */
import { expect, it } from 'vitest'
import {
  MERGE_HTTP_STATUS,
  STATE_BLOCK_CODES,
  UNIT_ERROR_CODES,
  V4_BLOCK_CODES,
  failureRouteOf,
  httpStatusOf,
} from '../src/domain/error-vocabulary.ts'

it('keeps each code list declared once, without duplicates', () => {
  expect(UNIT_ERROR_CODES).toContain('unit-fence-failed')
  expect(UNIT_ERROR_CODES).toContain('support-changed')
  expect(V4_BLOCK_CODES).toContain('merge-state-needs-repair')
  expect((V4_BLOCK_CODES as readonly string[]).includes('merge-state-backup-missing')).toBe(false)
  expect(STATE_BLOCK_CODES).toContain('merge-state-migration-blocked')
  for (const list of [UNIT_ERROR_CODES, V4_BLOCK_CODES, STATE_BLOCK_CODES]) {
    expect(new Set(list).size).toBe(list.length)
  }
})

it('routes every failure code from the one table (moved, values unchanged)', () => {
  expect(failureRouteOf('merge-over-limit')).toEqual({ kind: 'skip-limit', reason: 'merge-over-limit' })
  expect(failureRouteOf('limit')).toEqual({ kind: 'skip-limit', reason: 'merge-over-limit' })
  expect(failureRouteOf('target-changed')).toEqual({ kind: 'terminal', code: 'target-taken' })
  expect(failureRouteOf('target-taken')).toEqual({ kind: 'terminal', code: 'target-taken' })
  expect(failureRouteOf('support-changed')).toEqual({ kind: 'terminal', code: 'source-changed' })
  expect(failureRouteOf('source-changed')).toEqual({ kind: 'terminal', code: 'source-changed' })
  expect(failureRouteOf('source-gone')).toEqual({ kind: 'remove', code: 'source-gone' })
  expect(failureRouteOf('commit-failed')).toEqual({ kind: 'report-only' })
  expect(failureRouteOf('validation-failed')).toEqual({ kind: 'report-only' })
  expect(failureRouteOf('merge-validation')).toEqual({ kind: 'record' })
  expect(failureRouteOf('unknown-code')).toEqual({ kind: 'record' })
})

it('renders HTTP statuses from the vocabulary rows, with 400 for plain bad requests', () => {
  expect(httpStatusOf('E-305')).toBe(409)
  expect(httpStatusOf('E-323')).toBe(503)
  expect(httpStatusOf('E-325')).toBe(404)
  expect(httpStatusOf('merge-not-ready')).toBe(503)
  expect(httpStatusOf('merge-state-blocked')).toBe(503)
  expect(httpStatusOf('merge-body-not-found')).toBe(404)
  expect(httpStatusOf('row-not-found')).toBe(400)
  expect(httpStatusOf('merge-bad-query')).toBe(MERGE_HTTP_STATUS['merge-bad-query'])
})
