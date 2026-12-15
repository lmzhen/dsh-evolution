import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { AGENT, MODEL_READ, authoringOf, decisionOf, loadOracleCorpus, makeMergeFixture, mergedSkillMd, seedManagedSkill } from './fixture.ts'
import type { MergeFixture } from './fixture.ts'

const TARGET_BODY = `## Overview

Umbrella for deploying and rolling back services.

## Target-only: rollout freeze

Never deploy on Fridays without an approved change ticket.

## Rollback

See references/rollback.md.
`
const ALPHA_BODY = `Part of the deploy-service umbrella.

## Steps

Build alpha and read references/deploy-common.md and references/alpha-runbook.md.
`
const BETA_BODY = `Part of the deploy-service umbrella.

## Steps

Build beta and read references/deploy-common.md and references/beta-runbook.md.
`
const COMMON_REF = '# Deploy common\n\nshared release steps\n'
const ROLLBACK_REF = '# Rollback\n\nrun docker compose down\n'
const ALPHA_RUNBOOK = '# Alpha runbook\n\nbuild alpha\n'
const BETA_RUNBOOK = '# Beta runbook\n\nbuild beta\n'

/** Body that preserves the target-only section; `dropTargetOnly` removes it for the loss test. */
function mergedDeployBody(opts: { dropTargetOnly?: boolean } = {}): string {
  const targetOnly = opts.dropTargetOnly ? '' : '## Target-only: rollout freeze\n\nNever deploy on Fridays without an approved change ticket.\n\n'
  return `## Overview\n\nUmbrella for deploying and rolling back services.\n\n${targetOnly}## Merged steps\n\n- deploy-alpha: build alpha and read references/alpha-runbook.md.\n- deploy-beta: build beta and read references/beta-runbook.md.\n\n## Rollback\n\nSee references/rollback.md.\n\nAlso read references/deploy-common.md.\n`
}

function mergedDeployMd(opts: { dropTargetOnly?: boolean } = {}): string {
  return mergedSkillMd('deploy-service', mergedDeployBody(opts), 'Merged deploy umbrella')
}

