import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import { AGENT, MODEL, MODEL_B, SYSTEM, USER, makeFixture, rawWrite, recordRead, rejectsWith, seedWrite, skillMd, throwsWith } from './write-fixture.ts'
import type { Actor } from '../../src/kernel/plan.ts'
import type { WriteOrigin } from '../../src/domain/skills/plan-common.ts'
import type { SkillManageRequest } from '../../src/domain/skills/skill-write-service.ts'

type F = Awaited<ReturnType<typeof makeFixture>>
const call = (actor: Actor, action: string, args: Record<string, unknown>, origin: WriteOrigin = 'foreground', extra: Record<string, unknown> = {}): SkillManageRequest => ({
  ...extra,
  actor,
  origin,
  args: { action, ...args },
})

/* ================================================================== */
/* Archive / restore / versions / undo                                 */
/* ================================================================== */

test('archive: one tx copies skill+support to archive/<dir>, pins skillId, writes metadata+marker sidecar, deletes live paths; versions show the archive entry', async () => {
  const f = await makeFixture({ config: { 'skill-authoring.skillWriteConfirm': 'ask' } })
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'umbrella', content: skillMd('umbrella', 'u') }))
    // agent-authored create → managed marker; support added by MODEL (new file, no evidence required).
    const oldBody = skillMd('old-skill', 'Body of old-skill.')
    await f.writer.execute(call(AGENT, 'create', { name: 'old-skill', content: oldBody }, 'subagent'))
    await f.writer.execute(call(MODEL, 'write_file', { name: 'old-skill', file_path: 'references/a.md', file_content: 'a\n' }))
    assert.equal(existsSync(join(f.paths.skillsRoot, 'old-skill', '.hermes-managed')), true)
    recordRead(f, MODEL, 'old-skill')
    f.confirmCalls.length = 0
    const archived = await f.writer.execute(call(MODEL, 'delete', { name: 'old-skill', absorbed_into: 'umbrella', summary: 'Consolidated into umbrella' }))
    assert.ok(archived.txId)
    assert.equal(f.confirmCalls.length, 0, 'absorbed_into archive skips confirmation')

    // live paths are gone; archive holds SKILL.md, support and deterministic metadata.
    assert.equal(f.skill.read('old-skill'), null)
    assert.equal(existsSync(join(f.paths.skillsRoot, 'old-skill', 'SKILL.md')), false)
    assert.equal(existsSync(join(f.paths.skillsRoot, 'old-skill', '.hermes-managed')), false)
    const arch = f.home.read((r) => r.listPaths({ prefix: 'archive/old-skill/', kind: 'archive' }))
    assert.deepEqual(arch.map((row) => row.path), [
      'archive/old-skill/.archive-markers',
      'archive/old-skill/.archive-name',
      'archive/old-skill/.archive-reason',
      'archive/old-skill/SKILL.md',
      'archive/old-skill/references/a.md',
    ])
    assert.ok(arch.every((row) => row.skillId === 'old-skill'), 'path.skill_id is pinned to the original id (CS-05)')
    const textOf = (path: string) => f.home.read((r) => r.getContent(r.getPath(path)!.contentHash!)?.text)
    assert.equal(textOf('archive/old-skill/.archive-name'), 'old-skill\n')
    const reason = textOf('archive/old-skill/.archive-reason') as string
    assert.match(reason, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z: Consolidated into umbrella\n$/)
    assert.equal(textOf('archive/old-skill/.archive-markers'), '.hermes-managed\n')
    assert.equal(textOf('archive/old-skill/SKILL.md'), oldBody)
    assert.equal(textOf('archive/old-skill/references/a.md'), 'a\n')
    // the marker moves into the sidecar: no live protection leaks from an archived skill.
    assert.equal(f.home.read((r) => r.listPaths({ prefix: 'markers/old-skill/' }).length), 0)

    const read = f.archive.readArchived('old-skill')!
    assert.equal(read.archiveDir, 'old-skill')
    assert.equal(read.content, oldBody)
    assert.equal(read.hash, sha256Hex(oldBody))
    assert.equal(read.reason, reason.trim())
    assert.match(read.reason as string, /: Consolidated into umbrella$/)
    assert.deepEqual(read.markers, ['.hermes-managed'])
    assert.deepEqual(read.files, ['SKILL.md', 'references/a.md'])
    assert.equal(f.archive.readArchived('old-skill')?.content ?? null, oldBody)
    assert.equal(f.archive.readArchived('old-skill')?.reason ?? null, read.reason)

    // archive is a content-chain version: action archive, hash = archived content, summary = reason.
    const versions = f.history.versions({ skillId: 'old-skill' })
    assert.deepEqual(versions.map((v) => v.action), ['archive', 'create'])
    const archiveVersion = versions[0]!
    assert.equal(archiveVersion.hash, sha256Hex(oldBody))
    assert.equal(archiveVersion.chars, Buffer.byteLength(oldBody, 'utf8'))
    assert.equal(archiveVersion.summary, 'Consolidated into umbrella')
    assert.equal(archiveVersion.undoable, false)
    assert.equal(archiveVersion.reason, 'archived')
    assert.equal(f.history.history({ skillId: 'old-skill', path: 'skills/old-skill/SKILL.md' }).items.length, 2)
    assert.ok(f.home.read((r) => r.listEvents({ types: ['skill.changed'], limit: 100 }))
      .some((e) => e.payload.action === 'archived' && e.payload.skillId === 'old-skill' && e.payload.hash === sha256Hex(oldBody)))

    // restore: exact archive group, marker sidecar rebuilt, metadata dropped (never copied into the skill),
    // content chain unchanged (restore-from-archive is audit-only).
    const restorePlan = f.archive.planRestore({ actor: USER, origin: 'command', skillId: 'old-skill' })
    assert.ok(restorePlan.plan)
    assert.equal(restorePlan.plan.kind, 'skill.restoreFromArchive')
    await f.home.apply(restorePlan.plan)
    assert.equal(f.skill.read('old-skill'), oldBody)
    assert.equal(f.skill.readSupport('old-skill', 'references/a.md'), 'a\n')
    assert.equal(f.home.read((r) => r.getPath('markers/old-skill/.hermes-managed'))?.contentHash, sha256Hex(''))
    assert.equal(existsSync(join(f.paths.skillsRoot, 'old-skill', '.hermes-managed')), true)
    assert.equal(existsSync(join(f.paths.skillsRoot, 'old-skill', '.archive-name')), false)
    assert.equal(f.home.read((r) => r.listPaths({ prefix: 'archive/old-skill/' }).length), 0)
    assert.equal(f.archive.readArchived('old-skill')?.content ?? null, null)
    assert.equal(f.archive.readArchived('old-skill'), null)
    assert.deepEqual(f.history.versions({ skillId: 'old-skill' }).map((v) => v.action), ['archive', 'create'])
    assert.equal(f.history.history({ skillId: 'old-skill', path: 'skills/old-skill/SKILL.md' }).items.length, 2, 'un-archive tx stays audit-only')
    // the restored skill is managed again, so it can be an extract target (proved by the managed marker).
    assert.equal(f.home.read((r) => r.getPath('markers/old-skill/.hermes-managed'))?.deleted, false)
  } finally {
    await f.close()
  }
})

