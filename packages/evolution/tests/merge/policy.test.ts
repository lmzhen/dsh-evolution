import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import type { TxPlan } from '../../src/kernel/plan.ts'
import { authoringOf, decisionOf, rejectsWith, seedWrite, skillMd, throwsWith } from './fixture.ts'
import {
  ALPHA_BODY,
  ALPHA_RUNBOOK,
  BETA_RUNBOOK,
  MERGED_RUNBOOKS,
  PAIR,
  TARGET_BODY,
  mergedDeployBody,
  mergedDeployMd,
  rawApply,
  seedDeployScenario,
  textOf,
} from './scenario.ts'

const USER = { type: 'user' as const, id: 'operator-1' }

function planInput(target = 'deploy-service', mode: 'merge-into-existing' | 'create-umbrella' = 'merge-into-existing', pair = PAIR) {
  return {
    actor: USER,
    origin: 'command' as const,
    decision: decisionOf({ mode, target, pair }),
    pair,
    authoring: authoringOf(mode === 'create-umbrella' ? mergedSkillMdFor(target) : mergedDeployMd(), mode === 'create-umbrella' ? [...MERGED_RUNBOOKS] : [...MERGED_RUNBOOKS]),
  }
}

function mergedSkillMdFor(name: string): string {
  return `---\nname: ${name}\ndescription: "merged family"\n---\n\n# ${name}\n\n## Overview\n\nMerged family.\n\n## Steps\n\n1. Build alpha.\n2. Build beta.\n`
}

function clonePlan(plan: TxPlan): TxPlan {
  return JSON.parse(JSON.stringify(plan)) as TxPlan
}

function forge(plan: TxPlan, mutate: (draft: TxPlan) => void): TxPlan {
  const draft = clonePlan(plan)
  mutate(draft)
  return validatePlanShape(draft)
}

test('builder target/content refusals: pinned/unmanaged/missing/taken/invalid targets and keep are typed results (no writes)', async () => {
  const f = await seedDeployScenario()
  try {
    // pinned target
    await seedWrite(f, 'markers/deploy-service/.pinned', '')
    const pinned = f.merge.planMerge(planInput())
    assert.equal(pinned.ok, false)
    assert.equal(!pinned.ok ? pinned.code : null, 'TARGET_PROTECTED')
    assert.equal(!pinned.ok ? pinned.reason : null, 'pinned')
    // unmanaged target (user-created skill has no .hermes-managed marker)
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'create', name: 'umbrella-x', content: skillMd('umbrella-x', '## x\n\nbody') } })
    const unmanaged = f.merge.planMerge(planInput('umbrella-x'))
    assert.equal(!unmanaged.ok ? unmanaged.code : null, 'TARGET_NOT_MANAGED')
    // missing target for merge-into-existing
    const missing = f.merge.planMerge(planInput('ghost-target'))
    assert.equal(!missing.ok ? missing.code : null, 'TARGET_MISSING')
    // create-umbrella over an existing (unprotected) target -> TARGET_TAKEN (no silent -v2)
    const taken = f.merge.planMerge({ ...planInput('deploy-alpha', 'create-umbrella'), authoring: authoringOf(mergedSkillMdFor('deploy-alpha')) })
    assert.equal(!taken.ok ? taken.code : null, 'TARGET_TAKEN')
    assert.equal(!taken.ok ? taken.target : null, 'deploy-alpha')
    // create-umbrella over a configured protected name -> TARGET_PROTECTED (fail closed)
    await seedWrite(f, 'markers/protected-new/.pinned', '')
    const protectedNew = f.merge.planMerge({ ...planInput('protected-new', 'create-umbrella'), authoring: authoringOf(mergedSkillMdFor('protected-new')) })
    assert.equal(!protectedNew.ok ? protectedNew.code : null, 'TARGET_PROTECTED')
    // invalid target name -> PLAN_INVALID {reason:'target-invalid'} (no TARGET_INVALID code)
    const badName = f.merge.planMerge({ ...planInput('Bad Name', 'create-umbrella'), authoring: authoringOf(mergedSkillMdFor('bad-name')) })
    assert.deepEqual([badName.ok, !badName.ok ? badName.code : null, !badName.ok ? badName.reason : null], [false, 'PLAN_INVALID', 'target-invalid'])
    // keep -> KEEP refusal
    const keep = f.merge.planMerge({
      actor: USER,
      origin: 'command',
      decision: { shouldMerge: false, mode: 'keep', target: 'deploy-service', sources: ['deploy-alpha', 'deploy-beta'], rationale: 'no' },
      pair: PAIR,
      authoring: authoringOf(mergedDeployMd()),
    })
    assert.deepEqual([keep.ok, !keep.ok ? keep.code : null], [false, 'KEEP'])
    // nothing was written by any refusal
    assert.equal(f.merge.history().items.length, 0)
    assert.notEqual(f.skill.read('deploy-alpha'), null)
  } finally {
    await f.close()
  }
})