async function seedDeployScenario(): Promise<MergeFixture> {
  const f = await makeMergeFixture()
  await seedManagedSkill(f, 'deploy-service', TARGET_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/rollback.md': ROLLBACK_REF })
  await seedManagedSkill(f, 'deploy-alpha', ALPHA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/alpha-runbook.md': ALPHA_RUNBOOK })
  await seedManagedSkill(f, 'deploy-beta', BETA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/beta-runbook.md': BETA_RUNBOOK })
  return f
}

function textOf(f: MergeFixture, path: string): string | null {
  return f.home.read((reader) => {
    const row = reader.getPath(path)
    if (row === null || row.deleted || row.contentHash === null) return null
    return reader.getContent(row.contentHash)?.text ?? null
  })
}

function archiveDirsOf(f: MergeFixture, source: string): string[] {
  return [...new Set(f.home.read((reader) => reader.listPaths({ kind: 'archive', skillId: source }).map((row) => row.path.split('/')[1] as string)))]
}

test('merge-into-existing (third-party target) auto-apply: target-only preserved, preview old->new diff, sources archived, merge.applied event, evidence observed', async () => {
  const f = await seedDeployScenario()
  try {
    const pair = { a: 'deploy-alpha', b: 'deploy-beta' }
    const decision = decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair, confidence: 0.9 })
    // 1) open the in-memory stage: authoring inputs contain A, B and the existing target read-only body+support.
    const opened = f.merge.openStage({ actor: MODEL_READ, origin: 'foreground', pair, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
    if (!opened.ok) return
    assert.equal(opened.inputs.target.exists, true)
    assert.equal(opened.inputs.readOnly.target?.name, 'deploy-service')
    assert.deepEqual(opened.inputs.readOnly.target?.support.map((file) => file.path), ['references/deploy-common.md', 'references/rollback.md'])
    assert.equal(opened.inputs.readOnly.target?.content.includes('Never deploy on Fridays without an approved change ticket.'), true, 'authoringInputsContainTargetBody')
    assert.equal(opened.inputs.sourceNames.includes('deploy-service'), true)
    assert.equal(opened.prompt.includes('Never deploy on Fridays without an approved change ticket.'), true, 'promptContainsTargetOnly')
    assert.equal(opened.prompt.includes('## Target-only: rollout freeze'), true)
    assert.equal(opened.stage.readOnly.get('deploy-service')?.get('SKILL.md'), f.skill.read('deploy-service'))
    // stage opened records read evidence for the model authoring actor (skill resources).
    for (const id of ['deploy-alpha', 'deploy-beta', 'deploy-service']) {
      assert.equal(f.home.evidence.get(MODEL_READ, `skill:${id}`)?.hash, sha256Hex(f.skill.read(id) as string), `read evidence ${id}`)
    }
    // 2) build the merge plan from the authoring result (target support runbooks copied into merged/).
    const built = f.merge.planMerge({
      actor: MODEL_READ,
      origin: 'foreground',
      decision,
      pair,
      authoring: authoringOf(mergedDeployMd(), [
        { path: 'references/alpha-runbook.md', content: ALPHA_RUNBOOK },
        { path: 'references/beta-runbook.md', content: BETA_RUNBOOK },
      ]),
    })
    assert.equal(built.ok, true)
    if (!built.ok) return
    const { plan } = built
    assert.equal(plan.kind, 'merge')
    assert.equal(plan.policy.requiresApproval, false)
    assert.equal(plan.policy.pendingOnly, false)
    assert.equal(plan.meta?.origin, 'foreground')
    assert.equal(built.target, 'deploy-service')
    assert.equal(built.mode, 'merge-into-existing')
    assert.equal(built.targetExisted, true)
    assert.deepEqual(built.sources, ['deploy-alpha', 'deploy-beta'])
    assert.equal(built.pairKey, 'deploy-alpha\u0000deploy-beta')
    assert.equal(built.rowId, 'mr_0dhfr03')
    assert.equal(built.targetHash, sha256Hex(mergedDeployMd()))
    assert.deepEqual(Object.keys(built.archiveDirs).sort(), ['deploy-alpha', 'deploy-beta'])
    // 3) preview: complete target old->new diff + target-only retained (17 target-only-protection expectations).
    const targetDiff = plan.preview.files.find((file) => file.path === 'skills/deploy-service/SKILL.md')
    assert.ok(targetDiff, 'target diff present')
    assert.equal(targetDiff?.kind, 'modified')
    assert.equal(targetDiff?.beforeText, f.skill.read('deploy-service'), 'previewShowsTargetOldToNewDiff (before)')
    assert.equal(targetDiff?.afterText, mergedDeployMd(), 'previewShowsTargetOldToNewDiff (after)')
    assert.equal((targetDiff?.afterText ?? '').includes('Never deploy on Fridays without an approved change ticket.'), true, 'mergedPreviewRetainsTargetOnly')
    assert.equal(built.targetOnly.some((block) => block.normalized.includes('target-only: rollout freeze')), true)
    assert.equal(plan.preview.files.some((file) => file.path === 'skills/deploy-service/references/alpha-runbook.md' && file.kind === 'added'), true)
    assert.equal(plan.preview.files.some((file) => file.path === 'skills/deploy-alpha/SKILL.md' && file.kind === 'deleted'), true)
    // 4) plan inputs: A, B, target body + their support files are all read baselines (target read-only included).
    const inputResources = plan.inputs.map((input) => input.resource).sort()
    assert.deepEqual(inputResources, [
      'skill:deploy-alpha',
      'skill:deploy-beta',
      'skill:deploy-service',
      'support:deploy-alpha:references/alpha-runbook.md',
      'support:deploy-alpha:references/deploy-common.md',
      'support:deploy-beta:references/beta-runbook.md',
      'support:deploy-beta:references/deploy-common.md',
      'support:deploy-service:references/deploy-common.md',
      'support:deploy-service:references/rollback.md',
    ])
    // 5) events: target updated + sources archived + merge.applied.
    assert.deepEqual(plan.events.map((event) => event.type), ['skill.changed', 'skill.changed', 'skill.changed', 'merge.applied'])
    assert.deepEqual(plan.events[0]?.payload, { action: 'updated', skillId: 'deploy-service', path: 'skills/deploy-service/SKILL.md', hash: sha256Hex(mergedDeployMd()) })
    assert.deepEqual(plan.events[1]?.payload, { action: 'archived', skillId: 'deploy-alpha', path: 'skills/deploy-alpha/SKILL.md', hash: sha256Hex(f.skill.read('deploy-alpha') as string) })
    assert.deepEqual(plan.events[3]?.payload, {
      pairKey: 'deploy-alpha\u0000deploy-beta',
      rowId: 'mr_0dhfr03',
      target: 'deploy-service',
      mode: 'merge-into-existing',
      sources: ['deploy-alpha', 'deploy-beta'],
      targetExisted: true,
      targetHash: sha256Hex(mergedDeployMd()),
      archiveDirs: { 'deploy-alpha': built.archiveDirs['deploy-alpha'], 'deploy-beta': built.archiveDirs['deploy-beta'] },
    })
    // 6) submit (approval off -> auto apply through home.apply + merge plan handler).
    const submitted = await f.merge.submit(plan)
    assert.equal(submitted.ok, true)
    assert.equal(submitted.ok ? submitted.pending : null, false)
    const txId = submitted.ok && !submitted.pending ? submitted.txId : ''
    // target merged and target-only preserved post-commit; target support kept/updated.
    assert.equal(f.skill.read('deploy-service'), mergedDeployMd())
    assert.equal((f.skill.read('deploy-service') as string).includes('Never deploy on Fridays without an approved change ticket.'), true, 'postCommitTargetContainsTargetOnly')
    assert.equal(f.skill.readSupport('deploy-service', 'references/rollback.md'), ROLLBACK_REF)
    assert.equal(f.skill.readSupport('deploy-service', 'references/deploy-common.md'), COMMON_REF, 'existing target support kept (not overwritten by source copy)')
    assert.equal(f.skill.readSupport('deploy-service', 'references/alpha-runbook.md'), ALPHA_RUNBOOK)
    assert.equal(f.skill.readSupport('deploy-service', 'references/beta-runbook.md'), BETA_RUNBOOK)
    // sources archived + live paths/markers removed; beta target-independent.
    for (const [source, oldBody] of [['deploy-alpha', ALPHA_BODY], ['deploy-beta', BETA_BODY]] as const) {
      assert.equal(f.skill.read(source), null)
      assert.equal(f.skill.readSupport(source, 'references/deploy-common.md'), null)
      assert.equal(f.home.read((reader) => reader.listPaths({ prefix: `markers/${source}/`, kind: 'marker' }).length), 0)
      const dir = built.archiveDirs[source] as string
      assert.deepEqual(archiveDirsOf(f, source), [dir])
      assert.equal(textOf(f, `archive/${dir}/SKILL.md`), mergedSkillMd(source, oldBody))
      assert.equal(textOf(f, `archive/${dir}/.archive-name`), `${source}\n`)
      const reason = textOf(f, `archive/${dir}/.archive-reason`) as string
      assert.match(reason, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z: Merged into deploy-service\n$/)
      assert.equal(textOf(f, `archive/${dir}/.archive-markers`), '.hermes-managed\n')
      assert.equal(textOf(f, `archive/${dir}/references/deploy-common.md`), COMMON_REF)
      assert.equal(f.home.read((reader) => reader.listPaths({ prefix: `archive/${dir}/`, kind: 'archive' }).every((row) => row.skillId === source)), true, 'archive rows pin skill_id')
    }
    assert.equal(textOf(f, `archive/${built.archiveDirs['deploy-alpha']}/references/alpha-runbook.md`), ALPHA_RUNBOOK)
    // tx + merge.applied event + write-observed evidence for the model actor.
    const tx = f.home.read((reader) => reader.getTx(txId))
    assert.equal(tx?.kind, 'merge')
    assert.deepEqual(tx?.actor, MODEL_READ)
    const mergeEvent = f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 }))[0]
    assert.equal(mergeEvent?.txId, txId)
    assert.equal(mergeEvent?.payload.target, 'deploy-service')
    assert.equal(f.home.evidence.get(MODEL_READ, 'skill:deploy-service')?.hash, sha256Hex(mergedDeployMd()), 'write-observed evidence after auto-apply')
    assert.equal(f.home.evidence.get(MODEL_READ, 'support:deploy-service:references/alpha-runbook.md')?.hash, sha256Hex(ALPHA_RUNBOOK))
    // history read model: one merged item for the target.
    const history = f.merge.history()
    assert.equal(history.items.length, 1)
    assert.equal(history.items[0]?.name, 'deploy-service')
    assert.equal(history.items[0]?.kind, 'merged')
    assert.equal(history.items[0]?.lastVersion, tx?.rev)
    // body read model: a/b before text from the applied tx, live target text, archive source text.
    assert.equal(f.merge.body({ id: txId, name: 'deploy-alpha', side: 'a' }).text, mergedSkillMd('deploy-alpha', ALPHA_BODY))
    assert.equal(f.merge.body({ id: txId, name: 'deploy-beta', side: 'b' }).text, mergedSkillMd('deploy-beta', BETA_BODY))
    assert.equal(f.merge.body({ id: txId, name: 'deploy-service', side: 'live' }).text, mergedDeployMd())
    assert.equal(f.merge.body({ id: txId, name: 'deploy-alpha', side: 'archive' }).text, mergedSkillMd('deploy-alpha', ALPHA_BODY))
    // after the merge nothing is pending; the merge view is empty.
    assert.deepEqual(f.merge.view().counts, { verify: 0, pending: 0, fuse: 0, skipped: 0 })
  } finally {
    await f.close()
  }
})

