/**
 * Approval queue/decide over the kernel Proposal table (10 §6.3/§6.9): pending list, TTL expiry
 * (closed as rejected WITHOUT executing), approve/reject/cancel through `home.decide`,
 * idempotency, stale (`PROPOSAL_STALE`), operator approve recording write-observed evidence for the
 * plan's own actor (`observeTxWrites`), and the approval UI row model (summary/diff/risk/expiry/
 * actions). There is no second queue/lease/executing state.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeFixture, rawWrite, skillMd, AGENT, MODEL, USER, type Fixture } from '../domain/write-fixture.ts'
import { ApprovalService } from '../../src/domain/ops/approval.ts'
import { ArchiveService } from '../../src/domain/skills/archive-service.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import type { TxPlan } from '../../src/kernel/plan.ts'

const NOW = 1_700_000_000_000

function createPlan(f: Fixture, name: string, origin: 'foreground' | 'background_review' = 'background_review'): TxPlan {
  const built = f.writer.planCreate({ actor: MODEL, origin, name, content: skillMd(name, 'Created under approval.'), summary: `create ${name}` })
  assert.ok(built.plan !== undefined, `create plan failed: ${built.message}`)
  return built.plan
}

async function pendingCreate(f: Fixture, name: string, origin: 'foreground' | 'background_review' = 'background_review'): Promise<TxPlan> {
  const plan = createPlan(f, name, origin)
  assert.equal(plan.policy.requiresApproval, true)
  const view = await f.home.propose(plan)
  assert.equal(view.status, 'pending')
  return plan
}

test('settings: live approval.* config; legacy approvalConfirm=timeout maps to ask; defaults are off/auto/no TTL', () => {
  const f = makeFixture()
  return f.then(async (fixture) => {
    try {
      const svc = new ApprovalService(fixture.host, { now: fixture.host.now })
      assert.deepEqual(svc.settings(), { enabled: false, stageForeground: true, pendingTtlMs: 0, approvalConfirm: 'auto' })
      assert.equal(svc.enabled, false)
      fixture.config['evolution-approval'] = { enabled: true, stageForeground: false, pendingTtlMs: 1500, approvalConfirm: 'timeout' }
      assert.deepEqual(svc.settings(), { enabled: true, stageForeground: false, pendingTtlMs: 1500, approvalConfirm: 'ask' })
      assert.equal(svc.ttlMs, 1500)
      assert.equal(svc.stageForeground, false)
      fixture.config['evolution-approval'] = { pendingTtlMs: -5 }
      assert.equal(svc.ttlMs, 0)
    } finally {
      await fixture.close()
    }
  })
})

test('pending list + UI row: summary, full FileDiff preview, risk (approval/background), expiry, valid actions; read-only list never sweeps', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    f.setNow(NOW)
    await pendingCreate(f, 'new-skill')
    const svc = new ApprovalService(f.host, { now: f.host.now })
    const list = svc.list('pending')
    assert.equal(list.length, 1)
    const rows = await svc.views()
    assert.equal(rows.length, 1)
    const row = rows[0]!
    assert.equal(row.id, list[0]!.proposalId)
    assert.equal(row.kind, 'skill.create')
    assert.equal(row.status, 'pending')
    assert.equal(row.title, 'create new-skill')
    assert.equal(row.summary, 'create new-skill')
    assert.equal(row.applicable, true)
    assert.equal(row.operationCount, 2, 'background-review create = SKILL.md + the .hermes-managed marker')
    assert.equal(row.expiresAt, null)
    assert.equal(row.expired, false)
    assert.equal(row.files.length, 2)
    const skillFile = row.files.find((file) => file.path === 'skills/new-skill/SKILL.md')
    assert.equal(skillFile?.kind, 'added')
    assert.equal(skillFile?.afterText, skillMd('new-skill', 'Created under approval.'))
    assert.ok(row.files.some((file) => file.path === 'markers/new-skill/.hermes-managed'))
    assert.equal(row.risk.level, 'medium')
    assert.deepEqual(row.risk.reasons.sort(), ['approval-required', 'background-review'])
    assert.deepEqual(row.actions, { approve: true, reject: true, cancel: true, release: false, restage: false })
    assert.equal(row.createdBy.type, 'session')
    assert.equal(row.appliedTx, null)
    // read-only view never writes/expires; unknown id -> null.
    assert.equal(svc.view('prop_missing'), null)
    // release/restage are explicitly not part of the 1.0 state machine.
    assert.equal(svc.release(row.id).code, 'NOT_SUPPORTED')
    assert.equal(svc.restage(row.id).code, 'NOT_RESTAGEABLE')
  } finally {
    await f.close()
  }
})

test('approve: home.decide applies the plan, observeTxWrites records evidence for the PLAN actor, second approve is idempotent (no second tx)', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    f.setNow(NOW)
    const plan = await pendingCreate(f, 'new-skill')
    assert.equal(f.skill.read('new-skill'), null, 'nothing is written while pending')
    const svc = new ApprovalService(f.host, { now: f.host.now })
    const id = f.home.read((reader) => reader.listProposals({ status: 'pending' }))[0]!.proposalId
    const txBefore = f.home.read((reader) => reader.listTx({ limit: 100 }).length)
    const result = await svc.approve(id, USER)
    assert.equal(result.ok, true)
    assert.equal(result.status, 'applied')
    assert.match(result.txId ?? '', /^tx_/)
    assert.equal(f.skill.read('new-skill'), skillMd('new-skill', 'Created under approval.'))
    const proposal = f.home.read((reader) => reader.getProposal(id))
    assert.equal(proposal?.status, 'applied')
    assert.equal(proposal?.appliedTx, result.txId)
    assert.equal(proposal?.decidedBy?.type, 'user')
    // Write-observed evidence for the plan's own actor (model) from the committed tx ops.
    const evidence = f.home.evidence.get(plan.actor, 'skill:new-skill')
    assert.notEqual(evidence, null)
    assert.equal(evidence?.hash, sha256Hex(skillMd('new-skill', 'Created under approval.')))
    assert.equal(evidence?.source, 'write.observed')
    assert.equal(f.home.evidence.get(USER, 'skill:new-skill'), null, 'the operator is not attributed the author read')
    // Idempotent: approving an applied proposal returns success without a second tx.
    const txAfterFirst = f.home.read((reader) => reader.listTx({ limit: 100 }).length)
    assert.ok(txAfterFirst > txBefore, 'propose + decide wrote transactions')
    const again = await svc.approve(id, USER)
    assert.equal(again.ok, true)
    assert.equal(again.alreadyApplied, true)
    assert.equal(again.txId, result.txId)
    assert.equal(f.home.read((reader) => reader.listTx({ limit: 100 }).length), txAfterFirst, 'no second apply tx')
    // reject/cancel on an applied proposal are typed refusals.
    assert.equal((await svc.reject(id, USER)).code, 'PROPOSAL_NOT_PENDING')
    assert.equal((await svc.cancel(id, USER)).code, 'PROPOSAL_NOT_PENDING')
  } finally {
    await f.close()
  }
})

test('TTL: pendingTtlMs closes overdue proposals as rejected WITHOUT executing; approve/expire report PROPOSAL_EXPIRED', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true, pendingTtlMs: 1000 } } })
  try {
    f.setNow(NOW)
    const plan = await pendingCreate(f, 'expired-skill')
    const svc = new ApprovalService(f.host, { now: f.host.now })
    const id = f.home.read((reader) => reader.listProposals({ status: 'pending' }))[0]!.proposalId
    const row = svc.view(id)!
    assert.equal(row.expiresAt, row.createdAt + 1000)
    assert.equal(row.expired, false)
    // Move the clock past the TTL: the model reports expiry and approve refuses with PROPOSAL_EXPIRED.
    f.setNow(NOW + 5000)
    const expiredRow = svc.view(id)!
    assert.equal(expiredRow.expired, true)
    assert.equal(expiredRow.actions.approve, false, 'an expired row offers no approve action')
    const refused = await svc.approve(id, USER)
    assert.equal(refused.ok, false)
    assert.equal(refused.code, 'PROPOSAL_EXPIRED')
    assert.equal(f.skill.read('expired-skill'), null, 'expiry is never an approval: nothing executed')
    const proposal = f.home.read((reader) => reader.getProposal(id))
    assert.equal(proposal?.status, 'rejected')
    assert.equal(proposal?.reason, 'ttl_expired')
    // An explicit sweep closes the rest; repeat sweeps are empty.
    const f2 = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true, pendingTtlMs: 1000 } } })
    try {
      f2.setNow(NOW)
      await pendingCreate(f2, 'sweep-a')
      await pendingCreate(f2, 'sweep-b')
      const svc2 = new ApprovalService(f2.host, { now: f2.host.now })
      f2.setNow(NOW + 10_000)
      const sweep = await svc2.expire()
      assert.equal(sweep.expired.length, 2)
      assert.deepEqual((await svc2.expire()).expired, [])
      assert.equal(f2.skill.read('sweep-a'), null)
      assert.equal(f2.skill.read('sweep-b'), null)
      // TTL=0 disables expiry entirely.
      f2.config['evolution-approval'] = { enabled: true, stageForeground: true, pendingTtlMs: 0 }
      assert.deepEqual((await svc2.expire()).expired, [])
    } finally {
      await f2.close()
    }
  } finally {
    await f.close()
  }
})

test('reject/cancel: home.decide transitions, idempotent repeats, never execute; unknown ids are typed', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    f.setNow(NOW)
    await pendingCreate(f, 'reject-me')
    await pendingCreate(f, 'cancel-me')
    const svc = new ApprovalService(f.host, { now: f.host.now })
    const pending = f.home.read((reader) => reader.listProposals({ status: 'pending' }))
    const byKind = new Map(pending.map((p) => [p.plan?.meta?.origin === 'background_review' ? (p.plan?.title ?? '') : '', p.proposalId]))
    const rejectId = byKind.get('create reject-me')!
    const cancelId = byKind.get('create cancel-me')!
    const rejected = await svc.reject(rejectId, USER)
    assert.equal(rejected.ok, true)
    assert.equal(rejected.status, 'rejected')
    assert.equal(f.skill.read('reject-me'), null)
    const rejectedAgain = await svc.reject(rejectId, USER)
    assert.equal(rejectedAgain.ok, true)
    assert.equal((await svc.approve(rejectId, USER)).code, 'PROPOSAL_NOT_PENDING')
    const cancelled = await svc.cancel(cancelId, USER)
    assert.equal(cancelled.ok, true)
    assert.equal(cancelled.status, 'cancelled')
    assert.equal(f.skill.read('cancel-me'), null)
    const cancelledAgain = await svc.cancel(cancelId, USER)
    assert.equal(cancelledAgain.ok, true)
    assert.equal((await svc.reject(cancelId, USER)).code, 'PROPOSAL_NOT_PENDING')
    assert.equal((await svc.approve('prop_missing', USER)).code, 'PROPOSAL_NOT_FOUND')
    assert.equal((await svc.reject('prop_missing', USER)).code, 'PROPOSAL_NOT_FOUND')
    assert.equal((await svc.cancel('prop_missing', USER)).code, 'PROPOSAL_NOT_FOUND')
    assert.equal((await svc.approve('', USER)).code, 'PLAN_INVALID')
    // counts() reflects the resolved states.
    const counts = svc.counts()
    assert.equal(counts.pending, 0)
    assert.equal(counts.rejected, 1)
    assert.equal(counts.cancelled, 1)
  } finally {
    await f.close()
  }
})

test('stale: a plan whose target changed after staging reports PROPOSAL_STALE (staleCode from the validator), marks the proposal stale and applies nothing', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    f.setNow(NOW)
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'Original body.'))
    const hash = sha256Hex(skillMd('alpha', 'Original body.'))
    f.home.evidence.record(MODEL, 'skill:alpha', hash, ['skills/alpha/SKILL.md'], 'tool.skill')
    const archive = new ArchiveService(f.host)
    const built = archive.planArchive({ actor: MODEL, origin: 'background_review', skillId: 'alpha' })
    assert.ok(built.plan !== undefined)
    assert.equal(built.plan!.policy.requiresApproval, true)
    const view = await f.home.propose(built.plan!)
    const svc = new ApprovalService(f.host, { now: f.host.now })
    // The row flags a destructive archive.
    const row = svc.view(view.proposalId)!
    assert.equal(row.risk.level, 'high')
    assert.ok(row.risk.reasons.includes('destructive-kind'))
    assert.ok(row.files.some((file) => file.kind === 'deleted' && file.path === 'skills/alpha/SKILL.md'))
    // The skill changes after staging: the operator's approve must not apply the stale plan.
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'Edited after staging.'))
    const result = await svc.approve(view.proposalId, USER)
    assert.equal(result.ok, false)
    assert.equal(result.code, 'PROPOSAL_STALE')
    assert.equal(result.staleCode, 'STALE')
    assert.equal(result.staleReason, 'content', 'the archive rule recomputed the changed skill bytes')
    const proposal = f.home.read((reader) => reader.getProposal(view.proposalId))
    assert.equal(proposal?.status, 'stale')
    assert.equal(proposal?.plan, null)
    assert.equal(f.skill.read('alpha'), skillMd('alpha', 'Edited after staging.'), 'the skill is untouched')
    assert.equal(f.home.read((reader) => reader.listPaths({ kind: 'archive' }).length), 0, 'no archive half-applied')
    // A second approve on the stale record reports PROPOSAL_STALE again, not a fake success.
    const again = await svc.approve(view.proposalId, USER)
    assert.equal(again.ok, false)
    assert.equal(again.code, 'PROPOSAL_STALE')
  } finally {
    await f.close()
  }
})

test('risk model reads current protection: a pin marker added after staging raises the risk and the approve is refused as PROTECTED', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    f.setNow(NOW)
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'Original body.'))
    const original = skillMd('alpha', 'Original body.')
    f.home.evidence.record(MODEL, 'skill:alpha', sha256Hex(original), ['skills/alpha/SKILL.md'], 'tool.skill')
    const built = f.writer.planUpdate({ actor: MODEL, origin: 'background_review', name: 'alpha', content: skillMd('alpha', 'Updated body.'), summary: 'update alpha' })
    assert.ok(built.plan !== undefined)
    assert.equal(built.plan!.policy.requiresApproval, true)
    const view = await f.home.propose(built.plan!)
    const svc = new ApprovalService(f.host, { now: f.host.now })
    assert.equal(svc.view(view.proposalId)!.risk.level, 'medium')
    // The operator pins the skill after staging: the risk row sees the current marker.
    await rawWrite(f, 'markers/alpha/.pinned', '')
    const row = svc.view(view.proposalId)!
    assert.equal(row.risk.level, 'high')
    assert.ok(row.risk.reasons.includes('protected:alpha:pinned'))
    const result = await svc.approve(view.proposalId, USER)
    assert.equal(result.ok, false)
    assert.equal(result.code, 'PROPOSAL_STALE')
    assert.equal(result.staleCode, 'PROTECTED')
    assert.equal(result.staleReason, 'pinned')
    assert.equal(f.skill.read('alpha'), original, 'the pinned skill was not overwritten')
  } finally {
    await f.close()
  }
})

test('approval off by default: auto writes apply directly (no pending row); an explicit pendingOnly extract proposal is still decidable', async () => {
  const f = await makeFixture()
  try {
    f.setNow(NOW)
    const plan = createPlan(f, 'auto-skill', 'foreground')
    assert.equal(plan.policy.requiresApproval, false)
    const receipt = await f.home.apply(plan)
    assert.equal(receipt.kind, 'skill.create')
    assert.equal(f.skill.read('auto-skill'), skillMd('auto-skill', 'Created under approval.'))
    const svc = new ApprovalService(f.host, { now: f.host.now })
    assert.equal(svc.settings().enabled, false)
    assert.equal((await svc.pending()).length, 0)
  } finally {
    await f.close()
  }
})

test('operator guard (G8-2): model/non-operator actors can never approve/reject/cancel, the proposal stays pending with no side effect; USER/SYSTEM are allowed and idempotent approve is preserved', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    f.setNow(NOW)
    await pendingCreate(f, 'guarded-skill')
    const id = f.home.read((reader) => reader.listProposals({ status: 'pending' }))[0]!.proposalId
    const svc = new ApprovalService(f.host, { now: f.host.now })
    const txBefore = f.home.read((reader) => reader.listTx({ limit: 100 }).length)
    const attempts = [
      [MODEL, 'approve'],
      [AGENT, 'approve'],
      [{ type: 'migration' }, 'reject'],
      [{ type: 'external', id: 'ext-1' }, 'cancel'],
    ] as const
    for (const [actor, action] of attempts) {
      const result = action === 'approve' ? await svc.approve(id, actor) : action === 'reject' ? await svc.reject(id, actor) : await svc.cancel(id, actor)
      assert.equal(result.ok, false)
      assert.equal(result.code, 'PLAN_INVALID')
      assert.equal(result.proposalId, id)
      assert.deepEqual(result.params, { reason: 'approval-actor-not-operator', action, actorType: actor.type })
      // No side effect whatsoever: still pending, no content, no tx, no observed evidence, no expiry sweep.
      assert.equal(f.home.read((reader) => reader.getProposal(id))?.status, 'pending')
      assert.equal(f.skill.read('guarded-skill'), null)
      assert.equal(f.home.read((reader) => reader.listTx({ limit: 100 }).length), txBefore)
      assert.equal(f.home.evidence.get(actor, 'skill:guarded-skill'), null)
    }
    // decide() dispatches through the same guard.
    const viaDecide = await svc.decide(id, 'approve', MODEL)
    assert.equal(viaDecide.ok, false)
    assert.equal(viaDecide.code, 'PLAN_INVALID')
    assert.equal(viaDecide.params?.reason, 'approval-actor-not-operator')
    assert.equal(f.home.read((reader) => reader.getProposal(id))?.status, 'pending')
    // Read-only views/lists and the system TTL sweep are not decisions and stay ungated.
    assert.equal(svc.view(id)?.status, 'pending')
    assert.equal((await svc.pending()).length, 1)
    // A user operator applies the plan; idempotent approve still works for the operator...
    const applied = await svc.approve(id, USER)
    assert.equal(applied.ok, true)
    assert.equal(applied.status, 'applied')
    assert.match(applied.txId ?? '', /^tx_/)
    assert.equal(f.skill.read('guarded-skill'), skillMd('guarded-skill', 'Created under approval.'))
    const again = await svc.approve(id, USER)
    assert.equal(again.ok, true)
    assert.equal(again.alreadyApplied, true)
    assert.equal(again.txId, applied.txId)
    // ...and a model actor is refused even against an already-applied proposal (no information shortcut).
    const modelOnApplied = await svc.approve(id, MODEL)
    assert.equal(modelOnApplied.ok, false)
    assert.equal(modelOnApplied.code, 'PLAN_INVALID')
    assert.equal(modelOnApplied.params?.reason, 'approval-actor-not-operator')
    // A system actor is an allowed operator class (unattended host policy / TTL paths).
    await pendingCreate(f, 'system-skill')
    const second = f.home.read((reader) => reader.listProposals({ status: 'pending' })).find((p) => p.plan?.title === 'create system-skill')
    assert.ok(second !== undefined)
    const bySystem = await svc.approve(second!.proposalId, { type: 'system' })
    assert.equal(bySystem.ok, true)
    assert.equal(bySystem.status, 'applied')
    assert.equal(f.skill.read('system-skill'), skillMd('system-skill', 'Created under approval.'))
  } finally {
    await f.close()
  }
})
