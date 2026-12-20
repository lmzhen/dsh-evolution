import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMergeCommand } from '../../src/domain/merge/commands.ts'
import { MODEL_READ, authoringOf, decisionOf } from './fixture.ts'
import { MERGED_RUNBOOKS, PAIR, mergedDeployMd, seedDeployScenario } from './scenario.ts'

const USER = { type: 'user' as const, id: 'operator-1' }
const AGENT = { agent: { session: { id: 'sess-1' } } }

test('merge command parser: prefixes, verbs, positionals and flags', () => {
  assert.deepEqual(parseMergeCommand('merge scan'), { verb: 'scan', positionals: [], flags: {}, raw: 'merge scan' })
  assert.deepEqual(parseMergeCommand('/evolution merge scan').verb, 'scan')
  assert.deepEqual(parseMergeCommand('evolution merge pending --expired').flags, { expired: true })
  assert.equal(parseMergeCommand('merge pending --expired').verb, 'pending')
  assert.deepEqual(parseMergeCommand('merge pair --force deploy-alpha deploy-beta'), { verb: 'pair', positionals: ['deploy-alpha', 'deploy-beta'], flags: { force: true }, raw: 'merge pair --force deploy-alpha deploy-beta' })
  assert.deepEqual(parseMergeCommand('merge pair a b --target merged --mode create-umbrella'), { verb: 'pair', positionals: ['a', 'b'], flags: { target: 'merged', mode: 'create-umbrella' }, raw: 'merge pair a b --target merged --mode create-umbrella' })
  const undo = parseMergeCommand('merge undo --run run_1 deploy-service')
  assert.deepEqual([undo.verb, undo.positionals, undo.flags], ['undo', ['deploy-service'], { run: 'run_1' }])
  const clear = parseMergeCommand('merge resume --retry --clear mr_1')
  assert.deepEqual([clear.verb, clear.positionals, clear.flags], ['resume', [], { retry: true, clear: 'mr_1' }])
  const retry = parseMergeCommand('merge candidates --retry mr_2')
  assert.deepEqual([retry.verb, retry.flags], ['candidates', { retry: 'mr_2' }])
  assert.deepEqual(parseMergeCommand('merge candidates --retry').flags, { retry: true })
  assert.deepEqual(parseMergeCommand('merge skipped --restore mr_3').flags, { restore: 'mr_3' })
  assert.deepEqual(parseMergeCommand('merge pending --limit=5').flags, { limit: '5' })
  assert.equal(parseMergeCommand('merge').verb, null)
  assert.equal(parseMergeCommand('   ').verb, null)
  assert.deepEqual(parseMergeCommand('merge unknown --x').positionals, [])
})

test('run(): scan/candidates print deterministic candidates and honestly report NEEDS_LIVE_SESSION authoring', async () => {
  const f = await seedDeployScenario()
  try {
    const scan = await f.merge.run('merge scan')
    assert.match(scan, /确定性预筛候选 2 对/)
    assert.equal(scan.includes('deploy-alpha + deploy-service'), true)
    assert.equal(scan.includes('deploy-beta + deploy-service'), true)
    assert.equal(scan.includes('NEEDS_LIVE_SESSION'), true)
    assert.equal(scan.includes('不伪造'), true)
    assert.equal(scan.includes('merge.applied'), false)
    const candidates = await f.merge.run('/evolution merge candidates')
    assert.match(candidates, /候选 2 对/)
    const retry = await f.merge.run('merge candidates --retry mr_1qyd9o0')
    assert.match(retry, /候选 2 对/)
    // no author port -> pair needs a live session and does not create a stage/row
    const pairNoSession = await f.merge.run('merge pair deploy-alpha deploy-beta')
    assert.equal(pairNoSession.includes('SESSION_REQUIRED'), true)
    const pair = await f.merge.run('merge pair deploy-alpha deploy-beta', AGENT)
    assert.equal(pair.includes('NEEDS_LIVE_SESSION'), true)
    assert.equal(f.skill.read('deploy-alpha') !== null, true)
    assert.equal(f.merge.view().counts.pending, 0)
  } finally {
    await f.close()
  }
})