test('archive: deterministic dir conflicts (-stamp, -2), exact restore picks newest or an explicit dir; bundled markers round-trip', async () => {
  const f = await makeFixture()
  try {
    const fixed = 1_700_000_500_000
    const stamp = new Date(fixed + 1).toISOString().replace(/[-:T]/g, '').slice(0, 14)
    const v1 = skillMd('dup', 'v1')
    const v2 = skillMd('dup', 'v2')
    const v3 = skillMd('dup', 'v3')
    for (const [label, content] of [['1', v1], ['2', v2], ['3', v3]] as const) {
      await f.writer.execute(call(MODEL, 'create', { name: 'dup', content }))
      recordRead(f, MODEL, 'dup')
      f.setNow(fixed)
      const res = await f.writer.execute(call(MODEL, 'delete', { name: 'dup', summary: `archive ${label}` }))
      assert.ok(res.txId)
    }
    const dirs = [...new Set(f.home.read((r) => r.listPaths({ kind: 'archive', skillId: 'dup' }).map((row) => row.path.split('/')[1])))].sort()
    assert.deepEqual(dirs, [`dup-${stamp}-2`, `dup-${stamp}`, 'dup'].sort())
    assert.equal(f.archive.readArchived('dup')?.content ?? null, v3)
    // explicit bad dir → ARCHIVE_MISSING.
    const missing = throwsWith(() => f.archive.planRestore({ actor: USER, origin: 'command', skillId: 'dup', archiveDir: 'nope' }), 'ARCHIVE_MISSING')
    assert.equal(missing.params.archiveDir, 'nope')
    // restore with no dir given → newest archive (v3); the older v2 archive becomes the newest remaining.
    const latest = f.archive.planRestore({ actor: USER, origin: 'command', skillId: 'dup' })
    assert.ok(latest.plan)
    assert.equal(latest.plan.meta?.restore && (latest.plan.meta.restore as { archiveDir: string }).archiveDir, `dup-${stamp}-2`)
    await f.home.apply(latest.plan)
    assert.equal(f.skill.read('dup'), v3)
    assert.equal(f.archive.readArchived('dup')?.content ?? null, v2)
    // live target blocks restore; archive missing rejects.
    const exists = throwsWith(() => f.archive.planRestore({ actor: USER, origin: 'command', skillId: 'dup' }), 'SKILL_ALREADY_EXISTS')
    assert.equal(exists.params.skillId, 'dup')
    assert.equal(f.skill.read('dup'), v3)

    // bundled marker round-trip: system+allowBundled archives, restore rebuilds `.bundled`, protection is back.
    await f.writer.execute(call(MODEL, 'create', { name: 'bound2', content: skillMd('bound2', '## Body\n\nbody-sentinel') }))
    await seedWrite(f, 'markers/bound2/.bundled', '')
    const bundledPlan = f.archive.planArchive({ actor: SYSTEM, origin: 'system', skillId: 'bound2', allowBundled: true })
    assert.ok(bundledPlan.plan)
    await f.home.apply(bundledPlan.plan)
    assert.equal(f.archive.readArchived('bound2')?.content ?? null, skillMd('bound2', '## Body\n\nbody-sentinel'))
    assert.equal(f.archive.readArchived('bound2')?.markers[0], '.bundled')
    const back = f.archive.planRestore({ actor: SYSTEM, origin: 'system', skillId: 'bound2' })
    assert.ok(back.plan)
    await f.home.apply(back.plan)
    assert.equal(f.home.read((r) => r.getPath('markers/bound2/.bundled'))?.contentHash, sha256Hex(''))
    const guarded = await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'bound2', old_string: 'body-sentinel', new_string: 'x', summary: 'x' })), 'PROTECTED')
    assert.equal(guarded.params.reason, 'bundled')
  } finally {
    await f.close()
  }
})