test('TARGET_CONTENT_LOST: draft dropping target-only content is refused (no writes); the expected corpus flags are honoured', async () => {
  const corpus = loadOracleCorpus()
  const caseData = corpus.expected.cases['target-only-protection']
  const expected = caseData.target.expected
  assert.equal(expected.authoringInputsContainTargetBody, true)
  assert.equal(expected.promptContainsTargetOnly, true)
  assert.equal(expected.mergedPreviewRetainsTargetOnly, true)
  assert.deepEqual(expected.refusalWhenDraftDropsTargetOnly, { ok: false, code: 'TARGET_CONTENT_LOST' })
  assert.equal(expected.postCommitTargetContainsTargetOnly, true)
  assert.equal(expected.previewShowsTargetOldToNewDiff, true)
  assert.equal(caseData.old.promptRound1ContainsTargetOnly, false, 'old behavior recorded as contrast (MG-03)')
  assert.equal(caseData.old.promptRound2ContainsTargetOnly, false)
  assert.equal(caseData.old.commitPlan.bodyContainsTargetOnly, false, 'old commit plan dropped target-only content (MG-03)')
  const f = await seedDeployScenario()
  try {
    const pair = { a: 'deploy-alpha', b: 'deploy-beta' }
    const opened = f.merge.openStage({ actor: MODEL_READ, origin: 'foreground', pair, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
    const before = f.skill.read('deploy-service')
    const refused = f.merge.planMerge({
      actor: MODEL_READ,
      origin: 'foreground',
      decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair }),
      pair,
      authoring: authoringOf(mergedDeployMd({ dropTargetOnly: true })),
    })
    assert.equal(refused.ok, false)
    assert.equal(!refused.ok ? refused.code : null, 'TARGET_CONTENT_LOST')
    const missing = (!refused.ok ? refused.details?.missing : []) as Array<{ kind: string; text: string }>
    assert.equal(missing.some((block) => block.kind === 'paragraph' && block.text.includes('Never deploy on Fridays')), true)
    assert.equal(missing.some((block) => block.kind === 'heading' && block.text === '## Target-only: rollout freeze'), true)
    // nothing was written: target/sources unchanged, no merge events.
    assert.equal(f.skill.read('deploy-service'), before)
    assert.notEqual(f.skill.read('deploy-alpha'), null)
    assert.equal(f.home.read((reader) => reader.listEvents({ types: ['merge.applied'], limit: 10 })).length, 0)
    assert.equal(f.merge.history().items.length, 0)
  } finally {
    await f.close()
  }
})

