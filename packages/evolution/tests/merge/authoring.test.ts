import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { evaluateMergeGolden, runMergeGolden } from '../bench/golden.ts'
import type { MergeAuthorPort, MergeAuthorRequest } from '../../src/domain/merge/service.ts'
import { MODEL_READ, ORACLE, authoringOf, decisionOf, loadOracleCorpus, makeMergeFixture, seedManagedSkill, seedWrite, skillMd } from './fixture.ts'
import type { MergeFixture } from './fixture.ts'
import { ALPHA_RUNBOOK, BETA_RUNBOOK, MERGED_RUNBOOKS, PAIR, mergedDeployMd, seedDeployScenario } from './scenario.ts'

const USER = { type: 'user' as const, id: 'operator-1' }

test('openStage collects A/B + existing target read-only body/support, renders the target-only prompt and records model read evidence', async () => {
  const f = await seedDeployScenario()
  try {
    const opened = f.merge.openStage({ actor: MODEL_READ, origin: 'foreground', pair: PAIR, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
    if (!opened.ok) return
    assert.match(opened.runId, /^run_merge_mr_/)
    assert.equal(opened.inputs.target.exists, true)
    assert.equal(opened.inputs.target.mode, 'merge-into-existing')
    assert.deepEqual(opened.inputs.sourceNames, ['deploy-alpha', 'deploy-beta', 'deploy-service'])
    assert.equal(opened.inputs.readOnly.target?.content.includes('Never deploy on Fridays'), true)
    assert.deepEqual(opened.inputs.readOnly.target?.support.map((file) => file.path), ['references/deploy-common.md', 'references/rollback.md'])
    assert.equal(opened.inputs.readOnly.a.support.length, 2)
    assert.equal(opened.inputs.readOnly.b.support.length, 2)
    assert.equal(opened.inputs.targetOnly.some((block) => block.text === '## Target-only: rollout freeze'), true)
    assert.equal(opened.prompt, opened.inputs.prompt)
    assert.equal(opened.prompt.includes('Never deploy on Fridays without an approved change ticket.'), true)
    assert.equal(opened.prompt.includes('Existing target: deploy-service'), true)
    assert.equal(opened.prompt.includes('Source A: deploy-alpha'), true)
    assert.equal(opened.prompt.includes('Source B: deploy-beta'), true)
    assert.equal(opened.prompt.includes('references/rollback.md'), true, 'target support content is part of the authoring inputs/prompt')
    assert.equal(opened.prompt.includes('merge_stage'), false)
    assert.equal(opened.prompt.includes('supportFiles'), true)
    assert.equal(opened.stage.target, 'deploy-service')
    assert.equal(opened.stage.targetExisted, true)
    assert.equal(opened.stage.pairKey, 'deploy-alpha\u0000deploy-beta')
    assert.equal(opened.stage.rowId, 'mr_0dhfr03')
    // read evidence recorded for the model author on all three skill resources
    for (const id of ['deploy-alpha', 'deploy-beta', 'deploy-service']) {
      assert.equal(f.home.evidence.get(MODEL_READ, `skill:${id}`)?.hash, sha256Hex(f.skill.read(id) as string))
    }
  } finally {
    await f.close()
  }
})

test('openStage modes: create-umbrella has no target input; target-in-pair keeps the target in sources; user actors mint no evidence', async () => {
  const f = await seedDeployScenario()
  try {
    const create = f.merge.openStage({ actor: USER, origin: 'command', pair: PAIR, target: 'deploy-family', mode: 'create-umbrella' })
    assert.equal(create.ok, true)
    if (!create.ok) return
    assert.equal(create.inputs.target.exists, false)
    assert.equal(create.inputs.readOnly.target, null)
    assert.deepEqual(create.inputs.sourceNames, ['deploy-alpha', 'deploy-beta'])
    assert.equal(create.inputs.targetOnly.length, 0)
    assert.equal(create.prompt.includes('The target is new'), true)
    assert.equal(create.prompt.includes('Existing target'), false)
    assert.equal(f.home.evidence.get(USER, 'skill:deploy-alpha'), null)
    const targetInPair = f.merge.openStage({ actor: USER, origin: 'command', pair: { a: 'deploy-service', b: 'deploy-alpha' }, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(targetInPair.ok, true)
    if (!targetInPair.ok) return
    assert.deepEqual(targetInPair.inputs.sourceNames, ['deploy-service', 'deploy-alpha'])
    assert.equal(targetInPair.inputs.readOnly.target?.name, 'deploy-service')
    assert.equal(targetInPair.inputs.readOnly.a.name, 'deploy-service')
    // target-only relative to deploy-alpha only: target has no "## Steps" heading, and alpha has no "## Rollback"
    assert.equal(targetInPair.inputs.targetOnly.some((block) => block.normalized === '## rollback'), true)
  } finally {
    await f.close()
  }
})

test('openStage refusals: target policy codes, invalid shape and missing skills are typed; no stage/evidence side effects on refusal', async () => {
  const f = await seedDeployScenario()
  try {
    const open = (input: Parameters<typeof f.merge.openStage>[0]) => f.merge.openStage(input)
    const ghost = open({ actor: USER, origin: 'command', pair: PAIR, target: 'ghost', mode: 'merge-into-existing' })
    assert.deepEqual([ghost.ok, !ghost.ok ? ghost.code : null], [false, 'TARGET_MISSING'])
    const taken = open({ actor: USER, origin: 'command', pair: PAIR, target: 'deploy-service', mode: 'create-umbrella' })
    assert.deepEqual([taken.ok, !taken.ok ? taken.code : null], [false, 'TARGET_TAKEN'])
    const invalid = open({ actor: USER, origin: 'command', pair: PAIR, target: 'Bad Name', mode: 'create-umbrella' })
    assert.deepEqual([invalid.ok, !invalid.ok ? invalid.code : null, !invalid.ok ? invalid.reason : null], [false, 'PLAN_INVALID', 'target-invalid'])
    const badPair = open({ actor: USER, origin: 'command', pair: { a: 'deploy-alpha', b: 'deploy-alpha' }, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.deepEqual([badPair.ok, !badPair.ok ? badPair.code : null, !badPair.ok ? badPair.reason : null], [false, 'PLAN_INVALID', 'pair-invalid'])
    assert.throws(() => open({ actor: USER, origin: 'command', pair: { a: 'missing-skill', b: 'deploy-beta' }, target: 'deploy-service', mode: 'merge-into-existing' }), (error: unknown) => (error as { code?: string }).code === 'SKILL_NOT_FOUND')
    await seedWrite(f, 'markers/deploy-service/.pinned', '')
    const pinned = open({ actor: USER, origin: 'command', pair: PAIR, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.deepEqual([pinned.ok, !pinned.ok ? pinned.code : null, !pinned.ok ? pinned.reason : null], [false, 'TARGET_PROTECTED', 'pinned'])
    assert.equal(f.home.evidence.get(MODEL_READ, 'skill:deploy-alpha'), null, 'no stage opened -> no read evidence minted')
    // custom runId must match the safe run id shape (target deploy-alpha is unpinned; target-in-pair)
    const badRunId = open({ actor: USER, origin: 'command', pair: { a: 'deploy-alpha', b: 'deploy-beta' }, target: 'deploy-alpha', mode: 'merge-into-existing', runId: 'bad run id' })
    assert.deepEqual([badRunId.ok, !badRunId.ok ? badRunId.reason : null], [false, 'run-id'])
    const custom = open({ actor: USER, origin: 'command', pair: { a: 'deploy-alpha', b: 'deploy-beta' }, target: 'deploy-alpha', mode: 'merge-into-existing', runId: 'run_custom_1' })
    assert.equal(custom.ok, true)
    if (custom.ok) assert.equal(custom.stage.runId, 'run_custom_1')
  } finally {
    await f.close()
  }
})

test('status/runAuthoring without a live-parent author: typed NEEDS_LIVE_SESSION, no fake screening/author, nothing written', async () => {
  const f = await seedDeployScenario()
  try {
    const status = f.merge.status()
    assert.equal(status.authoring.available, false)
    assert.equal(status.authoring.code, 'NEEDS_LIVE_SESSION')
    assert.equal(status.authoring.detail.includes('live parent'), true)
    assert.equal(status.screening.mode, 'deterministic')
    assert.deepEqual(status.screening.auxModel, { available: false, code: 'AUX_UNAVAILABLE' })
    assert.deepEqual(status.config, { approval: false, skippedTtlDays: 0, runTimeoutMinutes: 0, pairTimeoutMinutes: 15 })
    const result = await f.merge.runAuthoring({
      actor: MODEL_READ,
      origin: 'foreground',
      pair: PAIR,
      decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }),
      childId: 'child-1',
    })
    assert.equal(result.ok, false)
    assert.equal(!result.ok ? result.code : null, 'NEEDS_LIVE_SESSION')
    assert.equal(f.skill.read('deploy-alpha') !== null, true)
    assert.equal(f.merge.history().items.length, 0)
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 })).length, 0)
    assert.equal(f.home.evidence.get(MODEL_READ, 'skill:deploy-alpha'), null, 'no stage opened, no read evidence minted')
  } finally {
    await f.close()
  }
})

test('runAuthoring with a wired live-parent author port: Job output builds the plan', async () => {
  let seenRequest: MergeAuthorRequest | undefined
  let f: MergeFixture
  const author: MergeAuthorPort = {
    async author(request) {
      seenRequest = request
      return { ok: true, result: { skillMd: mergedDeployMd(), supportFiles: [...MERGED_RUNBOOKS] } }
    },
  }
  f = await makeMergeFixture({ author })
  // seed after construction (makeMergeFixture builds the fixture first)
  await seedManagedSkill(f, 'deploy-service', '## Overview\n\nUmbrella for deploying and rolling back services.\n\n## Target-only: rollout freeze\n\nNever deploy on Fridays without an approved change ticket.\n\n## Rollback\n\nSee references/rollback.md.\n', { 'references/deploy-common.md': '# Deploy common\n\nshared release steps\n', 'references/rollback.md': '# Rollback\n\nrun docker compose down\n' })
  await seedManagedSkill(f, 'deploy-alpha', 'Part of the deploy-service umbrella.\n\n## Steps\n\nBuild alpha and read references/deploy-common.md and references/alpha-runbook.md.\n', { 'references/deploy-common.md': '# Deploy common\n\nshared release steps\n', 'references/alpha-runbook.md': ALPHA_RUNBOOK })
  await seedManagedSkill(f, 'deploy-beta', 'Part of the deploy-service umbrella.\n\n## Steps\n\nBuild beta and read references/deploy-common.md and references/beta-runbook.md.\n', { 'references/deploy-common.md': '# Deploy common\n\nshared release steps\n', 'references/beta-runbook.md': BETA_RUNBOOK })
  try {
    assert.equal(f.merge.status().authoring.available, true)
    assert.equal(f.merge.status().authoring.code, null)
    const run = await f.merge.runAuthoring({
      actor: MODEL_READ,
      origin: 'foreground',
      pair: PAIR,
      decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, confidence: 0.7 }),
      childId: 'child-1',
    })
    assert.equal(run.ok, true)
    if (!run.ok) return
    assert.equal(seenRequest?.target, 'deploy-service')
    assert.equal(seenRequest?.targetExisted, true)
    assert.equal(seenRequest?.prompt.includes('Never deploy on Fridays'), true)
    assert.equal(run.plan.kind, 'merge')
    assert.equal(run.plan.policy.requiresApproval, false)
    const round = (run.plan.meta as { editRound?: { kind?: string; source?: string; runId?: string } } | undefined)?.editRound
    assert.equal(round?.kind, 'run')
    assert.equal(round?.source, 'merge')
    assert.match(round?.runId ?? '', /^run_/)
    // nothing written until submit; then the plan applies through the merge handler.
    assert.notEqual(f.skill.read('deploy-alpha'), null)
    const submitted = await f.merge.submit(run.plan)
    assert.equal(submitted.ok && !submitted.pending, true)
    const txId = submitted.ok && !submitted.pending ? submitted.txId : ''
    const tx = f.home.read((reader) => reader.getTx(txId))!
    assert.equal(tx.runId, round?.runId)
    assert.deepEqual(tx.editRound, { kind: 'run', source: 'merge' })
    const mergedVersion = f.history.versions({ skillId: 'deploy-service', chain: 'content', limit: 5 })[0]!
    assert.deepEqual(mergedVersion.provenance, { label: 'merge', group: `run:${round?.runId}` })
    assert.equal(f.skill.read('deploy-service'), mergedDeployMd())
    assert.equal(f.skill.read('deploy-alpha'), null)
    assert.equal(f.home.evidence.get(MODEL_READ, 'skill:deploy-service')?.hash, sha256Hex(mergedDeployMd()))
  } finally {
    await f.close()
  }
})

