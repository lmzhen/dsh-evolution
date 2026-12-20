import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { MODEL_READ, authoringOf, decisionOf, seedWrite } from './fixture.ts'
import {
  ALPHA_BODY,
  ALPHA_RUNBOOK,
  BETA_BODY,
  BETA_RUNBOOK,
  MERGED_RUNBOOKS,
  PAIR,
  mergedDeployMd,
  seedDeployScenario,
  textOf,
} from './scenario.ts'
import type { MergeFixture } from './fixture.ts'

const USER = { type: 'user' as const, id: 'operator-1' }
const SESSION = 'sess-merge-1'

function authoringPlan(f: MergeFixture, opts: { model?: boolean; target?: string; pair?: { a: string; b: string } } = {}) {
  const pair = opts.pair ?? PAIR
  const target = opts.target ?? 'deploy-service'
  const decision = decisionOf({ mode: 'merge-into-existing', target, pair, confidence: 0.8 })
  const actor = opts.model === true ? MODEL_READ : USER
  const origin = opts.model === true ? ('foreground' as const) : ('command' as const)
  if (opts.model === true) {
    const opened = f.merge.openStage({ actor, origin, pair, target, mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
  }
  const built = f.merge.planMerge({ actor, origin, decision, pair, authoring: authoringOf(mergedDeployMd(), [...MERGED_RUNBOOKS]) })
  assert.equal(built.ok, true)
  if (!built.ok) throw new Error('plan failed')
  return built
}

test('approval flow (mergeApproval=true): pending proposal -> view/rows -> approve applies + observeTxWrites; reject/cancel/none refusals are typed', async () => {
  const f = await seedDeployScenario({ 'merge.mergeApproval': true })
  try {
    const built = authoringPlan(f, { model: true })
    assert.equal(built.plan.policy.requiresApproval, true)
    const submitted = await f.merge.submit(built.plan)
    assert.equal(submitted.ok, true)
    assert.equal(submitted.ok ? submitted.pending : null, true)
    const proposalId = submitted.ok && submitted.pending ? submitted.proposalId : ''
    assert.match(proposalId, /^prop_/)
    // nothing written while pending
    assert.equal(f.skill.read('deploy-alpha'), `---\nname: deploy-alpha\ndescription: "skill deploy-alpha"\n---\n\n# deploy-alpha\n\n${ALPHA_BODY}`)
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 })).length, 0)
    // view/rows expose the pending row from the pending merge Proposal (no pair ledger).
    const view = f.merge.view()
    assert.deepEqual(view.counts, { verify: 0, pending: 1, fuse: 0, skipped: 0 })
    assert.equal(view.expired.length, 0)
    assert.equal(view.active.length, 1)
    const row = view.active[0]!
    assert.equal(row.id, proposalId)
    assert.equal(row.queue, 'pending')
    assert.equal(row.state, 'pending')
    assert.equal(row.stage, 'decide')
    assert.equal(row.pairKey, 'deploy-alpha\u0000deploy-beta')
    assert.equal(row.a, 'deploy-alpha')
    assert.equal(row.b, 'deploy-beta')
    assert.deepEqual(row.names, ['deploy-alpha', 'deploy-beta'])
    assert.equal(row.target, 'deploy-service')
    assert.equal(row.targetName, 'deploy-service')
    assert.equal(row.mode, 'merge-into-existing')
    assert.equal(row.confidence, 0.8)
    assert.equal(row.summary, built.plan.summary)
    assert.equal(row.rationale, 'merge pair')
    assert.equal(row.expired, false)
    assert.equal(row.failure, null)
    assert.equal(row.reason, null)
    assert.deepEqual(row.actions, [])
    assert.equal(typeof row.createdAt, 'number')
    const page = f.merge.rows({ queue: 'pending' })
    assert.equal(page.queue, 'pending')
    assert.equal(page.expiredOnly, false)
    assert.equal(page.nextCursor, null)
    assert.deepEqual(page.counts, view.counts)
    assert.deepEqual(page.rows.map((item) => item.id), [proposalId])
    for (const queue of ['verify', 'fuse', 'skipped'] as const) {
      const empty = f.merge.rows({ queue })
      assert.equal(empty.rows.length, 0)
      assert.equal(empty.queue, queue)
    }
    // decision without a session is SESSION_REQUIRED (no throw, no state change).
    const noSession = await f.merge.decision({ rowId: proposalId, verb: 'approve' })
    assert.deepEqual([noSession.ok, noSession.code], [false, 'SESSION_REQUIRED'])
    assert.equal(f.home.read((reader) => reader.getProposal(proposalId))?.status, 'pending')
    // unknown / malformed decision inputs
    assert.deepEqual((await f.merge.decision({ rowId: '', verb: 'approve', sessionId: SESSION })).code, 'PLAN_INVALID')
    assert.deepEqual((await f.merge.decision({ rowId: proposalId, verb: 'maybe' as 'approve', sessionId: SESSION })).code, 'PLAN_INVALID')
    assert.deepEqual((await f.merge.decision({ rowId: 'prop_missing', verb: 'approve', sessionId: SESSION })).code, 'PROPOSAL_NOT_FOUND')
    // operator approve: applied, write-observed evidence recorded from the committed tx for the model author.
    const approved = await f.merge.decision({ rowId: proposalId, verb: 'approve', sessionId: SESSION })
    assert.equal(approved.ok, true)
    assert.match(approved.txId ?? '', /^tx_/)
    assert.equal(f.home.read((reader) => reader.getProposal(proposalId))?.status, 'applied')
    assert.equal(f.skill.read('deploy-service'), mergedDeployMd())
    assert.equal(f.skill.read('deploy-alpha'), null)
    assert.equal(f.skill.read('deploy-beta'), null)
    assert.equal(f.home.evidence.get(MODEL_READ, 'skill:deploy-service')?.hash, sha256Hex(mergedDeployMd()), 'observeTxWrites on operator approve')
    assert.equal(f.home.evidence.get(MODEL_READ, 'support:deploy-service:references/alpha-runbook.md')?.hash, sha256Hex(ALPHA_RUNBOOK))
    assert.equal(f.home.read((reader) => reader.getProposal(proposalId))?.decidedBy?.type, 'session')
    assert.equal(f.merge.view().counts.pending, 0)
    assert.equal(f.merge.rows({ queue: 'pending' }).rows.length, 0)
    // approve is idempotent on an applied proposal (home.decide returns the applied view; same tx, no new tx).
    const again = await f.merge.decision({ rowId: proposalId, verb: 'approve', sessionId: SESSION })
    assert.equal(again.ok, true)
    assert.equal(again.txId, approved.txId, 'idempotent approve reports the original applied tx')
    assert.equal(f.home.read((reader) => reader.listTx({ class: 'A', kind: 'merge', limit: 10 })).length, 1, 'no second merge tx')
    assert.equal(f.skill.read('deploy-service'), mergedDeployMd())
    // reject after applied -> PROPOSAL_NOT_PENDING
    const rejectApplied = await f.merge.decision({ rowId: proposalId, verb: 'reject', sessionId: SESSION })
    assert.deepEqual([rejectApplied.ok, rejectApplied.code], [false, 'PROPOSAL_NOT_PENDING'])
    assert.equal(f.skill.read('deploy-service'), mergedDeployMd(), 'reject never rolls back an applied merge')
    // history: one merged item
    const history = f.merge.history()
    assert.equal(history.items.length, 1)
    assert.equal(history.items[0]?.name, 'deploy-service')
    assert.equal(history.items[0]?.kind, 'merged')
  } finally {
    await f.close()
  }
})