test('create-umbrella (operator actor): new target + support files written, both sources archived, no evidence gate for user actors', async () => {
  const f = await seedDeployScenario()
  try {
    // separate clean pair for the new umbrella: reuse alpha/beta names but target is absent.
    const pair = { a: 'deploy-alpha', b: 'deploy-beta' }
    const user = { type: 'user' as const, id: 'operator-1' }
    const guide = '# Deploy guide\n\none umbrella.\n'
    const mergedBody = `## Overview\n\nDeploy family guide.\n\n## Steps\n\n1. Build alpha (references/alpha-runbook.md).\n2. Build beta (references/beta-runbook.md).\n\nSee references/deploy-guide.md.\n`
    const mergedMd = mergedSkillMd('deploy-family', mergedBody, 'Deploy family umbrella')
    const built = f.merge.planMerge({
      actor: user,
      origin: 'command',
      decision: decisionOf({ mode: 'create-umbrella', target: 'deploy-family', pair }),
      pair,
      authoring: authoringOf(mergedMd, [
        { path: 'references/deploy-guide.md', content: guide },
        { path: 'references/alpha-runbook.md', content: ALPHA_RUNBOOK },
        { path: 'references/beta-runbook.md', content: BETA_RUNBOOK },
      ]),
    })
    assert.equal(built.ok, true)
    if (!built.ok) return
    const { plan } = built
    assert.equal(built.targetExisted, false)
    assert.equal(plan.policy.requiresApproval, false)
    assert.equal(plan.meta?.origin, 'command')
    assert.equal(built.targetOnly.length, 0)
    const targetWrite = plan.ops.find((op) => op.op === 'write' && op.path === 'skills/deploy-family/SKILL.md')
    assert.ok(targetWrite && targetWrite.op === 'write' && targetWrite.expectedBefore === null)
    assert.equal(plan.inputs.some((input) => input.resource === 'skill:deploy-family'), false, 'new target has no read baseline')
    assert.deepEqual(plan.events.map((event) => event.type), ['skill.changed', 'skill.changed', 'skill.changed', 'merge.applied'])
    assert.deepEqual(plan.events[0]?.payload, { action: 'created', skillId: 'deploy-family', path: 'skills/deploy-family/SKILL.md', hash: sha256Hex(mergedMd) })
    assert.equal(plan.events[3]?.payload.targetExisted, false)
    const submitted = await f.merge.submit(plan)
    assert.equal(submitted.ok, true)
    assert.equal(submitted.ok ? submitted.pending : null, false)
    // new target live with support; sources archived and gone; no target/source leftover.
    assert.equal(f.skill.read('deploy-family'), mergedMd)
    assert.equal(f.skill.readSupport('deploy-family', 'references/deploy-guide.md'), guide)
    assert.equal(f.skill.readSupport('deploy-family', 'references/alpha-runbook.md'), ALPHA_RUNBOOK)
    assert.equal(f.skill.read('deploy-alpha'), null)
    assert.equal(f.skill.read('deploy-beta'), null)
    for (const source of ['deploy-alpha', 'deploy-beta']) {
      const dir = built.archiveDirs[source] as string
      assert.match(textOf(f, `archive/${dir}/.archive-reason`) as string, /: Merged into deploy-family\n$/)
    }
    // user actor: no read/write evidence minted.
    assert.equal(f.home.evidence.get(user, 'skill:deploy-family'), null)
    assert.equal(f.home.evidence.get(user, 'skill:deploy-alpha'), null)
    const history = f.merge.history()
    assert.equal(history.items[0]?.name, 'deploy-family')
    assert.equal(history.items[0]?.kind, 'merged')
  } finally {
    await f.close()
  }
})