test('runAuthoring port failure and refusal: author failure is returned typed; target policy refusal happens before opening', async () => {
  const author: MergeAuthorPort = {
    async author() {
      return { ok: false, code: 'AUTHOR_FAILED', message: 'model turn failed' }
    },
  }
  const f = await makeMergeFixture({ author })
  try {
    await seedManagedSkill(f, 'deploy-alpha', '## Steps\n\nBuild alpha.\n')
    await seedManagedSkill(f, 'deploy-beta', '## Steps\n\nBuild beta.\n')
    const pair = { a: 'deploy-alpha', b: 'deploy-beta' }
    // merge-into-existing with a missing target is refused before the author is invoked
    const missing = await f.merge.runAuthoring({ actor: MODEL_READ, origin: 'foreground', pair, decision: decisionOf({ mode: 'merge-into-existing', target: 'ghost', pair }), childId: 'child-1' })
    assert.deepEqual([missing.ok, !missing.ok ? missing.code : null], [false, 'TARGET_MISSING'])
    // author failure: typed code propagated, child unbound, stage discarded, nothing written
    const failed = await f.merge.runAuthoring({ actor: MODEL_READ, origin: 'foreground', pair, decision: decisionOf({ mode: 'create-umbrella', target: 'deploy-family', pair }), childId: 'child-1' })
    assert.deepEqual([failed.ok, !failed.ok ? failed.code : null], [false, 'AUTHOR_FAILED'])
    assert.equal(f.skill.read('deploy-alpha') !== null, true)
    assert.equal(f.skill.read('deploy-family'), null)
  } finally {
    await f.close()
  }
})