test('archive: un-archive is undoable as a whole tx; restore without archive and duplicate archive targets are refused', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'undoable', content: skillMd('undoable', 'u1') }))
    await f.writer.execute(call(MODEL, 'write_file', { name: 'undoable', file_path: 'references/a.md', file_content: 'a\n' }))
    recordRead(f, MODEL, 'undoable')
    const archived = await f.writer.execute(call(MODEL, 'delete', { name: 'undoable', summary: 'archive for undo' }))
    assert.ok(archived.txId)
    assert.equal(f.skill.read('undoable'), null)

    // `undo` of the archive tx: the generic history derivation reverses archive writes and skill deletes.
    const undo = f.history.buildUndoPlan({ txId: archived.txId, actor: USER })
    assert.ok(undo.plan)
    assert.equal(undo.plan.kind, 'undo')
    await f.home.apply(undo.plan)
    assert.equal(f.skill.read('undoable'), skillMd('undoable', 'u1'))
    assert.equal(f.skill.readSupport('undoable', 'references/a.md'), 'a\n')
    assert.equal(f.home.read((r) => r.listPaths({ prefix: 'archive/undoable/' }).length), 0)

    // restore refuses a missing archive and a live target.
    const noArchive = throwsWith(() => f.archive.planRestore({ actor: USER, origin: 'command', skillId: 'undoable' }), 'ARCHIVE_MISSING')
    assert.equal(noArchive.params.skillId, 'undoable')
    // archive it again, recreate the live skill, then restore → target exists.
    recordRead(f, MODEL, 'undoable')
    await f.writer.execute(call(MODEL, 'delete', { name: 'undoable', summary: 'archive twice' }))
    await f.writer.execute(call(MODEL, 'create', { name: 'undoable', content: skillMd('undoable', 'live') }))
    const blocked = throwsWith(() => f.archive.planRestore({ actor: USER, origin: 'command', skillId: 'undoable' }), 'SKILL_ALREADY_EXISTS')
    assert.equal(blocked.params.skillId, 'undoable')
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* Extract: two-step (approval off)                                    */
/* ================================================================== */