test('builder source protection: pinned/bundled/unmanaged sources are refused with PROTECTED before any plan exists', async () => {
  const f = await seedDeployScenario()
  try {
    await seedWrite(f, 'markers/deploy-alpha/.pinned', '')
    const pinned = throwsWith(() => f.merge.planMerge(planInput()), 'PROTECTED')
    assert.equal(pinned.params.skillId, 'deploy-alpha')
    assert.equal(pinned.params.reason, 'pinned')
    assert.equal(pinned.params.action, 'merge')
    // bundled source
    const f2 = await seedDeployScenario()
    try {
      await seedWrite(f2, 'markers/deploy-beta/.bundled', '')
      const bundled = throwsWith(() => f2.merge.planMerge(planInput()), 'PROTECTED')
      assert.equal(bundled.params.skillId, 'deploy-beta')
      assert.equal(bundled.params.reason, 'bundled')
      // user-created unmanaged source (paired with the clean deploy-alpha, not the bundled beta)
      await f2.writer.execute({ actor: USER, origin: 'command', args: { action: 'create', name: 'loose-skill', content: skillMd('loose-skill', '## loose\n\nbody') } })
      const unmanaged = throwsWith(() => f2.merge.planMerge(planInput('deploy-service', 'merge-into-existing', { a: 'loose-skill', b: 'deploy-alpha' })), 'PROTECTED')
      assert.equal(unmanaged.params.skillId, 'loose-skill')
      assert.equal(unmanaged.params.reason, 'not-managed')
    } finally {
      await f2.close()
    }
  } finally {
    await f.close()
  }
})

test('handler re-validates target policy on commit: pinned target after plan -> TARGET_PROTECTED; target created after create-umbrella plan -> TARGET_TAKEN', async () => {
  const f = await seedDeployScenario()
  try {
    const built = f.merge.planMerge(planInput())
    assert.equal(built.ok, true)
    if (!built.ok) return
    await seedWrite(f, 'markers/deploy-service/.pinned', '')
    const pinned = await rejectsWith(() => f.merge.apply(built.plan), 'TARGET_PROTECTED')
    assert.equal(pinned.params.target, 'deploy-service')
    assert.equal(pinned.params.reason, 'pinned')
    assert.equal(f.skill.read('deploy-alpha'), f.skill.read('deploy-alpha'))
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 })).length, 0)
    // create-umbrella: target appears between plan and apply -> TARGET_TAKEN (plan phase of home.apply)
    const createBuilt = f.merge.planMerge({ ...planInput('deploy-family', 'create-umbrella'), authoring: authoringOf(mergedSkillMdFor('deploy-family')) })
    assert.equal(createBuilt.ok, true)
    if (!createBuilt.ok) return
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'create', name: 'deploy-family', content: skillMd('deploy-family', '## x\n\nbody') } })
    const taken = await rejectsWith(() => f.merge.apply(createBuilt.plan), 'TARGET_TAKEN')
    assert.equal(taken.params.target, 'deploy-family')
    assert.equal(f.skill.read('deploy-alpha') !== null && f.skill.read('deploy-beta') !== null, true)
    assert.notEqual(f.skill.read('deploy-family'), mergedSkillMdFor('deploy-family'))
  } finally {
    await f.close()
  }
})

test('handler target policy: target archived after plan -> TARGET_MISSING (plan phase); nothing written', async () => {
  const f = await seedDeployScenario()
  try {
    const built = f.merge.planMerge(planInput())
    assert.equal(built.ok, true)
    if (!built.ok) return
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'delete', name: 'deploy-service', summary: 'archive target after plan' } })
    assert.equal(f.skill.read('deploy-service'), null)
    const missing = await rejectsWith(() => f.merge.apply(built.plan), 'TARGET_MISSING')
    assert.equal(missing.params.target, 'deploy-service')
    assert.equal(f.skill.read('deploy-alpha') !== null, true)
    assert.equal(f.skill.read('deploy-beta') !== null, true)
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 })).length, 0)
    assert.equal(f.merge.history().items.length, 0)
  } finally {
    await f.close()
  }
})