test('reject and cancel: pending plan is refused without writes; approve after reject is PROPOSAL_NOT_PENDING', async () => {
  const f = await seedDeployScenario({ 'merge.mergeApproval': true })
  try {
    const first = authoringPlan(f)
    const s1 = await f.merge.submit(first.plan)
    assert.equal(s1.ok && s1.pending, true)
    const id1 = s1.ok && s1.pending ? s1.proposalId : ''
    const rejected = await f.merge.decision({ rowId: id1, verb: 'reject', sessionId: SESSION })
    assert.equal(rejected.ok, true)
    assert.equal(f.home.read((reader) => reader.getProposal(id1))?.status, 'rejected')
    assert.equal(f.skill.read('deploy-alpha') !== null, true)
    assert.equal(f.skill.read('deploy-service')?.includes('Target-only'), true)
    assert.equal(f.merge.view().counts.pending, 0)
    const approveAfter = await f.merge.decision({ rowId: id1, verb: 'approve', sessionId: SESSION })
    assert.deepEqual([approveAfter.ok, approveAfter.code], [false, 'PROPOSAL_NOT_PENDING'])
    // second pending plan -> cancel
    const second = authoringPlan(f)
    const s2 = await f.merge.submit(second.plan)
    const id2 = s2.ok && s2.pending ? s2.proposalId : ''
    const cancelled = await f.merge.cancel(id2)
    assert.equal(cancelled.ok, true)
    assert.equal(f.home.read((reader) => reader.getProposal(id2))?.status, 'cancelled')
    assert.equal(f.merge.view().counts.pending, 0)
    const afterCancel = await f.merge.cancel('prop_missing')
    assert.deepEqual([afterCancel.ok, afterCancel.code], [false, 'PROPOSAL_NOT_FOUND'])
    assert.equal(f.merge.history().items.length, 0)
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 })).length, 0)
  } finally {
    await f.close()
  }
})