test('run(): pending/status/report/doctor/runs/skipped/reconcile/help/unknown verbs over pending merge proposals', async () => {
  const f = await seedDeployScenario({ 'merge.mergeApproval': true })
  try {
    const built = f.merge.planMerge({ actor: USER, origin: 'command', decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), pair: PAIR, authoring: authoringOf(mergedDeployMd(), [...MERGED_RUNBOOKS]) })
    assert.equal(built.ok, true)
    if (!built.ok) return
    const submitted = await f.merge.submit(built.plan)
    assert.equal(submitted.ok && submitted.pending, true)
    const id = submitted.ok && submitted.pending ? submitted.proposalId : ''
    const pending = await f.merge.run('merge pending')
    assert.equal(pending.includes(id), true)
    assert.equal(pending.includes('deploy-alpha + deploy-beta'), true)
    assert.equal(pending.includes('→ deploy-service (merge-into-existing)'), true)
    assert.match(pending, /1 条/)
    const expiredPending = await f.merge.run('merge pending --expired')
    assert.match(expiredPending, /无过期合并计划/)
    const status = await f.merge.run('merge status')
    assert.match(status, /pending=1/)
    assert.equal(status.includes(id), true)
    const statusRow = await f.merge.run(`merge status ${id}`)
    assert.equal(statusRow.includes('pair: deploy-alpha + deploy-beta → deploy-service'), true)
    assert.equal(statusRow.includes('summary:'), true)
    assert.match(await f.merge.run('merge status prop_missing'), /未找到待批行 prop_missing/)
    const report = await f.merge.run('merge report')
    assert.equal(report.includes('不写独立报告文件'), true)
    const reportRow = await f.merge.run(`merge report ${id}`)
    assert.equal(reportRow.includes('deploy-alpha + deploy-beta'), true)
    const doctor = await f.merge.run('merge doctor')
    assert.match(doctor, /pending=1/)
    assert.equal(doctor.includes('deterministic'), true)
    assert.equal(doctor.includes('NEEDS_LIVE_SESSION'), true)
    assert.equal(doctor.includes('mergeApproval=true'), true)
    assert.match(await f.merge.run('merge runs'), /无 pair\/run 账本/)
    assert.match(await f.merge.run('merge skipped'), /无 skipped 账本/)
    assert.match(await f.merge.run('merge skipped --restore mr_x'), /无可恢复项/)
    assert.match(await f.merge.run('merge reconcile'), /无需清理/)
    assert.match(await f.merge.run('merge resume'), /不保留暂存树\/unit journal/)
    assert.match(await f.merge.run('merge help'), /scan \| pair \| status/)
    assert.match(await f.merge.run(''), /merge 子命令/)
    assert.match(await f.merge.run('merge bogus'), /未知子命令 bogus/)
  } finally {
    await f.close()
  }
})

test('run(): approve/reject require a session; approve applies and undo --run rolls the tx back; reject/discard/cancel/resume --clear cancel pending plans', async () => {
  const f = await seedDeployScenario({ 'merge.mergeApproval': true })
  try {
    const plan1 = f.merge.planMerge({ actor: USER, origin: 'command', decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), pair: PAIR, authoring: authoringOf(mergedDeployMd(), [...MERGED_RUNBOOKS]) })
    assert.equal(plan1.ok, true)
    if (!plan1.ok) return
    const s1 = await f.merge.submit(plan1.plan)
    const id1 = s1.ok && s1.pending ? s1.proposalId : ''
    // approve/reject without a session are refused as text (no throw, no state change)
    assert.equal((await f.merge.run(`merge approve ${id1}`)).includes('SESSION_REQUIRED'), true)
    assert.match(await f.merge.run(`merge reject ${id1}`), /SESSION_REQUIRED/)
    assert.equal(f.home.read((reader) => reader.getProposal(id1))?.status, 'pending')
    assert.match(await f.merge.run('merge approve'), /缺少 rowId/)
    // approve with a session applies the plan
    const approved = await f.merge.run(`merge approve ${id1}`, AGENT)
    assert.match(approved, /已应用/)
    assert.equal(f.skill.read('deploy-service'), mergedDeployMd())
    assert.equal(f.skill.read('deploy-alpha'), null)
    // undo by --run <txId>: whole-tx undo restores target/sources
    const mergeTx = f.home.read((reader) => reader.listTx({ class: 'A', kind: 'merge', limit: 10 }))[0]
    assert.ok(mergeTx)
    const undoText = await f.merge.run(`merge undo --run ${mergeTx.txId}`, AGENT)
    assert.match(undoText, /已撤销合并事务/)
    assert.equal(f.skill.read('deploy-alpha') !== null, true)
    assert.equal(f.skill.read('deploy-service')?.includes('Target-only'), true)
    assert.equal(f.skill.read('deploy-service'), `---\nname: deploy-service\ndescription: "skill deploy-service"\n---\n\n# deploy-service\n\n## Overview\n\nUmbrella for deploying and rolling back services.\n\n## Target-only: rollout freeze\n\nNever deploy on Fridays without an approved change ticket.\n\n## Rollback\n\nSee references/rollback.md.\n`)
    assert.match(await f.merge.run('merge undo'), /缺少 --run/)
    // second pending plan -> reject
    const plan2 = f.merge.planMerge({ actor: USER, origin: 'command', decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), pair: PAIR, authoring: authoringOf(mergedDeployMd(), [...MERGED_RUNBOOKS]) })
    assert.equal(plan2.ok, true)
    if (!plan2.ok) return
    const s2 = await f.merge.submit(plan2.plan)
    const id2 = s2.ok && s2.pending ? s2.proposalId : ''
    const rejected = await f.merge.run(`merge reject ${id2}`, AGENT)
    assert.match(rejected, /已拒绝/)
    assert.equal(f.home.read((reader) => reader.getProposal(id2))?.status, 'rejected')
    assert.equal(f.skill.read('deploy-alpha') !== null, true)
    // third pending plan -> discard <id>
    const plan3 = f.merge.planMerge({ actor: USER, origin: 'command', decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), pair: PAIR, authoring: authoringOf(mergedDeployMd(), [...MERGED_RUNBOOKS]) })
    assert.equal(plan3.ok, true)
    if (!plan3.ok) return
    const s3 = await f.merge.submit(plan3.plan)
    const id3 = s3.ok && s3.pending ? s3.proposalId : ''
    assert.match(await f.merge.run(`merge discard ${id3}`), /已取消/)
    assert.equal(f.home.read((reader) => reader.getProposal(id3))?.status, 'cancelled')
    // fourth + fifth pending -> resume --clear one, cancel (all) the rest
    const plan4 = f.merge.planMerge({ actor: USER, origin: 'command', decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), pair: PAIR, authoring: authoringOf(mergedDeployMd(), [...MERGED_RUNBOOKS]) })
    assert.equal(plan4.ok, true)
    if (!plan4.ok) return
    const s4 = await f.merge.submit(plan4.plan)
    const id4 = s4.ok && s4.pending ? s4.proposalId : ''
    assert.match(await f.merge.run(`merge resume --clear ${id4}`), /已清除待批合并计划/)
    assert.equal(f.home.read((reader) => reader.getProposal(id4))?.status, 'cancelled')
    assert.equal(f.merge.view().counts.pending, 0)
    assert.match(await f.merge.run('merge cancel'), /无待批合并计划可取消/)
    assert.equal((await f.merge.run('merge discard')).includes('merge discard <rowId>'), true)
  } finally {
    await f.close()
  }
})