test('candidates() over the real DB projection: 19 seeded skills -> 9 golden candidates / 171 pairs; pinned deploy-alpha is excluded by admission only', async () => {
  const f = await makeMergeFixture()
  try {
    const corpus = loadOracleCorpus()
    for (const skill of corpus.skills) {
      const dir = join(ORACLE, 'fixtures', 'merge', 'skills', skill.name)
      await f.writer.execute({ actor: { type: 'agent', id: 'seed:corpus' }, origin: 'subagent', args: { action: 'create', name: skill.name, content: skill.content } })
      for (const rel of skill.supportFiles ?? []) {
        await f.writer.execute({ actor: { type: 'agent', id: 'seed:corpus' }, origin: 'subagent', args: { action: 'write_file', name: skill.name, file_path: rel, file_content: readFileSync(join(dir, rel), 'utf8') } })
      }
    }
    await seedWrite(f, 'markers/deploy-alpha/.pinned', '')
    const discovery = f.merge.candidates()
    assert.equal(discovery.skills, 19)
    assert.equal(discovery.evaluatedPairs, 171)
    assert.equal(discovery.unreadable.length, 0)
    assert.equal(discovery.candidates.length, 9)
    assert.deepEqual(discovery.candidates.map((item) => item.pairKey).sort(), corpus.golden.positive.map((pair) => pair.pairKey).sort())
    // Golden metrics recomputed from the DB-derived candidates equal the pure-corpus run.
    const fromDb = evaluateMergeGolden(corpus.golden, discovery.candidates)
    const pure = runMergeGolden(corpus.skills, corpus.golden)
    assert.deepEqual([fromDb.ok, fromDb.metrics.tp, fromDb.metrics.fn, fromDb.metrics.fp, fromDb.metrics.hardFp, fromDb.metrics.recall, fromDb.metrics.precision], [true, 9, 0, 0, 0, 1, 1])
    assert.deepEqual([pure.metrics.tp, pure.metrics.fn, pure.metrics.fp, pure.metrics.hardFp], [fromDb.metrics.tp, fromDb.metrics.fn, fromDb.metrics.fp, fromDb.metrics.hardFp])
    // admission: deploy-alpha is pinned -> the deploy-service+deploy-alpha candidate is excluded with reason 'protected'
    assert.equal(discovery.selected.length, 8)
    assert.deepEqual(discovery.excluded, [{ pairKey: 'deploy-alpha\u0000deploy-service', a: 'deploy-alpha', b: 'deploy-service', reason: 'protected' }])
    // ranking/explainability survives the DB path
    for (const item of discovery.candidates) {
      assert.equal(item.features.usage.a + item.features.usage.b, 0, 'no usage rows seeded; ranking falls back to score/pairKey')
      assert.equal(item.reasons.length, 1)
    }
    // config travels with the discovery result
    assert.equal(discovery.maxCandidates, 20)
    assert.equal(discovery.config.approval, false)
  } finally {
    await f.close()
  }
})