test('merge-into-existing with the target in the pair: only the other pair member is archived; target-only is relative to that partner', async () => {
  const f = await seedDeployScenario()
  try {
    const pair = { a: 'deploy-service', b: 'deploy-alpha' }
    const user = { type: 'user' as const, id: 'operator-1' }
    const opened = f.merge.openStage({ actor: user, origin: 'command', pair, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
    if (!opened.ok) return
    assert.deepEqual(opened.inputs.sourceNames, ['deploy-service', 'deploy-alpha'])
    assert.equal(opened.inputs.readOnly.target?.name, 'deploy-service')
    // target-only is relative to deploy-alpha only (deploy-beta is not a merge partner here): alpha has no
    // "## Rollback" heading, so target's Rollback section counts as target-only and must be preserved.
    assert.equal(opened.inputs.targetOnly.some((block) => block.normalized === '## rollback'), true)
    assert.equal(opened.inputs.targetOnly.some((block) => block.normalized === '## steps'), false, 'target has no ## Steps heading')
    const mergedBody = `## Overview\n\nUmbrella for deploying and rolling back services.\n\n## Target-only: rollout freeze\n\nNever deploy on Fridays without an approved change ticket.\n\n## Alpha steps\n\nalpha builds deploy-alpha and reads references/alpha-runbook.md.\n\n## Rollback\n\nSee references/rollback.md.\n`
    const mergedMd = mergedSkillMd('deploy-service', mergedBody, 'Merged deploy umbrella')
    const built = f.merge.planMerge({
      actor: user,
      origin: 'command',
      decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair }),
      pair,
      authoring: authoringOf(mergedMd, [{ path: 'references/alpha-runbook.md', content: ALPHA_RUNBOOK }]),
    })
    assert.equal(built.ok, true)
    if (!built.ok) return
    assert.deepEqual(built.sources, ['deploy-alpha'], 'target (deploy-service) is never archived')
    assert.deepEqual(Object.keys(built.archiveDirs), ['deploy-alpha'])
    assert.equal(built.plan.ops.some((op) => op.op === 'delete' && op.path.startsWith('skills/deploy-service/')), false)
    const submitted = await f.merge.submit(built.plan)
    assert.equal(submitted.ok, true)
    assert.equal(f.skill.read('deploy-service'), mergedMd)
    assert.equal(f.skill.read('deploy-alpha'), null)
    assert.equal(f.skill.read('deploy-beta'), mergedSkillMd('deploy-beta', BETA_BODY), 'non-pair sibling untouched')
    assert.equal(textOf(f, 'archive/deploy-beta/SKILL.md'), null)
    assert.equal(f.home.read((reader) => reader.listPaths({ kind: 'archive', skillId: 'deploy-alpha' }).length > 0), true)
  } finally {
    await f.close()
  }
})