const SRC_BODY = '## Overview\n\nsee references/shared.md\n\n## Details\n\nsee references/shared.md and references/excl.md'
const TGT_BODY = '## Base\n\nbase'

async function seedExtractPair(f: F): Promise<void> {
  await f.writer.execute(call(MODEL, 'create', { name: 'src', content: skillMd('src', SRC_BODY) }))
  await f.writer.execute(call(MODEL, 'write_file', { name: 'src', file_path: 'references/shared.md', file_content: '# Shared\n\nshared body\n' }))
  await f.writer.execute(call(MODEL, 'write_file', { name: 'src', file_path: 'references/excl.md', file_content: '# Excl\n\nexcl body\n' }))
  await f.writer.execute(call(AGENT, 'create', { name: 'tgt', content: skillMd('tgt', TGT_BODY) }, 'subagent'))
  await f.writer.execute(call(AGENT, 'write_file', { name: 'tgt', file_path: 'references/shared.md', file_content: '# Target shared\n' }, 'subagent'))
}

test('extract (approval off): staged then auto-applied; shared copied / exclusive moved, citations rewritten, target support baselines carried by anchors, evidence observed', async () => {
  const f = await makeFixture()
  try {
    await seedExtractPair(f)
    const staged = await f.writer.execute(call(MODEL, 'extract', { name: 'src', extract: [{ heading: 'Details', to_skill: 'tgt' }], owner_covers: true, summary: 'extract details' }))
    assert.equal(staged.ok, true)
    assert.equal(staged.pending, false)
    assert.ok(staged.proposal_id)
    assert.equal(staged.skills.length, 0)
    const proposal = f.home.read((r) => r.getProposal(staged.proposal_id as string))!
    assert.equal(proposal.status, 'pending')
    assert.equal(proposal.kind, 'skill.extract')
    assert.equal(proposal.createdBy.id, MODEL.id)
    const plan = proposal.plan!
    assert.equal(plan.policy.pendingOnly, true)
    assert.equal(plan.policy.requiresApproval, false)
    assert.deepEqual(plan.policy.reasons, ['extract-two-step'])
    const draft = plan.meta?.extract as { support: { shared: Array<{ from: string; to: string }>; exclusive: Array<{ from: string; to: string }> }; targetSupportAnchors: Array<{ to: string; expectedHash: string | null }> }
    assert.deepEqual(draft.support.shared.map((m) => [m.from, m.to]), [['references/shared.md', 'references/src-shared.md']])
    assert.deepEqual(draft.support.exclusive.map((m) => [m.from, m.to]), [['references/excl.md', 'references/excl.md']])
    assert.deepEqual(draft.targetSupportAnchors.map((a) => [a.to, a.expectedHash]).sort(), [['references/excl.md', null], ['references/src-shared.md', null]])
    assert.deepEqual(plan.ops.map((op) => `${op.op}:${op.path}`).sort(), [
      'delete:skills/src/references/excl.md',
      'write:skills/src/SKILL.md',
      'write:skills/tgt/SKILL.md',
      'write:skills/tgt/references/excl.md',
      'write:skills/tgt/references/src-shared.md',
    ])
    // target support baselines are absent → not in inputs (support hashes must be non-null; CS-11 via anchors/expectedBefore).
    assert.ok(plan.inputs.every((input) => !input.paths.includes('skills/tgt/references/excl.md')))
    assert.ok(plan.inputs.every((input) => !input.paths.includes('skills/tgt/references/src-shared.md')))
    // nothing written by the proposal step.
    assert.equal(f.skill.read('tgt'), skillMd('tgt', TGT_BODY))

    // forged policy on the stored plan: pendingOnly=false is refused; pendingOnly=true without the two-step reason is refused.
    const noPendingOnly = validatePlanShape({ ...plan, policy: { requiresApproval: false, pendingOnly: false, reasons: ['extract-two-step'] } })
    assert.equal((await rejectsWith(f.home.apply(noPendingOnly), 'PLAN_INVALID')).params.reason, 'extract-pending-only-required')
    const noReasons = validatePlanShape({ ...plan, policy: { requiresApproval: false, pendingOnly: true, reasons: [] } })
    assert.equal((await rejectsWith(f.home.propose(noReasons), 'PLAN_INVALID')).params.reason, 'extract-policy-reasons')

    // second step: same actor → auto approve via the narrow DCR-G1b-04 exception.
    const resumed = await f.writer.execute(call(MODEL, 'extract', { proposal_id: staged.proposal_id }))
    assert.equal(resumed.pending, false)
    assert.ok(resumed.txId)
    assert.equal(f.home.read((r) => r.getProposal(staged.proposal_id as string))?.status, 'applied')
    // target: base preserved, Details appended with rewritten root-view citations.
    assert.equal(f.skill.read('tgt'), `---\nname: tgt\ndescription: "skill tgt"\n---\n\n# tgt\n\n## Base\n\nbase\n\n## Details\n\nsee references/src-shared.md and references/excl.md\n`)
    // shared: copied to target (re-homed) and kept in source; exclusive: moved (target copy + source delete).
    assert.equal(f.skill.readSupport('tgt', 'references/src-shared.md'), '# Shared\n\nshared body\n')
    assert.equal(f.skill.readSupport('tgt', 'references/excl.md'), '# Excl\n\nexcl body\n')
    assert.equal(f.skill.readSupport('tgt', 'references/shared.md'), '# Target shared\n', 'target own support untouched')
    assert.equal(f.skill.readSupport('src', 'references/shared.md'), '# Shared\n\nshared body\n')
    assert.equal(f.skill.readSupport('src', 'references/excl.md'), null)
    // source: section replaced by the pointer; Overview keeps its citation untouched.
    assert.equal(f.skill.read('src'), `---\nname: src\ndescription: "skill src"\n---\n\n# src\n\n## Overview\n\nsee references/shared.md\n\nThis capability now lives in tgt; project-specific facts stay here.\n`)
    // write-observed evidence for both written skills and target supports lets the model keep editing.
    const tgtNow = f.skill.read('tgt') as string
    assert.equal(f.home.evidence.get(MODEL, 'skill:tgt')?.hash, sha256Hex(tgtNow))
    assert.equal(f.home.evidence.get(MODEL, 'skill:src')?.hash, sha256Hex(f.skill.read('src') as string))
    assert.equal(f.home.evidence.get(MODEL, 'support:tgt:references/excl.md')?.hash, sha256Hex('# Excl\n\nexcl body\n'))
    const followUp = await f.writer.execute(call(MODEL, 'patch', { name: 'tgt', old_string: '## Base\n\nbase', new_string: '## Base\n\nbase2', summary: 'edit after extract' }))
    assert.ok(followUp.txId)
    assert.ok((f.skill.read('tgt') as string).includes('base2'))
    // resume again: the proposal is no longer pending.
    await rejectsWith(f.writer.execute(call(MODEL, 'extract', { proposal_id: staged.proposal_id })), 'PROPOSAL_NOT_PENDING')
  } finally {
    await f.close()
  }
})