test('rows pagination/query validation + expired rows (TTL-rejected proposals) + body sides', async () => {
  const f = await seedDeployScenario({ 'merge.mergeApproval': true, 'evolution-approval.pendingTtlMs': 3000 })
  try {
    // two pending merge proposals: one merge-into-existing (deploy-service) and one create-umbrella (deploy-family)
    const first = authoringPlan(f)
    const createBuilt = f.merge.planMerge({
      actor: USER,
      origin: 'command',
      decision: decisionOf({ mode: 'create-umbrella', target: 'deploy-family', pair: PAIR }),
      pair: PAIR,
      authoring: authoringOf(`---\nname: deploy-family\ndescription: "merged family"\n---\n\n# deploy-family\n\n## Overview\n\nMerged family.\n\n## Steps\n\n1. Build alpha.\n2. Build beta.\n`),
    })
    assert.equal(createBuilt.ok, true)
    if (!createBuilt.ok) return
    const s1 = await f.merge.submit(first.plan)
    const s2 = await f.merge.submit(createBuilt.plan)
    assert.equal(s1.ok && s1.pending && s2.ok && s2.pending, true)
    const ids = [s1.ok && s1.pending ? s1.proposalId : '', s2.ok && s2.pending ? s2.proposalId : '']
    assert.equal(f.merge.view().counts.pending, 2)
    // pagination: limit 1 + cursor advances; no stuck empty page
    const page1 = f.merge.rows({ queue: 'pending', limit: 1 })
    assert.equal(page1.rows.length, 1)
    assert.notEqual(page1.nextCursor, null)
    const page2 = f.merge.rows({ queue: 'pending', limit: 1, cursor: page1.nextCursor as string })
    assert.equal(page2.rows.length, 1)
    assert.notEqual(page2.rows[0]?.id, page1.rows[0]?.id)
    assert.equal(page2.nextCursor, null)
    assert.deepEqual(new Set([page1.rows[0]?.id, page2.rows[0]?.id]), new Set(ids))
    const page3 = f.merge.rows({ queue: 'pending', limit: 1, cursor: Buffer.from(JSON.stringify({ offset: 2 }), 'utf8').toString('base64url') })
    assert.equal(page3.rows.length, 0)
    assert.equal(page3.nextCursor, null)
    // invalid queries are typed PLAN_INVALID {reason:'merge-bad-query', field}
    const badQuery = (input: Parameters<MergeFixture['merge']['rows']>[0], field: string): void => {
      assert.throws(() => f.merge.rows(input), (error: unknown) => {
        const e = error as { code?: string; params?: { reason?: string; field?: string } }
        assert.equal(e.code, 'PLAN_INVALID')
        assert.equal(e.params?.reason, 'merge-bad-query')
        assert.equal(e.params?.field, field)
        return true
      })
    }
    badQuery({ queue: 'bogus' as 'pending' }, 'queue')
    badQuery({ queue: 'fuse', expired: true }, 'queue')
    badQuery({ queue: 'pending', limit: 0 }, 'limit')
    badQuery({ queue: 'pending', limit: -1 }, 'limit')
    badQuery({ queue: 'pending', limit: 201 }, 'limit')
    badQuery({ queue: 'pending', limit: 1.5 }, 'limit')
    badQuery({ queue: 'pending', cursor: 'not-a-cursor' }, 'cursor')
    badQuery({ queue: 'pending', cursor: Buffer.from(JSON.stringify({ offset: -1 }), 'utf8').toString('base64url') }, 'cursor')
    // body while pending: a/b are current live texts; live is the target; archive is absent
    const pendingId = ids[0] as string
    assert.equal(f.merge.body({ id: pendingId, name: 'deploy-alpha', side: 'a' }).text, `---\nname: deploy-alpha\ndescription: "skill deploy-alpha"\n---\n\n# deploy-alpha\n\n${ALPHA_BODY}`)
    assert.equal(f.merge.body({ id: pendingId, name: 'deploy-service', side: 'live' }).text?.includes('Target-only'), true)
    assert.equal(f.merge.body({ id: pendingId, name: 'deploy-alpha', side: 'live' }).totalBytes, Buffer.byteLength(`---\nname: deploy-alpha\ndescription: "skill deploy-alpha"\n---\n\n# deploy-alpha\n\n${ALPHA_BODY}`, 'utf8'))
    assert.throws(() => f.merge.body({ id: pendingId, name: 'deploy-alpha', side: 'archive' }), (error: unknown) => (error as { code?: string }).code === 'SKILL_NOT_FOUND')
    assert.throws(() => f.merge.body({ id: pendingId, name: 'ghost', side: 'live' }), (error: unknown) => (error as { code?: string }).code === 'SKILL_NOT_FOUND')
    assert.throws(() => f.merge.body({ id: pendingId, name: 'deploy-alpha', side: 'nope' as 'a' }), (error: unknown) => {
      const e = error as { code?: string; params?: { reason?: string; field?: string } }
      return e.code === 'PLAN_INVALID' && e.params?.reason === 'merge-bad-query' && e.params?.field === 'side'
    })
    // expire both proposals (TTL) -> rejected rows move to view.expired / rows(expired:true), names are gone (plan cleared)
    await new Promise((resolve) => setTimeout(resolve, 3100))
    for (const id of ids) {
      await assert.rejects(() => f.home.decide(id, 'approve', USER), (e: { code?: string }) => e.code === 'PROPOSAL_EXPIRED')
    }
    const view = f.merge.view()
    assert.deepEqual(view.counts, { verify: 0, pending: 0, fuse: 0, skipped: 0 })
    assert.equal(view.expired.length, 2)
    assert.equal(view.expired.every((row) => row.expired === true && row.reason === 'ttl_expired'), true)
    const expiredRows = f.merge.rows({ queue: 'pending', expired: true })
    assert.equal(expiredRows.expiredOnly, true)
    assert.equal(expiredRows.rows.length, 2)
    assert.equal(expiredRows.rows.every((row) => row.expired === true && row.names.length === 0 && row.target === ''), true, 'expired proposals have no stored plan; row is a typed placeholder')
    // approving an expired proposal is PROPOSAL_EXPIRED
    const expiredApprove = await f.merge.decision({ rowId: ids[0] as string, verb: 'approve', sessionId: SESSION })
    assert.deepEqual([expiredApprove.ok, expiredApprove.code], [false, 'PROPOSAL_EXPIRED'])
    assert.equal(f.home.read((reader) => reader.getProposal(ids[0] as string))?.reason, 'ttl_expired')
  } finally {
    await f.close()
  }
})