test('handler CAS: target changed, source changed and archive directory occupied after plan all fail with STALE and write nothing', async () => {
  const f = await seedDeployScenario()
  try {
    // target changed after plan
    const built = f.merge.planMerge(planInput())
    assert.equal(built.ok, true)
    if (!built.ok) return
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'update', name: 'deploy-service', content: skillMd('deploy-service', '## Changed\n\nnew target body') } })
    const targetChanged = await rejectsWith(() => f.merge.apply(built.plan), 'STALE')
    assert.equal(targetChanged.params.reason, 'input-changed')
    assert.equal(f.skill.read('deploy-alpha') !== null, true)
    // revert the target, then change a source after plan
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'update', name: 'deploy-service', content: skillMd('deploy-service', TARGET_BODY) } })
    const built2 = f.merge.planMerge(planInput())
    assert.equal(built2.ok, true)
    if (!built2.ok) return
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'update', name: 'deploy-alpha', content: skillMd('deploy-alpha', `${ALPHA_BODY}\nChanged after plan.\n`) } })
    const sourceChanged = await rejectsWith(() => f.merge.apply(built2.plan), 'STALE')
    assert.equal(sourceChanged.params.reason, 'input-changed')
    // archive directory occupied after plan (out-of-band archive row at the planned dir)
    const built3 = f.merge.planMerge({ ...planInput(), actor: USER })
    assert.equal(built3.ok, true)
    if (!built3.ok) return
    const dir = built3.archiveDirs['deploy-alpha'] as string
    await rawApply(f, [{ path: `archive/${dir}/SKILL.md`, text: 'intruder', skillId: 'deploy-alpha' }])
    const collision = await rejectsWith(() => f.merge.apply(built3.plan), 'STALE')
    assert.equal(collision.params.reason, 'op-baseline')
    assert.equal(textOf(f, `archive/${dir}/SKILL.md`), 'intruder')
    assert.notEqual(f.skill.read('deploy-alpha'), null)
  } finally {
    await f.close()
  }
})

test('handler TARGET_CONTENT_LOST: a forged plan dropping target-only content is refused at apply and propose (even though inputs/CAS are current)', async () => {
  const f = await seedDeployScenario()
  try {
    const built = f.merge.planMerge(planInput())
    assert.equal(built.ok, true)
    if (!built.ok) return
    // Draft = valid normalized SKILL.md that drops the target-only section/paragraph.
    const lostText = `---\nname: deploy-service\ndescription: "Merged deploy umbrella"\n---\n\n# deploy-service\n\n## Overview\n\nUmbrella for deploying and rolling back services.\n\n## Merged steps\n\n- deploy-alpha: build alpha.\n- deploy-beta: build beta.\n`
    const lostHash = sha256Hex(lostText)
    const forged = forge(built.plan, (draft) => {
      const targetOp = draft.ops.find((op) => op.path === 'skills/deploy-service/SKILL.md')
      assert.ok(targetOp && targetOp.op === 'write')
      targetOp.content = { kind: 'skill', hash: lostHash, text: lostText }
      const meta = draft.meta?.merge as Record<string, unknown>
      meta.targetHash = lostHash
      for (const event of draft.events) {
        if (event.type === 'skill.changed' && event.payload.skillId === 'deploy-service') event.payload.hash = lostHash
        if (event.type === 'merge.applied') event.payload.targetHash = lostHash
      }
    })
    const lost = await rejectsWith(() => f.merge.apply(forged), 'TARGET_CONTENT_LOST')
    assert.equal(lost.params.target, 'deploy-service')
    assert.equal((lost.params.missing as string[]).some((entry) => entry.includes('Never deploy on Fridays')), true)
    // propose runs the same plan-phase validation and refuses before creating any proposal.
    const proposed = await rejectsWith(() => f.home.propose(forged), 'TARGET_CONTENT_LOST')
    assert.equal(proposed.code, 'TARGET_CONTENT_LOST')
    assert.equal(f.home.read((reader) => reader.listProposals({ kind: 'merge', limit: 10 })).length, 0)
    assert.equal(f.skill.read('deploy-service')?.includes('Never deploy on Fridays'), true)
    assert.notEqual(f.skill.read('deploy-alpha'), null)
  } finally {
    await f.close()
  }
})