test('extract: owner-gap/target-missing, protection, item and actor argument errors', async () => {
  const f = await makeFixture()
  try {
    await seedExtractPair(f)
    await f.writer.execute(call(MODEL, 'create', { name: 'plain', content: skillMd('plain', 'plain body') }))
    const base = { name: 'src', extract: [{ heading: 'Details', to_skill: 'tgt' }], owner_covers: true, summary: 'x' }

    // owner-gap: target missing, or target exists but coverage is not asserted.
    const missingTarget = await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, extract: [{ heading: 'Details', to_skill: 'ghost' }] })), 'EXTRACT_OWNER_GAP')
    assert.equal(missingTarget.params.reason, 'target-missing')
    const notCovered = await rejectsWith(f.writer.execute(call(MODEL, 'extract', { name: 'src', extract: [{ heading: 'Details', to_skill: 'tgt' }], summary: 'x' })), 'EXTRACT_OWNER_GAP')
    assert.equal(notCovered.params.reason, 'owner-not-covered')

    // target must be managed (`.hermes-managed`).
    const notManaged = await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, extract: [{ heading: 'Details', to_skill: 'plain' }] })), 'PROTECTED')
    assert.equal(notManaged.params.reason, 'not-managed')

    // source / heading / item shape errors.
    await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, name: 'ghost' })), 'SKILL_NOT_FOUND')
    const missingHeading = await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, extract: [{ heading: 'Nope', to_skill: 'tgt' }] })), 'PLAN_INVALID')
    assert.equal(missingHeading.params.reason, 'heading-missing')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, extract: [{ heading: 'Details', to_skill: '' }] })), 'PLAN_INVALID')).params.reason, 'heading-and-to-skill-required')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, extract: [{ heading: 'Details', to_skill: 'tgt' }, { heading: 'Overview', to_skill: 'plain' }] })), 'PLAN_INVALID')).params.reason, 'single-target')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, extract: [{ heading: 'Details', to_skill: 'tgt', to_heading: 'Renamed' }] })), 'PLAN_INVALID')).params.reason, 'to-heading-unsupported')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, extract: [{ heading: 'Details', to_skill: 'tgt', start: 'x' }] })), 'PLAN_INVALID')).params.reason, 'anchor-pair')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { ...base, name: 'tgt' })), 'PLAN_INVALID')).params.reason, 'extract-source-equals-target')
    // background review may not extract; user/system actors are not extract actors.
    recordRead(f, AGENT, 'src')
    assert.equal((await rejectsWith(f.writer.execute(call(AGENT, 'extract', { ...base }, 'background_review')), 'PLAN_INVALID')).params.reason, 'extract-not-in-background-review')
    assert.equal((await rejectsWith(f.writer.execute(call(USER, 'extract', { ...base }, 'command')), 'PLAN_INVALID')).params.reason, 'extract-actor-not-eligible')
    // no proposal was staged by any refusal.
    assert.equal(f.skill.read('tgt'), skillMd('tgt', TGT_BODY))
    assert.equal(f.skill.read('src'), skillMd('src', SRC_BODY))
  } finally {
    await f.close()
  }
})