test('undo merge-into-existing: whole tx restores target/sources/support/markers, deletes archives, emits merge.undone; second undo is NOOP; edited target refuses with STALE', async () => {
  const f = await seedDeployScenario()
  try {
    const built = authoringPlan(f)
    const submitted = await f.merge.submit(built.plan)
    assert.equal(submitted.ok && !submitted.pending, true)
    const txId = submitted.ok && !submitted.pending ? submitted.txId : ''
    const mergedTarget = mergedDeployMd()
    assert.equal(f.skill.read('deploy-service'), mergedTarget)
    assert.equal(f.skill.readSupport('deploy-service', 'references/alpha-runbook.md'), ALPHA_RUNBOOK)
    assert.equal(f.skill.read('deploy-alpha'), null)
    // undo as operator
    const undone = await f.merge.undo({ txId, actor: USER, reason: 'test undo' })
    assert.equal(undone.ok, true)
    assert.equal(undone.undoOf, txId)
    assert.match(undone.txId ?? '', /^tx_/)
    // target restored byte-exactly; new target support removed; pre-existing target support kept; sources restored with support+markers
    assert.equal(f.skill.read('deploy-service'), `---\nname: deploy-service\ndescription: "skill deploy-service"\n---\n\n# deploy-service\n\n## Overview\n\nUmbrella for deploying and rolling back services.\n\n## Target-only: rollout freeze\n\nNever deploy on Fridays without an approved change ticket.\n\n## Rollback\n\nSee references/rollback.md.\n`)
    assert.equal(f.skill.readSupport('deploy-service', 'references/alpha-runbook.md'), null)
    assert.equal(f.skill.readSupport('deploy-service', 'references/beta-runbook.md'), null)
    assert.equal(f.skill.readSupport('deploy-service', 'references/rollback.md'), '# Rollback\n\nrun docker compose down\n')
    assert.equal(f.skill.readSupport('deploy-service', 'references/deploy-common.md'), '# Deploy common\n\nshared release steps\n')
    for (const [source, body, runbook] of [['deploy-alpha', ALPHA_BODY, ALPHA_RUNBOOK], ['deploy-beta', BETA_BODY, BETA_RUNBOOK]] as const) {
      assert.equal(f.skill.read(source), `---\nname: ${source}\ndescription: "skill ${source}"\n---\n\n# ${source}\n\n${body}`)
      assert.equal(f.skill.readSupport(source, 'references/deploy-common.md'), '# Deploy common\n\nshared release steps\n')
      const runbookPath = source === 'deploy-alpha' ? 'references/alpha-runbook.md' : 'references/beta-runbook.md'
      assert.equal(f.skill.readSupport(source, runbookPath), runbook)
      assert.equal(f.home.read((reader) => reader.listPaths({ prefix: `markers/${source}/`, kind: 'marker' }).length), 1, 'managed marker restored')
      assert.equal(f.home.read((reader) => reader.listPaths({ kind: 'archive', skillId: source }).length), 0, 'archive rows removed')
    }
    assert.equal(f.home.read((reader) => reader.listPaths({ kind: 'archive', includeDeleted: true }).length) > 0, true, 'undo deletes archive rows (soft-deleted bounds remain)')
    // undo tx + merge.undone event
    const undoRow = f.home.read((reader) => reader.getTx(undone.txId as string))
    assert.equal(undoRow?.kind, 'undo')
    assert.equal(undoRow?.undoOf, txId)
    const undoneEvent = f.home.read((reader) => reader.listEvents({ types: ['merge.undone'], limit: 10 }))[0]
    assert.deepEqual(undoneEvent?.payload, { targetTxId: txId, targetRunId: null })
    // history: merged then undone (newest first)
    const history = f.merge.history()
    assert.deepEqual(history.items.map((item) => item.kind), ['undone', 'merged'])
    assert.equal(history.items.every((item) => item.name === 'deploy-service'), true)
    // second undo of the same merge tx is a NOOP (already at before)
    const again = await f.merge.undo({ txId, actor: USER })
    assert.deepEqual([again.ok, again.code], [false, 'NOOP'])
    // unknown tx is TX_NOT_FOUND; undo --run with the tx id works via the fallback
    const unknown = await f.merge.undo({ txId: 'tx_missing', actor: USER })
    assert.deepEqual([unknown.ok, unknown.code], [false, 'TX_NOT_FOUND'])
  } finally {
    await f.close()
  }
})

