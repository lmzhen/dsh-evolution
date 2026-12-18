import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { MODEL, makeFixture, rawWrite, recordRead, rejectsWith, skillMd } from './write-fixture.ts'
import { freshVault } from '../vault/helpers.ts'
import type { Actor } from '../../src/kernel/plan.ts'
import type { WriteOrigin } from '../../src/domain/skills/plan-common.ts'
import type { SkillManageRequest } from '../../src/domain/skills/skill-write-service.ts'

const call = (actor: Actor, action: string, args: Record<string, unknown>, origin: WriteOrigin = 'foreground'): SkillManageRequest => ({
  actor,
  origin,
  args: { action, ...args },
})

test('protection matrix is enforced on real VaultHome write paths', async () => {
  const f = await makeFixture({ config: { 'curator.protectedSkillNames': ['guarded'] } })
  try {
    const pinnedBody = skillMd('pinned', 'Body v1.')
    await f.writer.execute(call(MODEL, 'create', { name: 'pinned', content: pinnedBody }))
    await f.writer.execute(call(MODEL, 'pin', { name: 'pinned' }))
    recordRead(f, MODEL, 'pinned')
    const deniedPinned = await rejectsWith(
      f.writer.execute(call(MODEL, 'update', { name: 'pinned', content: skillMd('pinned', 'hacked') }, 'background_review')),
      'PROTECTED',
    )
    assert.equal(deniedPinned.params.reason, 'pinned')
    assert.equal(f.skill.read('pinned'), pinnedBody)
    assert.ok((await f.writer.execute(call(MODEL, 'update', { name: 'pinned', content: skillMd('pinned', 'Body v2.') }, 'foreground'))).txId)

    const guardedBody = skillMd('guarded', 'Original.')
    await f.writer.execute(call(MODEL, 'create', { name: 'guarded', content: guardedBody }))
    recordRead(f, MODEL, 'guarded')
    const deniedName = await rejectsWith(
      f.writer.execute(call(MODEL, 'update', { name: 'guarded', content: skillMd('guarded', 'Subagent write.') }, 'subagent')),
      'PROTECTED',
    )
    assert.equal(deniedName.params.reason, 'protected-name')
    assert.equal(f.skill.read('guarded'), guardedBody)

    const bundledBody = skillMd('bundled', 'Original.')
    await f.writer.execute(call(MODEL, 'create', { name: 'bundled', content: bundledBody }))
    await rawWrite(f, 'markers/bundled/.bundled', '')
    recordRead(f, MODEL, 'bundled')
    const deniedSupport = await rejectsWith(
      f.writer.execute(call(MODEL, 'write_file', { name: 'bundled', file_path: 'references/a.md', file_content: 'support' })),
      'PROTECTED',
    )
    assert.equal(deniedSupport.params.reason, 'bundled')
    assert.equal(f.skill.readSupport('bundled', 'references/a.md'), null)

    await f.writer.execute(call(MODEL, 'create', { name: 'pin-me', content: skillMd('pin-me', 'Body.') }))
    const deniedPin = await rejectsWith(
      f.writer.execute(call(MODEL, 'pin', { name: 'pin-me' }, 'background_review')),
      'PROTECTED',
    )
    assert.equal(deniedPin.params.reason, 'background-review')
  } finally {
    await f.close()
  }
})

test('forged legacy plans are rejected before apply (origin and approval policy)', async () => {
  const f = await makeFixture()
  try {
    const base = {
      baseRevision: f.home.revision(), actor: MODEL, title: 'x', rationale: 'x', ops: [], events: [], preview: { files: [] },
    }
    const wrongOrigin = f.home.validatePlan({
      ...base, kind: 'skill.update', policy: { requiresApproval: false, pendingOnly: false, reasons: [] }, meta: { origin: 'command' },
    } as never)
    assert.equal(wrongOrigin.ok, false)
    assert.equal(wrongOrigin.issues[0]?.code, 'PLAN_INVALID')
    const approval = f.home.validatePlan({
      ...base, kind: 'skill.pin', policy: { requiresApproval: true, pendingOnly: false, reasons: [] }, meta: { origin: 'foreground' },
    } as never)
    assert.equal(approval.ok, false)
    assert.equal(approval.issues[0]?.code, 'PLAN_INVALID')
    const unknown = f.home.validatePlan({ ...base, kind: 'proposal.forged', policy: { requiresApproval: false, pendingOnly: false, reasons: [] }, meta: { origin: 'foreground' } } as never)
    assert.equal(unknown.ok, false)
    const emptyPin = f.home.validatePlan({ ...base, kind: 'skill.pin', policy: { requiresApproval: false, pendingOnly: false, reasons: [] }, meta: { origin: 'foreground' } } as never)
    assert.equal(emptyPin.ok, false)
    const missingExtract = f.home.validatePlan({
      ...base, kind: 'skill.extract', ops: [{ op: 'write', path: 'skills/demo/SKILL.md' }],
      policy: { requiresApproval: false, pendingOnly: true, reasons: ['extract-two-step'] }, meta: { origin: 'foreground' },
    } as never)
    assert.equal(missingExtract.ok, false)
  } finally {
    await f.close()
  }
})

test('setAttrs proposal rejects concurrent attrs mutation with STALE', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'demo', content: skillMd('demo', 'Body.') }))
    const plan = {
      kind: 'skill.pin', baseRevision: f.home.revision(), actor: { type: 'user', id: 'u1' }, title: 'pin', rationale: 'pin', summary: 'pin',
      ops: [{ op: 'write', path: 'markers/demo/.pinned', pathKind: 'marker', skillId: 'demo', content: { hash: sha256Hex(''), kind: 'marker', text: '' }, expectedBefore: null }],
      events: [], preview: { files: [] }, policy: { requiresApproval: false, pendingOnly: false, reasons: [] }, meta: { origin: 'user' },
    }
    const proposed = await f.home.propose(plan as never)
    await rawWrite(f, 'markers/demo/.bundled', '')
    await rejectsWith(f.home.decide(proposed.proposalId, 'approve', { type: 'user', id: 'u1' }), 'PROPOSAL_STALE')
    const entry = f._vault!.snapshot().manifest.entries.find((item) => item.path === 'skills/demo/SKILL.md')
    assert.equal(entry?.attrs?.pinned, undefined)
    assert.equal(entry?.attrs?.bundled, true)
  } finally {
    await f.close()
  }
})

test('Vault commit rejects stale base instead of overwriting newer state', async () => {
  const { vault } = await freshVault()
  try {
    const first = vault.putText('one', 'other')
    await vault.commit({ base: 0, intent: 'seed', summary: 'first', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: first }] }, { actor: { kind: 'human', id: 'u1' }, origin: 'ui' })
    const second = vault.putText('two', 'other')
    await assert.rejects(
      () => vault.commit({ base: 0, intent: 'seed', summary: 'stale', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: second }] }, { actor: { kind: 'human', id: 'u1' }, origin: 'ui' }),
      (error: { code?: string }) => error.code === 'STALE',
    )
  } finally { vault.close() }
})