test('extract: CS-11 target-support baseline change surfaces as SUPPORT_CHANGED, marks the proposal stale, and never overwrites the intruder', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'src2', content: skillMd('src2', '## Overview\n\nkeep\n\n## Details\n\nsee references/excl.md') }))
    await f.writer.execute(call(MODEL, 'write_file', { name: 'src2', file_path: 'references/excl.md', file_content: '# Excl\n\nexcl body\n' }))
    await f.writer.execute(call(AGENT, 'create', { name: 'tgt2', content: skillMd('tgt2', TGT_BODY) }, 'subagent'))
    const staged = await f.writer.execute(call(MODEL, 'extract', { name: 'src2', extract: [{ heading: 'Details', to_skill: 'tgt2' }], owner_covers: true, summary: 'extract details' }))
    assert.ok(staged.proposal_id)
    // intruder writes the destination support after the plan (target support absent at plan time).
    await rawWrite(f, 'skills/tgt2/references/excl.md', '# intruder\n')
    const changed = await rejectsWith(f.writer.execute(call(MODEL, 'extract', { proposal_id: staged.proposal_id })), 'SUPPORT_CHANGED')
    assert.equal(changed.params.reason, 'support-changed')
    assert.equal(changed.params.proposalId, staged.proposal_id)
    // no write: intruder kept, target body untouched, source untouched, proposal stale.
    assert.equal(f.skill.readSupport('tgt2', 'references/excl.md'), '# intruder\n')
    assert.equal(f.skill.read('tgt2'), skillMd('tgt2', TGT_BODY))
    assert.equal(f.skill.read('src2'), skillMd('src2', '## Overview\n\nkeep\n\n## Details\n\nsee references/excl.md'))
    assert.equal(f.skill.readSupport('src2', 'references/excl.md'), '# Excl\n\nexcl body\n')
    assert.equal(f.home.read((r) => r.getProposal(staged.proposal_id as string))?.status, 'stale')
    // retrying the stale proposal keeps refusing.
    await rejectsWith(f.writer.execute(call(MODEL, 'extract', { proposal_id: staged.proposal_id })), 'PROPOSAL_NOT_PENDING')
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* Extract: approval on / forged resume                                */
/* ================================================================== */