test('handler rejections for forged plans: meta identity, events, support set/extra ops, non-normalized target, wrong target hash', async () => {
  const f = await seedDeployScenario()
  try {
    const built = f.merge.planMerge(planInput())
    assert.equal(built.ok, true)
    if (!built.ok) return
    // forged pairKey/rowId
    const badKey = forge(built.plan, (draft) => {
      const meta = draft.meta?.merge as Record<string, unknown>
      meta.pairKey = 'deploy-alpha\u0000deploy-service'
      meta.rowId = 'mr_1qyd9o0'
    })
    const keyError = await rejectsWith(() => f.merge.apply(badKey), 'PLAN_INVALID')
    assert.equal(keyError.params.reason, 'merge-pair-key')
    // forged events: drop the source-archived event
    const badEvents = forge(built.plan, (draft) => {
      draft.events = draft.events.filter((event) => !(event.type === 'skill.changed' && event.payload.skillId === 'deploy-beta'))
    })
    const eventError = await rejectsWith(() => f.merge.apply(badEvents), 'PLAN_INVALID')
    assert.equal(eventError.params.reason, 'merge-events-mismatch')
    // forged extra target support write not declared in meta.mergedSupport
    const extraSupport = forge(built.plan, (draft) => {
      const text = 'evil\n'
      draft.ops.push({
        op: 'write',
        path: 'skills/deploy-service/references/evil.md',
        pathKind: 'support',
        skillId: 'deploy-service',
        content: { kind: 'support', hash: sha256Hex(text), text },
        expectedBefore: null,
      })
      draft.preview.files.push({ path: 'skills/deploy-service/references/evil.md', kind: 'added' })
    })
    const extraError = await rejectsWith(() => f.merge.apply(extraSupport), 'PLAN_INVALID')
    assert.equal(extraError.params.reason, 'merge-support-extra')
    // forged: remove a source delete op
    const missingDelete = forge(built.plan, (draft) => {
      draft.ops = draft.ops.filter((op) => !(op.op === 'delete' && op.path === 'skills/deploy-beta/SKILL.md'))
    })
    const deleteError = await rejectsWith(() => f.merge.apply(missingDelete), 'PLAN_INVALID')
    assert.ok(deletedReasonIs(deleteError.params.reason), `unexpected reason ${String(deleteError.params.reason)}`)
    // forged: non-normalized target content (extra blank line) with consistent hashes
    const rawText = `${mergedDeployMd()}\n\n`
    const rawHash = sha256Hex(rawText)
    const nonNormalized = forge(built.plan, (draft) => {
      const targetOp = draft.ops.find((op) => op.path === 'skills/deploy-service/SKILL.md')
      assert.ok(targetOp && targetOp.op === 'write')
      targetOp.content = { kind: 'skill', hash: rawHash, text: rawText }
      const meta = draft.meta?.merge as Record<string, unknown>
      meta.targetHash = rawHash
      for (const event of draft.events) {
        if (event.type === 'skill.changed' && event.payload.skillId === 'deploy-service') event.payload.hash = rawHash
        if (event.type === 'merge.applied') event.payload.targetHash = rawHash
      }
    })
    const normalizationError = await rejectsWith(() => f.merge.apply(nonNormalized), 'PLAN_INVALID')
    assert.equal(normalizationError.params.reason, 'skill-content-not-normalized')
    // forged: target hash in meta disagrees with the target write content
    const wrongHash = forge(built.plan, (draft) => {
      const meta = draft.meta?.merge as Record<string, unknown>
      meta.targetHash = sha256Hex('some other text')
    })
    const hashError = await rejectsWith(() => f.merge.apply(wrongHash), 'PLAN_INVALID')
    assert.equal(hashError.params.reason, 'merge-target-hash')
    // forged: target write baseline disagrees with current target -> STALE target-changed
    const wrongBaseline = forge(built.plan, (draft) => {
      const targetOp = draft.ops.find((op) => op.path === 'skills/deploy-service/SKILL.md')
      assert.ok(targetOp && targetOp.op === 'write')
      targetOp.expectedBefore = sha256Hex('not the current target')
    })
    const baselineError = await rejectsWith(() => f.merge.apply(wrongBaseline), 'STALE')
    assert.equal(baselineError.params.reason, 'target-changed')
    // nothing committed by any forged attempt
    assert.equal(f.skill.read('deploy-alpha'), `---\nname: deploy-alpha\ndescription: "skill deploy-alpha"\n---\n\n# deploy-alpha\n\n${ALPHA_BODY}`)
    assert.equal(f.merge.history().items.length, 0)
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 })).length, 0)
  } finally {
    await f.close()
  }
})