test('config: mergeApproval drives requiresApproval; skippedTtlDays/runTimeout/pairTimeout are read live; authoring uses target checks for create-umbrella', async () => {
  const f = await makeMergeFixture({ config: { 'merge.mergeApproval': true, 'merge.mergeSkippedTtlDays': 7, 'merge.mergeRunTimeoutMinutes': 30, 'merge.mergePairTimeoutMinutes': 5 } })
  try {
    await seedManagedSkill(f, 'deploy-alpha', '## Steps\n\nBuild alpha.\n')
    await seedManagedSkill(f, 'deploy-beta', '## Steps\n\nBuild beta.\n')
    const pair = { a: 'deploy-alpha', b: 'deploy-beta' }
    assert.deepEqual(f.merge.status().config, { approval: true, skippedTtlDays: 7, runTimeoutMinutes: 30, pairTimeoutMinutes: 5 })
    const built = f.merge.planMerge({
      actor: USER,
      origin: 'command',
      decision: decisionOf({ mode: 'create-umbrella', target: 'deploy-family', pair }),
      pair,
      authoring: authoringOf(skillMd('deploy-family', '## Overview\n\nMerged steps.\n')),
    })
    assert.equal(built.ok, true)
    if (!built.ok) return
    assert.equal(built.plan.policy.requiresApproval, true)
    const submitted = await f.merge.submit(built.plan)
    assert.equal(submitted.ok && submitted.pending, true, 'mergeApproval=true stages a pending proposal through submit')
    assert.equal(f.skill.read('deploy-family'), null)
    assert.equal(f.merge.view().counts.pending, 1)
    void authoringOf
  } finally {
    await f.close()
  }
})