test('extract (approval on): proposal stays pending on resume; forged actor/kind/policy are refused; operator approval applies it', async () => {
  const f = await makeFixture({ config: { 'evolution-approval.enabled': true } })
  try {
    // creates stage too: approve them as the operator.
    const created = []
    for (const [name, body, actor] of [['src', SRC_BODY, MODEL], ['tgt', TGT_BODY, AGENT], ['plain', 'plain', MODEL]] as const) {
      const res = await f.writer.execute(call(actor, 'create', { name, content: skillMd(name, body) }, actor === AGENT ? 'subagent' : 'foreground'))
      assert.equal(res.pending, true)
      created.push(res.proposalId as string)
    }
    for (const pid of created) assert.equal((await f.home.decide(pid, 'approve', USER)).status, 'applied')
    for (const [rel, content] of [['references/shared.md', '# Shared\n\nshared body\n'], ['references/excl.md', '# Excl\n\nexcl body\n']] as const) {
      const stagedWrite = await f.writer.execute(call(MODEL, 'write_file', { name: 'src', file_path: rel, file_content: content }))
      assert.equal(stagedWrite.pending, true, 'approval on stages support writes too')
      assert.equal((await f.home.decide(stagedWrite.proposalId as string, 'approve', USER)).status, 'applied')
    }
    recordRead(f, MODEL, 'src')
    const staged = await f.writer.execute(call(MODEL, 'extract', { name: 'src', extract: [{ heading: 'Details', to_skill: 'tgt' }], owner_covers: true, summary: 'extract details' }))
    assert.equal(staged.pending, true, 'approval on → staged extract requires approval')
    assert.ok(staged.proposal_id)
    assert.equal(f.home.read((r) => r.getProposal(staged.proposal_id as string))?.status, 'pending')
    assert.equal(f.skill.read('tgt'), skillMd('tgt', TGT_BODY))

    // resume never auto-approves while approval is on.
    const pending = await f.writer.execute(call(MODEL, 'extract', { proposal_id: staged.proposal_id }))
    assert.equal(pending.pending, true)
    assert.equal(f.home.read((r) => r.getProposal(staged.proposal_id as string))?.status, 'pending')
    assert.equal(f.skill.read('tgt'), skillMd('tgt', TGT_BODY))

    // forged actor: a different model actor or a user actor cannot resume someone else's proposal.
    const otherActor = await rejectsWith(f.writer.execute(call(MODEL_B, 'extract', { proposal_id: staged.proposal_id })), 'PLAN_INVALID')
    assert.equal(otherActor.params.reason, 'extract-actor-mismatch')
    const userActor = await rejectsWith(f.writer.execute(call(USER, 'extract', { proposal_id: staged.proposal_id }, 'command')), 'PLAN_INVALID')
    assert.equal(userActor.params.reason, 'extract-actor-not-eligible')

    // forged kind: a pending proposal of another kind created by the same actor is not resumable as extract.
    recordRead(f, MODEL, 'tgt')
    const update = await f.writer.execute(call(MODEL, 'update', { name: 'tgt', content: skillMd('tgt', 'other') }))
    assert.equal(update.pending, true)
    const wrongKind = await rejectsWith(f.writer.execute(call(MODEL, 'extract', { proposal_id: update.proposalId })), 'PLAN_INVALID')
    assert.equal(wrongKind.params.reason, 'extract-proposal-kind')
    await f.home.decide(update.proposalId as string, 'cancel', USER)

    // forged policy: the stored plan requires approval → resume only reports pending (covered above); reject leaves it non-applicable.
    await f.home.decide(staged.proposal_id as string, 'reject', USER)
    const afterReject = await rejectsWith(f.writer.execute(call(MODEL, 'extract', { proposal_id: staged.proposal_id })), 'PROPOSAL_NOT_PENDING')
    assert.equal(afterReject.params.status, 'rejected')
    assert.equal(f.skill.read('tgt'), skillMd('tgt', TGT_BODY), 'target unchanged through refusals')

    // fresh proposal, operator approves → applied; then resume reports not-pending, never re-applies.
    const staged2 = await f.writer.execute(call(MODEL, 'extract', { name: 'src', extract: [{ heading: 'Details', to_skill: 'tgt' }], owner_covers: true, summary: 'extract details' }))
    assert.equal(staged2.pending, true)
    assert.equal((await f.home.decide(staged2.proposal_id as string, 'approve', USER)).status, 'applied')
    assert.ok((f.skill.read('tgt') as string).includes('## Details'))
    const again = await rejectsWith(f.writer.execute(call(MODEL, 'extract', { proposal_id: staged2.proposal_id })), 'PROPOSAL_NOT_PENDING')
    assert.equal(again.params.status, 'applied')
  } finally {
    await f.close()
  }
})