test('undo refuses a target edited after the merge (STALE) and undo by runId/tx fallback works; create-umbrella undo removes the created target', async () => {
  const f = await seedDeployScenario()
  try {
    const built = authoringPlan(f)
    const submitted = await f.merge.submit(built.plan)
    const txId = submitted.ok && !submitted.pending ? submitted.txId : ''
    // edit the merged target after the merge -> undo preflight refuses
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'update', name: 'deploy-service', content: mergedDeployMd().replace('Merged deploy umbrella', 'Merged deploy umbrella v2') } })
    const edited = await f.merge.undo({ txId, actor: USER })
    assert.equal(edited.ok, false)
    assert.equal(edited.code, 'STALE')
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.undone'], limit: 10 })).length, 0)
    assert.equal(f.skill.read('deploy-service')?.includes('v2'), true)
    // undo by runId when the id names the merge tx directly (fallback)
    const byRun = await f.merge.undo({ runId: txId, actor: USER })
    // still STALE because the target remains edited
    assert.equal(byRun.code, 'STALE')
  } finally {
    await f.close()
  }
  // fresh fixture: create-umbrella undo removes the new target and restores both sources
  const f2 = await seedDeployScenario()
  try {
    const mergedMd = `---\nname: deploy-family\ndescription: "merged family"\n---\n\n# deploy-family\n\n## Overview\n\nMerged family.\n\n## Steps\n\n1. Build alpha.\n2. Build beta.\n`
    const built = f2.merge.planMerge({
      actor: USER,
      origin: 'command',
      decision: decisionOf({ mode: 'create-umbrella', target: 'deploy-family', pair: PAIR }),
      pair: PAIR,
      authoring: authoringOf(mergedMd),
    })
    assert.equal(built.ok, true)
    if (!built.ok) return
    const submitted = await f2.merge.submit(built.plan)
    assert.equal(submitted.ok && !submitted.pending, true)
    const txId = submitted.ok && !submitted.pending ? submitted.txId : ''
    assert.equal(f2.skill.read('deploy-family'), mergedMd)
    const undone = await f2.merge.undo({ runId: txId, actor: USER })
    assert.equal(undone.ok, true)
    assert.equal(f2.skill.read('deploy-family'), null, 'created umbrella target is removed by undo')
    assert.equal(f2.skill.read('deploy-alpha') !== null, true)
    assert.equal(f2.skill.read('deploy-beta') !== null, true)
    assert.equal(f2.home.read((reader) => reader.listPaths({ kind: 'archive' }).length), 0)
    const history = f2.merge.history()
    assert.deepEqual(history.items.map((item) => item.kind), ['undone', 'merged'])
  } finally {
    await f2.close()
  }
  void seedWrite
  void textOf
  void BETA_BODY
  void BETA_RUNBOOK
})