function deletedReasonIs(reason: unknown): boolean {
  return reason === 'ops-mismatch' || reason === 'merge-target-ops' || reason === 'merge-source-delete-missing'
}

test('handler CAS covers support file baselines (MG-04 family): target support or source support changed after plan -> STALE', async () => {
  const f = await seedDeployScenario()
  try {
    // target support changed after plan
    const built = f.merge.planMerge(planInput())
    assert.equal(built.ok, true)
    if (!built.ok) return
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'write_file', name: 'deploy-service', file_path: 'references/rollback.md', file_content: '# Rollback\n\nchanged after plan\n' } })
    const targetSupportChanged = await rejectsWith(() => f.merge.apply(built.plan), 'STALE')
    assert.equal(targetSupportChanged.params.reason, 'input-changed')
    assert.equal(targetSupportChanged.params.resource, 'support:deploy-service:references/rollback.md')
    assert.equal(textOf(f, 'skills/deploy-service/references/rollback.md'), '# Rollback\n\nchanged after plan\n')
    assert.notEqual(f.skill.read('deploy-alpha'), null)
  } finally {
    await f.close()
  }
  const f2 = await seedDeployScenario()
  try {
    // source support changed after plan
    const built = f2.merge.planMerge(planInput())
    assert.equal(built.ok, true)
    if (!built.ok) return
    await f2.writer.execute({ actor: USER, origin: 'command', args: { action: 'write_file', name: 'deploy-alpha', file_path: 'references/alpha-runbook.md', file_content: '# Alpha runbook\n\nchanged after plan\n' } })
    const sourceSupportChanged = await rejectsWith(() => f2.merge.apply(built.plan), 'STALE')
    assert.equal(sourceSupportChanged.params.reason, 'input-changed')
    assert.equal(sourceSupportChanged.params.resource, 'support:deploy-alpha:references/alpha-runbook.md')
    assert.equal(textOf(f2, 'skills/deploy-alpha/references/alpha-runbook.md'), '# Alpha runbook\n\nchanged after plan\n')
    assert.equal(f2.skill.read('deploy-service')?.includes('Never deploy on Fridays'), true)
  } finally {
    await f2.close()
  }
})

test('proposal approval re-validation: a merge proposal whose create-umbrella target appeared is marked stale (STALE/TARGET_TAKEN), not applied', async () => {
  const f = await seedDeployScenario({ 'merge.mergeApproval': true })
  try {
    const built = f.merge.planMerge({ ...planInput('deploy-family', 'create-umbrella'), authoring: authoringOf(mergedSkillMdFor('deploy-family')) })
    assert.equal(built.ok, true)
    if (!built.ok) return
    assert.equal(built.plan.policy.requiresApproval, true)
    const submitted = await f.merge.submit(built.plan)
    assert.equal(submitted.ok && submitted.pending, true)
    const rowId = submitted.ok && submitted.pending ? submitted.proposalId : ''
    await f.writer.execute({ actor: USER, origin: 'command', args: { action: 'create', name: 'deploy-family', content: skillMd('deploy-family', '## intruder\n\nbody') } })
    const stale = await rejectsWith(() => f.home.decide(rowId, 'approve', USER), 'PROPOSAL_STALE')
    assert.equal(stale.params.code, 'STALE')
    assert.equal(stale.params.reason, 'TARGET_TAKEN')
    assert.equal(f.home.read((reader) => reader.getProposal(rowId))?.status, 'stale')
    assert.equal(f.skill.read('deploy-family'), `---\nname: deploy-family\ndescription: "skill deploy-family"\n---\n\n# deploy-family\n\n## intruder\n\nbody\n`)
    assert.notEqual(f.skill.read('deploy-alpha'), null)
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 })).length, 0)
    void ALPHA_RUNBOOK
    void BETA_RUNBOOK
    void mergedDeployBody
  } finally {
    await f.close()
  }
})