test('extract: enabling approval after staging blocks auto-resume; if approval is off the same flow auto-applies', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'src', content: skillMd('src', SRC_BODY) }))
    await f.writer.execute(call(MODEL, 'write_file', { name: 'src', file_path: 'references/shared.md', file_content: '# Shared\n\nshared body\n' }))
    await f.writer.execute(call(MODEL, 'write_file', { name: 'src', file_path: 'references/excl.md', file_content: '# Excl\n\nexcl body\n' }))
    await f.writer.execute(call(AGENT, 'create', { name: 'tgt', content: skillMd('tgt', TGT_BODY) }, 'subagent'))
    const staged = await f.writer.execute(call(MODEL, 'extract', { name: 'src', extract: [{ heading: 'Details', to_skill: 'tgt' }], owner_covers: true, summary: 'extract details' }))
    assert.equal(staged.pending, false)
    const stored = f.home.read((r) => r.getProposal(staged.proposal_id as string))!.plan!
    assert.equal(stored.policy.requiresApproval, false)

    // approval is switched on after staging: resume must not auto-approve a pending extract.
    f.config['evolution-approval.enabled'] = true
    const pending = await f.writer.execute(call(MODEL, 'extract', { proposal_id: staged.proposal_id }))
    assert.equal(pending.pending, true)
    assert.equal(f.home.read((r) => r.getProposal(staged.proposal_id as string))?.status, 'pending')
    assert.equal(f.skill.read('tgt'), skillMd('tgt', TGT_BODY))

    // operator approve applies it; the same stored plan would not have applied itself.
    assert.equal((await f.home.decide(staged.proposal_id as string, 'approve', USER)).status, 'applied')
    assert.ok((f.skill.read('tgt') as string).includes('## Details'))
    assert.equal(f.home.evidence.get(MODEL, 'skill:tgt'), null, 'no write-observed evidence from an operator-approved tx (tool layer observes on replay)')
  } finally {
    await f.close()
  }
})
