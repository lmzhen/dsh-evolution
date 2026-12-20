import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalPresentation } from '../../src/client/approval-state.ts'
import type { ApprovalRow } from '../../src/shared/contract.ts'

function row(overrides: Partial<ApprovalRow> = {}): ApprovalRow {
  return {
    id: 'prop_1', kind: 'restore', title: 'Restore demo', summary: 'Restore one skill', status: 'pending',
    createdAt: 100, expiresAt: 500, expired: false, applicable: true, operationCount: 1,
    actions: ['approve', 'reject', 'cancel'], ...overrides,
  }
}

test('WP6 UI-10 pure row presentation gives legal controls for actionable, stale, expired and not-applicable rows', () => {
  assert.deepEqual(approvalPresentation(row()), { stale: false, expired: false, notApplicable: false, controls: ['approve', 'reject', 'cancel', 'preview'] })

  const stale = approvalPresentation(row({ status: 'stale', actions: [] }))
  assert.deepEqual(stale, { stale: true, expired: false, notApplicable: false, controls: ['restage', 'preview'] })

  const expired = approvalPresentation(row({ expired: true, actions: ['reject', 'cancel'] }))
  assert.deepEqual(expired, { stale: false, expired: true, notApplicable: false, controls: ['reject', 'cancel'] })
  assert.deepEqual(approvalPresentation(row({ expired: true, applicable: false, actions: ['reject', 'cancel'] })), { stale: false, expired: true, notApplicable: true, controls: ['reject', 'cancel'] })

  const notApplicable = approvalPresentation(row({ applicable: false, actions: ['reject', 'cancel'] }))
  assert.deepEqual(notApplicable, { stale: false, expired: false, notApplicable: true, controls: ['reject', 'cancel', 'preview'] })
})

test('WP6 UI-10 a locally marked stale failure cannot keep approve/reject/cancel controls or confirm mode', () => {
  const presentation = approvalPresentation(row(), true)
  assert.equal(presentation.stale, true)
  assert.deepEqual(presentation.controls, ['restage', 'preview'])
  assert.equal(presentation.controls.includes('approve'), false)
  const expiredWins = approvalPresentation(row({ expired: true, status: 'pending', actions: ['reject', 'cancel'] }), true)
  assert.equal(expiredWins.expired, true)
  assert.deepEqual(expiredWins.controls, ['reject', 'cancel'])
})