test('run(): pending --expired lists TTL-expired proposals; cancel without id cancels all pending plans', async () => {
  const f = await seedDeployScenario({ 'merge.mergeApproval': true, 'evolution-approval.pendingTtlMs': 3000 })
  try {
    const plan = f.merge.planMerge({ actor: USER, origin: 'command', decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), pair: PAIR, authoring: authoringOf(mergedDeployMd(), [...MERGED_RUNBOOKS]) })
    assert.equal(plan.ok, true)
    if (!plan.ok) return
    const s1 = await f.merge.submit(plan.plan)
    const s2 = await f.merge.submit(plan.plan)
    assert.equal(s1.ok && s1.pending && s2.ok && s2.pending, true)
    assert.equal(f.merge.view().counts.pending, 2)
    const cancelled = await f.merge.run('merge cancel')
    assert.match(cancelled, /已取消 2 条待批合并计划/)
    assert.equal(cancelled.includes('仍有待批计划'), false)
    assert.equal(f.merge.view().counts.pending, 0)
    // one more pending then expire it via decide's TTL check
    const s3 = await f.merge.submit(plan.plan)
    assert.equal(s3.ok && s3.pending, true)
    const pendingNow = f.home.read((reader) => reader.listProposals({ status: 'pending' }))
    assert.equal(pendingNow.length, 1)
    await new Promise((resolve) => setTimeout(resolve, 3100))
    await assert.rejects(() => f.home.decide(pendingNow[0]!.proposalId, 'approve', USER), (e: { code?: string }) => e.code === 'PROPOSAL_EXPIRED')
    const expiredText = await f.merge.run('merge pending --expired')
    assert.match(expiredText, /1 条/)
    assert.equal(expiredText.includes('[expired]'), true)
    assert.equal(f.merge.rows({ queue: 'pending' }).rows.length, 0)
  } finally {
    await f.close()
  }
})

test('run(): pair with a wired author port still refuses to fake a decision (no round1 model in the command path)', async () => {
  const f = await seedDeployScenario()
  try {
    // Even with no author port, pair is honest; with a session it reports NEEDS_LIVE_SESSION and creates nothing.
    const text = await f.merge.run('merge pair deploy-alpha deploy-beta', AGENT)
    assert.equal(text.includes('NEEDS_LIVE_SESSION'), true)
    assert.equal(text.includes('未创建暂存/行'), true)
    const status = f.merge.status()
    assert.equal(status.authoring.available, false)
    const authoring = await f.merge.runAuthoring({ actor: MODEL_READ, origin: 'foreground', pair: PAIR, decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), childId: 'c' })
    assert.equal(!authoring.ok ? authoring.code : null, 'NEEDS_LIVE_SESSION')
  } finally {
    await f.close()
  }
})