test('no-op target merge: an authoring result identical to the current target archives sources without a target write or target skill.changed', async () => {
  const f = await seedDeployScenario()
  try {
    const pair = { a: 'deploy-alpha', b: 'deploy-beta' }
    const user = { type: 'user' as const, id: 'operator-1' }
    const currentTarget = f.skill.read('deploy-service') as string
    const built = f.merge.planMerge({
      actor: user,
      origin: 'command',
      decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair }),
      pair,
      authoring: authoringOf(currentTarget),
    })
    assert.equal(built.ok, true)
    if (!built.ok) return
    assert.equal(built.plan.ops.some((op) => op.op === 'write' && op.path === 'skills/deploy-service/SKILL.md'), false)
    assert.deepEqual(built.plan.events.map((event) => event.type), ['skill.changed', 'skill.changed', 'merge.applied'])
    assert.equal(built.plan.events.every((event) => !(event.type === 'skill.changed' && event.payload.skillId === 'deploy-service')), true)
    // preview still shows the target old->new (identical) diff for the UI comparison.
    const diff = built.plan.preview.files.find((file) => file.path === 'skills/deploy-service/SKILL.md')
    assert.equal(diff?.beforeText, currentTarget)
    assert.equal(diff?.afterText, currentTarget)
    const submitted = await f.merge.submit(built.plan)
    assert.equal(submitted.ok, true)
    assert.equal(f.skill.read('deploy-service'), currentTarget)
    assert.equal(f.skill.read('deploy-alpha'), null)
    assert.equal(f.skill.read('deploy-beta'), null)
    assert.equal(f.merge.history().items.length, 1)
  } finally {
    await f.close()
  }
})