test('WP8 merge apply and approval persist authoring runId so undo --run resolves the real run', async () => {
  const withRun = (plan: ReturnType<typeof authoringPlan>['plan'], runId: string) => ({
    ...plan,
    meta: { ...plan.meta, merge: { ...(plan.meta?.merge as Record<string, unknown>), runId } },
  })
  const f = await seedDeployScenario()
  try {
    const runId = 'run_author_direct_001'
    const plan = withRun(authoringPlan(f).plan, runId)
    const submitted = await f.merge.submit(plan)
    assert.equal(submitted.ok, true)
    assert.equal(submitted.ok && submitted.pending, false)
    assert.equal(f.home.read((reader) => reader.listTx({ runId, limit: 10 })).length, 1)
    const undone = await f.merge.undo({ runId, actor: USER })
    assert.equal(undone.ok, true)
  } finally { await f.close() }
  const f2 = await seedDeployScenario()
  try {
    const runId = 'run_author_staged_002'
    const plan = withRun(authoringPlan(f2).plan, runId)
    const proposed = await f2.home.propose(plan)
    assert.equal(proposed.status, 'pending')
    const decided = await f2.home.decide(proposed.proposalId, 'approve', USER)
    assert.equal(decided.status, 'applied')
    assert.equal(f2.home.read((reader) => reader.listTx({ runId, limit: 10 })).length, 1)
  } finally { await f2.close() }
})
