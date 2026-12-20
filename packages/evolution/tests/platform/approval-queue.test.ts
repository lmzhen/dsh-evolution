import test from 'node:test'
import assert from 'node:assert/strict'
import { toApprovalRow } from '../../src/platform/approval-queue.ts'
import type { ProposalLike } from '../../src/platform/routes.ts'

const plan = { kind: 'restore', actor: { type: 'user' }, title: 'Restore demo', baseRevision: 3, ops: [{}, {}], summary: 'Restore one skill' }
function proposal(overrides: Partial<ProposalLike> = {}): ProposalLike {
  return {
    proposalId: 'prop_1', kind: 'restore', status: 'pending', applicable: true, plan, baseRevision: 3,
    createdBy: { type: 'user' }, createdAt: 100, decidedBy: null, decidedAt: null, appliedTx: null, reason: null, runId: null,
    ...overrides,
  }
}

test('WP6 UI-10 approval projection exposes only server-legal actions for each row state', () => {
  const actionable = toApprovalRow(proposal({ expiresAt: 500 }), 200)
  assert.equal(actionable.status, 'pending')
  assert.equal(actionable.expired, false)
  assert.deepEqual(actionable.actions, ['approve', 'reject', 'cancel'])
  assert.equal(actionable.operationCount, 2)

  const stale = toApprovalRow(proposal({ status: 'stale', expiresAt: 150 }), 200)
  assert.equal(stale.status, 'stale')
  assert.equal(stale.expired, false, 'superseded is stale, never relabelled expired just because its old deadline passed')
  assert.deepEqual(stale.actions, [], 'stale is terminal for decide; UI recovery is restage only')

  const expired = toApprovalRow(proposal({ expiresAt: 150 }), 200)
  assert.equal(expired.status, 'pending')
  assert.equal(expired.expired, true)
  assert.deepEqual(expired.actions, ['reject', 'cancel'])

  const notApplicable = toApprovalRow(proposal({ applicable: false }), 200)
  assert.equal(notApplicable.status, 'pending')
  assert.equal(notApplicable.applicable, false)
  assert.equal(notApplicable.expired, false)
  assert.deepEqual(notApplicable.actions, ['reject', 'cancel'])

  const noPlan = toApprovalRow(proposal({ plan: null }), 200)
  assert.deepEqual(noPlan.actions, ['reject', 'cancel'])
})