test('authoring support rules: unsupported support path, duplicate path and uncited support file are PLAN_INVALID; a body citation without support is refused', async () => {
  const f = await seedDeployScenario()
  try {
    const pair = { a: 'deploy-alpha', b: 'deploy-beta' }
    const user = { type: 'user' as const, id: 'operator-1' }
    const build = (skillMdText: string, supportFiles: Array<{ path: string; content: string }> = []) =>
      f.merge.planMerge({
        actor: user,
        origin: 'command',
        decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair }),
        pair,
        authoring: authoringOf(skillMdText, supportFiles),
      })
    const base = mergedDeployBody()
    const invalidPath = (): unknown => build(mergedSkillMd('deploy-service', base), [{ path: '../escape.md', content: 'x' }])
    assert.throws(invalidPath, (error: unknown) => {
      const e = error as { code?: string; params?: { reason?: string } }
      assert.equal(e.code, 'PLAN_INVALID')
      assert.equal(e.params?.reason, 'merge-support-path')
      return true
    })
    const badDir = (): unknown => build(mergedSkillMd('deploy-service', base), [{ path: 'misc/notes.md', content: 'x' }])
    assert.throws(badDir, (error: unknown) => {
      const e = error as { code?: string; params?: { reason?: string } }
      assert.equal(e.code, 'PLAN_INVALID')
      assert.equal(e.params?.reason, 'merge-support-path')
      return true
    })
    const dup = (): unknown => build(mergedSkillMd('deploy-service', base), [{ path: 'references/a.md', content: '1' }, { path: 'references/a.md', content: '2' }])
    assert.throws(dup, (error: unknown) => {
      const e = error as { code?: string; params?: { reason?: string } }
      assert.equal(e.code, 'PLAN_INVALID')
      assert.equal(e.params?.reason, 'merge-support-duplicate')
      return true
    })
    // A body that cites references/new-guide.md without providing it is refused as merge-support-missing.
    const runbooks = [{ path: 'references/alpha-runbook.md', content: ALPHA_RUNBOOK }, { path: 'references/beta-runbook.md', content: BETA_RUNBOOK }]
    const missing = (): unknown => build(mergedSkillMd('deploy-service', `${base}\nSee references/new-guide.md.\n`), runbooks)
    assert.throws(missing, (error: unknown) => {
      const e = error as { code?: string; params?: { reason?: string; path?: string } }
      assert.equal(e.code, 'PLAN_INVALID')
      assert.equal(e.params?.reason, 'merge-support-missing')
      assert.equal(e.params?.path, 'references/new-guide.md')
      return true
    })
    // Frontmatter name mismatch is the codec's typed error, not a silent retarget.
    const wrongName = (): unknown => build(mergedSkillMd('deploy-alpha', base), runbooks)
    assert.throws(wrongName, (error: unknown) => (error as { code?: string }).code === 'SKILL_NAME_MISMATCH')
    // keep decision -> {ok:false, code:'KEEP'} refusal.
    const keep = f.merge.planMerge({
      actor: user,
      origin: 'command',
      decision: { shouldMerge: false, mode: 'keep', target: 'deploy-service', sources: ['deploy-alpha', 'deploy-beta'], rationale: 'no' },
      pair,
      authoring: authoringOf(mergedDeployMd()),
    })
    assert.deepEqual([keep.ok, !keep.ok ? keep.code : null], [false, 'KEEP'])
    // decision.sources must be exactly the pair (extra names are rejected by the builder even if the parser allowed them).
    assert.throws(() => f.merge.planMerge({
      actor: user,
      origin: 'command',
      decision: { shouldMerge: true, mode: 'merge-into-existing', target: 'deploy-service', sources: ['deploy-alpha', 'deploy-beta', 'deploy-service'], rationale: 'x' },
      pair,
      authoring: authoringOf(mergedDeployMd()),
    }), (error: unknown) => (error as { params?: { reason?: string } }).params?.reason === 'merge-sources')
    // A model actor that never read the skills can build a plan, but the merge handler refuses to commit it:
    // READ_REQUIRED (evidence is checked in the plan phase by the plan handler, not by the builder).
    const agent = { type: 'agent' as const, id: 'unseen-actor' }
    const agentBuild = f.merge.planMerge({
      actor: agent,
      origin: 'subagent',
      decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair }),
      pair,
      authoring: authoringOf(mergedDeployMd(), [{ path: 'references/alpha-runbook.md', content: ALPHA_RUNBOOK }, { path: 'references/beta-runbook.md', content: BETA_RUNBOOK }]),
    })
    assert.equal(agentBuild.ok, true)
    if (agentBuild.ok) {
      await assert.rejects(f.merge.apply(agentBuild.plan), (error: unknown) => {
        const e = error as { code?: string; params?: { resource?: string } }
        assert.equal(e.code, 'READ_REQUIRED')
        assert.equal(e.params?.resource, 'skill:deploy-service')
        return true
      })
      // the refusal wrote nothing
      assert.equal(f.skill.read('deploy-alpha'), mergedSkillMd('deploy-alpha', ALPHA_BODY))
      assert.equal(f.merge.history().items.length, 0)
    }
    void AGENT
  } finally {
    await f.close()
  }
})
