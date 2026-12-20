import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { AGENT, MODEL, MODEL_B, USER, makeFixture, rawWrite, recordRead, recordSupportRead, rejectsWith, skillMd } from './write-fixture.ts'
import type { Actor } from '../../src/kernel/plan.ts'
import type { WriteOrigin } from '../../src/domain/skills/plan-common.ts'
import type { SkillManageRequest } from '../../src/domain/skills/skill-write-service.ts'

const call = (actor: Actor, action: string, args: Record<string, unknown>, origin: WriteOrigin = 'foreground', extra: Record<string, unknown> = {}): SkillManageRequest => ({
  ...extra,
  actor,
  origin,
  args: { action, ...args },
})

/* ================================================================== */
/* Happy paths, exact bytes, noops                                     */
/* ================================================================== */

test('actions: create/update/patch(body|section|support)/write_file/remove_file/pin/unpin write exact bytes, emit events, and noops write nothing', async () => {
  const f = await makeFixture()
  try {
    const v1 = skillMd('demo', 'Body v1.')
    assert.equal((await f.writer.execute(call(MODEL, 'create', { name: 'demo', content: v1 }))).txId !== undefined, true)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), v1)
    assert.equal(f.skill.read('demo'), v1)
    assert.equal(f.confirmCalls.length, 0, 'default confirm mode is auto (never asks)')
    const events = () => f.home.read((r) => r.listEvents({ types: ['skill.changed'], limit: 100 }))
    assert.ok(events().some((e) => e.payload.action === 'created' && e.payload.skillId === 'demo' && e.payload.hash === sha256Hex(v1)))

    // update: full replacement, on-disk bytes = trimEnd + '\n'.
    const v2 = skillMd('demo', 'Body v2.')
    assert.ok((await f.writer.execute(call(MODEL, 'update', { name: 'demo', content: `${v2}\n\n` }))).txId)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), v2)
    assert.ok(events().some((e) => e.payload.action === 'updated' && e.payload.hash === sha256Hex(v2)))

    // patch: literal first-only vs replace_all.
    const multi = skillMd('multi', 'alpha token beta token gamma')
    await f.writer.execute(call(MODEL, 'create', { name: 'multi', content: multi }))
    const first = await f.writer.execute(call(MODEL, 'patch', { name: 'multi', old_string: 'token', new_string: 'TOKEN', summary: 'first token' }))
    assert.ok(first.txId)
    assert.ok(first.message.includes('FIRST of 2'))
    assert.equal(f.skill.read('multi'), skillMd('multi', 'alpha TOKEN beta token gamma'))
    const all = await f.writer.execute(call(MODEL, 'patch', { name: 'multi', old_string: 'token', new_string: 'X', replace_all: true, summary: 'all tokens' }))
    assert.ok(all.txId)
    assert.equal(f.skill.read('multi'), skillMd('multi', 'alpha TOKEN beta X gamma'))

    // section patch: whole H2 replaced, heading kept.
    const sect = skillMd('sect', '## One\n\nold one\n\n## Two\n\nold two')
    await f.writer.execute(call(MODEL, 'create', { name: 'sect', content: sect }))
    const sec = await f.writer.execute(call(MODEL, 'patch', { name: 'sect', section: { heading: 'One', content: '\nnew one\n' }, summary: 'edit section one' }))
    assert.ok(sec.txId)
    assert.equal(f.skill.read('sect'), skillMd('sect', '## One\n\nnew one\n\n## Two\n\nold two'))
    // sub-block anchors: replace only the anchored lines.
    const sub = await f.writer.execute(call(MODEL, 'patch', { name: 'sect', section: { heading: 'Two', start: 'old two', end: 'old two', content: 'sub two' }, summary: 'edit sub block' }))
    assert.ok(sub.txId)
    assert.equal(f.skill.read('sect'), skillMd('sect', '## One\n\nnew one\n\n## Two\n\nsub two'))

    // support: write_file stores as-is; patch normalizes to trimEnd+'\n'; remove_file deletes.
    await f.writer.execute(call(MODEL, 'create', { name: 'sup', content: skillMd('sup', 'body') }))
    assert.ok((await f.writer.execute(call(MODEL, 'write_file', { name: 'sup', file_path: 'references/a.md', file_content: 'v1\n\n' }))).txId)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'sup', 'references', 'a.md'), 'utf8'), 'v1\n\n')
    assert.ok((await f.writer.execute(call(MODEL, 'patch', { name: 'sup', file_path: 'references/a.md', old_string: 'v1', new_string: 'v2', summary: 'support patch' }))).txId)
    assert.equal(f.skill.readSupport('sup', 'references/a.md'), 'v2\n')
    const removed = await f.writer.execute(call(MODEL, 'remove_file', { name: 'sup', file_path: 'references/a.md' }))
    assert.ok(removed.txId)
    assert.equal(f.skill.readSupport('sup', 'references/a.md'), null)
    assert.equal(existsSync(join(f.paths.skillsRoot, 'sup', 'references', 'a.md')), false)

    // pin / unpin write the marker on disk.
    const pinned = await f.writer.execute(call(MODEL, 'pin', { name: 'demo' }))
    assert.ok(pinned.txId)
    assert.equal(existsSync(join(f.paths.skillsRoot, 'demo', '.pinned')), true)
    assert.equal(f.home.read((r) => r.getPath('markers/demo/.pinned'))?.contentHash, sha256Hex(''))
    assert.ok((await f.writer.execute(call(MODEL, 'unpin', { name: 'demo' }))).txId)
    assert.equal(existsSync(join(f.paths.skillsRoot, 'demo', '.pinned')), false)

    // write_file: new file needs no evidence; overwriting an unread support needs a read.
    assert.equal((await f.writer.execute(call(MODEL_B, 'write_file', { name: 'demo', file_path: 'references/fresh.md', file_content: 'fresh' }))).txId !== undefined, true)
    // MODEL did not write/read this support file (only MODEL_B did), so overwriting it is an unread overwrite.
    const unread = await rejectsWith(f.writer.execute(call(MODEL, 'write_file', { name: 'demo', file_path: 'references/fresh.md', file_content: 'overwrite' })), 'READ_REQUIRED')
    assert.equal(unread.params.resource, 'support:demo:references/fresh.md')
    recordSupportRead(f, MODEL_B, 'demo', 'references/fresh.md')
    assert.ok((await f.writer.execute(call(MODEL_B, 'write_file', { name: 'demo', file_path: 'references/fresh.md', file_content: 'overwrite' }))).txId)
    assert.equal(f.skill.readSupport('demo', 'references/fresh.md'), 'overwrite')

    // noops: no tx, no revision bump, no event.
    const rev = f.home.revision()
    const txCount = f.home.read((r) => r.listTx({ limit: 1000 }).length)
    assert.equal((await f.writer.execute(call(MODEL, 'update', { name: 'demo', content: v2 }))).noop, true)
    assert.equal((await f.writer.execute(call(MODEL, 'patch', { name: 'multi', old_string: 'X', new_string: 'X', summary: 'same' }))).noop, true)
    assert.equal((await f.writer.execute(call(MODEL, 'patch', { name: 'sect', section: { heading: 'One', content: '\nnew one\n' }, summary: 'same section' }))).noop, true)
    assert.equal((await f.writer.execute(call(MODEL, 'write_file', { name: 'sup', file_path: 'references/b.md', file_content: 'same\n' }))).txId !== undefined, true)
    assert.equal((await f.writer.execute(call(MODEL, 'write_file', { name: 'sup', file_path: 'references/b.md', file_content: 'same' }))).noop, true)
    assert.equal((await f.writer.execute(call(MODEL, 'pin', { name: 'demo' }))).txId !== undefined, true)
    assert.equal((await f.writer.execute(call(MODEL, 'pin', { name: 'demo' }))).noop, true)
    assert.equal((await f.writer.execute(call(MODEL, 'unpin', { name: 'demo' }))).txId !== undefined, true)
    assert.equal((await f.writer.execute(call(MODEL, 'unpin', { name: 'demo' }))).noop, true)
    const revAfterWrites = f.home.revision()
    const txAfterWrites = f.home.read((r) => r.listTx({ limit: 1000 }).length)
    assert.ok(revAfterWrites > rev)
    // now only noops remain:
    assert.equal((await f.writer.execute(call(MODEL, 'update', { name: 'demo', content: v2 }))).noop, true)
    assert.equal((await f.writer.execute(call(MODEL, 'patch', { name: 'multi', old_string: 'X', new_string: 'X', summary: 'same' }))).noop, true)
    assert.equal((await f.writer.execute(call(MODEL, 'write_file', { name: 'sup', file_path: 'references/b.md', file_content: 'same' }))).noop, true)
    assert.equal(f.home.revision(), revAfterWrites)
    assert.equal(f.home.read((r) => r.listTx({ limit: 1000 }).length), txAfterWrites)
    void txCount
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* Argument / edit errors                                              */
/* ================================================================== */

test('errors: patch/section/support/restructure parameter and edit errors carry stable typed codes', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'demo', content: skillMd('demo', 'hello world') }))
    await f.writer.execute(call(MODEL, 'create', { name: 'dup', content: skillMd('dup', '## Same\n\na\n\n## Same\n\nb') }))
    await f.writer.execute(call(MODEL, 'write_file', { name: 'demo', file_path: 'references/a.md', file_content: 'support body' }))
    // case-variant collision is refused at plan time (never relies on filesystem case rules).
    await rawWrite(f, 'skills/CaseOnly/SKILL.md', '---\nname: CaseOnly\ndescription: "x"\n---\n\n# CaseOnly\n\nx\n')
    const variant = await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'caseonly', content: skillMd('caseonly', 'x') })), 'SKILL_ALREADY_EXISTS')
    assert.equal(variant.params.conflict, 'CaseOnly')

    // patch: missing fields / bad edit anchors.
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', new_string: 'x', summary: 'x' })), 'PLAN_INVALID')).params.field, 'old_string')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', old_string: 'hello', summary: 'x' })), 'PLAN_INVALID')).params.field, 'new_string')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', old_string: '   ', new_string: 'x', summary: 'x' })), 'SKILL_INVALID')).params.reason, 'old-string-empty')
    const miss = await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', old_string: 'not there', new_string: 'x', summary: 'x' })), 'SKILL_EDIT_NOT_FOUND')
    assert.equal(miss.params.reason, 'old-string-missing')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'ghost', old_string: 'a', new_string: 'b', summary: 'x' })), 'SKILL_NOT_FOUND')).params.skillId, 'ghost')

    // patch section: missing/ambiguous heading, anchor pair, section+file_path mutex.
    const secMiss = await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', section: { heading: 'Nope', content: 'x' }, summary: 'x' })), 'SKILL_EDIT_NOT_FOUND')
    assert.equal(secMiss.params.reason, 'heading-missing')
    const secAmb = await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'dup', section: { heading: 'Same', content: 'x' }, summary: 'x' })), 'SKILL_AMBIGUOUS_EDIT')
    assert.equal(secAmb.params.reason, 'heading-ambiguous')
    await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', section: { heading: 'X', content: 'x' }, file_path: 'references/a.md', summary: 'x' })), 'PLAN_INVALID')
    await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', section: { heading: 'X', content: 'x', start: 'a' }, summary: 'x' })), 'PLAN_INVALID')

    // patch support: missing file, missing old_string, bad support path.
    const noSupport = await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', file_path: 'references/none.md', old_string: 'a', new_string: 'b', summary: 'x' })), 'SKILL_NOT_FOUND')
    assert.equal(noSupport.params.path, 'references/none.md')
    const supMiss = await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', file_path: 'references/a.md', old_string: 'nope', new_string: 'b', summary: 'x' })), 'SKILL_EDIT_NOT_FOUND')
    assert.equal(supMiss.params.path, 'references/a.md')
    await rejectsWith(f.writer.execute(call(MODEL, 'write_file', { name: 'demo', file_path: '../escape.md', file_content: 'x' })), 'SKILL_INVALID')

    // write_file / remove_file / pin / unpin / delete / update arg checks.
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'write_file', { name: 'demo', file_path: 'references/b.md' })), 'PLAN_INVALID')).params.field, 'file_content')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'remove_file', { name: 'demo', file_path: 'references/none.md' })), 'SKILL_NOT_FOUND')).params.path, 'references/none.md')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'update', { name: 'demo' })), 'PLAN_INVALID')).params.field, 'content')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'pin', { name: 'ghost' })), 'SKILL_NOT_FOUND')).params.skillId, 'ghost')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'unpin', { name: 'ghost' })), 'SKILL_NOT_FOUND')).params.skillId, 'ghost')
    await rejectsWith(f.writer.execute(call(MODEL, 'delete', { name: 'demo', absorbed_into: 'demo', summary: 'x' })), 'PLAN_INVALID')
    const absorbedMissing = await rejectsWith(f.writer.execute(call(MODEL, 'delete', { name: 'demo', absorbed_into: 'nope', summary: 'x' })), 'SKILL_NOT_FOUND')
    assert.equal(absorbedMissing.params.skillId, 'nope')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'demo', content: skillMd('demo', 'x') })), 'SKILL_ALREADY_EXISTS')).params.skillId, 'demo')
    await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'other', content: skillMd('demo', 'x') })), 'SKILL_NAME_MISMATCH')
    await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'Bad_Name', content: skillMd('bad', 'x') })), 'PLAN_INVALID')
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* Restructure                                                         */
/* ================================================================== */

test('restructure: moves sections into new/existing references files, rewrites citations, replaces with pointers, and gates dangling refs', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'rest', content: skillMd('rest', '## Keep\n\nkeep body\n\n## Move one\n\nsee references/a.md\n\n## Move two\n\ntwo body') }))
    await f.writer.execute(call(MODEL, 'write_file', { name: 'rest', file_path: 'references/a.md', file_content: '# A\n\nvalue\n' }))

    const moved = await f.writer.execute(call(MODEL, 'restructure', {
      name: 'rest',
      restructure: [{ heading: 'Move one', to_file: 'references/one.md' }, { heading: 'Move two', to_file: 'references/one.md' }],
      summary: 'moved two sections',
    }))
    assert.ok(moved.txId)
    assert.equal(f.skill.read('rest'), `---\nname: rest\ndescription: "skill rest"\n---\n\n# rest\n\n## Keep\n\nkeep body\n\n> 详见 references/one.md\n\n> 详见 references/one.md\n`)
    // moved text keeps its trailing newline; the root-view citation is rewritten for the new file.
    assert.equal(f.skill.readSupport('rest', 'references/one.md'), '## Move one\n\nsee a.md\n\n\n## Move two\n\ntwo body\n')
    assert.ok(f.home.read((r) => r.listEvents({ types: ['skill.changed'], limit: 50 })).some((e) => e.payload.action === 'updated' && e.payload.hash === sha256Hex(f.skill.read('rest') as string)))

    // a second restructure appends into the existing destination (baseline = current bytes, no model read of the support file needed).
    const appended = await f.writer.execute(call(MODEL, 'restructure', { name: 'rest', restructure: [{ heading: 'Keep', to_file: 'references/one.md' }], summary: 'move keep' }))
    assert.ok(appended.txId)
    assert.equal(f.skill.readSupport('rest', 'references/one.md'), '## Move one\n\nsee a.md\n\n\n## Move two\n\ntwo body\n\n## Keep\n\nkeep body\n\n> 详见 one.md\n\n> 详见 one.md\n')
    assert.ok(!(f.skill.read('rest') as string).includes('keep body'))

    // dangling citation: moving a section whose `references/` target does not exist is refused.
    await f.writer.execute(call(MODEL, 'create', { name: 'bad', content: skillMd('bad', '## Move\n\nsee references/missing.md') }))
    const dangling = await rejectsWith(f.writer.execute(call(MODEL, 'restructure', { name: 'bad', restructure: [{ heading: 'Move', to_file: 'references/x.md' }], summary: 'move' })), 'PLAN_INVALID')
    assert.equal(dangling.params.reason, 'restructure-citations')
    assert.equal(f.skill.read('bad'), skillMd('bad', '## Move\n\nsee references/missing.md'))

    // refuse policy: moving a section that cites retained support files is refused.
    f.config['skill-authoring.citationPolicy'] = 'refuse'
    await f.writer.execute(call(MODEL, 'create', { name: 'ref', content: skillMd('ref', '## Keep\n\nk\n\n## Move\n\nsee references/a.md') }))
    await f.writer.execute(call(MODEL, 'write_file', { name: 'ref', file_path: 'references/a.md', file_content: 'a\n' }))
    const refused = await rejectsWith(f.writer.execute(call(MODEL, 'restructure', { name: 'ref', restructure: [{ heading: 'Move', to_file: 'references/x.md' }], summary: 'move' })), 'PLAN_INVALID')
    assert.equal(refused.params.reason, 'restructure-citations')
    delete f.config['skill-authoring.citationPolicy']

    // move shape / heading errors.
    await rejectsWith(f.writer.execute(call(MODEL, 'restructure', { name: 'rest', restructure: [{ heading: 'Keep', to_file: 'nope/y.md' }], summary: 'x' })), 'PLAN_INVALID')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'restructure', { name: 'rest', restructure: [{ heading: 'Nope', to_file: 'references/x.md' }], summary: 'x' })), 'SKILL_EDIT_NOT_FOUND')).params.reason, 'heading-missing')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'restructure', { name: 'rest', restructure: [] })), 'PLAN_INVALID')).params.reason, 'non-empty-array-required')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'restructure', { name: 'rest' })), 'PLAN_INVALID')).params.field, 'restructure')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'restructure', { name: 'rest', restructure: [{ heading: '', to_file: 'references/x.md' }], summary: 'x' })), 'PLAN_INVALID')).params.reason, 'args-restructure')
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* Approval gate                                                       */
/* ================================================================== */

test('approval: enabled stages writes as pending proposals; stageForeground/never/background review shape the gate; stale decide is refused', async () => {
  const f = await makeFixture({ config: { 'evolution-approval.enabled': true } })
  try {
    const createRes = await f.writer.execute(call(MODEL, 'create', { name: 'demo', content: skillMd('demo', 'v1') }))
    assert.equal(createRes.pending, true)
    assert.ok(createRes.proposalId)
    assert.equal(f.skill.read('demo'), null)
    assert.equal(f.home.evidence.get(MODEL, 'skill:demo'), null, 'a staged proposal is not a write')
    const pending = f.home.read((r) => r.getProposal(createRes.proposalId as string))!
    assert.equal(pending.status, 'pending')
    assert.equal(pending.kind, 'skill.create')
    assert.equal(pending.createdBy.id, MODEL.id)
    // operator approves: the stored plan is applied under a user actor.
    assert.equal((await f.home.decide(createRes.proposalId as string, 'approve', USER)).status, 'applied')
    assert.equal(f.skill.read('demo'), skillMd('demo', 'v1'))

    // patch with approval on: staged, rejected proposal leaves state untouched, re-decide is refused.
    recordRead(f, MODEL, 'demo')
    const patchRes = await f.writer.execute(call(MODEL, 'patch', { name: 'demo', old_string: 'v1', new_string: 'v2', summary: 'patch' }))
    assert.equal(patchRes.pending, true)
    assert.equal(f.skill.read('demo'), skillMd('demo', 'v1'))
    await f.home.decide(patchRes.proposalId as string, 'reject', USER)
    assert.equal(f.skill.read('demo'), skillMd('demo', 'v1'))
    await rejectsWith(f.home.decide(patchRes.proposalId as string, 'approve', USER), 'PROPOSAL_NOT_PENDING')

    // stageForeground=false: foreground writes apply immediately; background review still stages.
    f.config['evolution-approval.stageForeground'] = false
    const fast = await f.writer.execute(call(MODEL, 'create', { name: 'fast', content: skillMd('fast', 'x') }))
    assert.ok(fast.txId)
    assert.equal(fast.pending, undefined)
    assert.equal(f.skill.read('fast'), skillMd('fast', 'x'))
    recordRead(f, AGENT, 'demo')
    const bg = await f.writer.execute(call(AGENT, 'patch', { name: 'demo', old_string: 'v1', new_string: 'bg', summary: 'bg patch' }, 'background_review'))
    assert.equal(bg.pending, true)
    assert.equal(f.skill.read('demo'), skillMd('demo', 'v1'))
    assert.equal((await f.home.decide(bg.proposalId as string, 'approve', USER)).status, 'applied')
    assert.equal(f.skill.read('demo'), skillMd('demo', 'bg'))

    // session policy never skips staging (explicit allow), while evolution-approval.enabled stays true.
    f.config['evolution-approval.stageForeground'] = true
    const never = await f.writer.execute(call(MODEL, 'create', { name: 'never1', content: skillMd('never1', 'x') }, 'foreground', { sessionPolicy: 'never' }))
    assert.ok(never.txId)
    assert.equal(f.skill.read('never1'), skillMd('never1', 'x'))

    // decide on a stored plan whose baseline moved → PROPOSAL_STALE, proposal marked stale, no write.
    recordRead(f, MODEL, 'demo')
    const update = await f.writer.execute(call(MODEL, 'update', { name: 'demo', content: skillMd('demo', 'v2') }))
    assert.equal(update.pending, true)
    // out-of-band editor changes the skill between stage and decide → the stored plan is stale.
    await rawWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'v3'))
    assert.equal(f.skill.read('demo'), skillMd('demo', 'v3'))
    const stale = await rejectsWith(f.home.decide(update.proposalId as string, 'approve', USER), 'PROPOSAL_STALE')
    assert.equal(stale.params.code, 'STALE')
    assert.equal(f.home.read((r) => r.getProposal(update.proposalId as string))?.status, 'stale')
    assert.equal(f.skill.read('demo'), skillMd('demo', 'v3'))
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* Confirm policy                                                      */
/* ================================================================== */

test('confirm: foreground create/bare archive may ask; declined/timeout refuse, unavailable proceeds with a warning, absorbed/subagent/never/other actions never ask', async () => {
  const f = await makeFixture({ config: { 'skill-authoring.skillWriteConfirm': 'ask', 'skill-authoring.skillWriteConfirmTimeoutSeconds': 7 } })
  try {
    const created = await f.writer.execute(call(MODEL, 'create', { name: 'demo', content: skillMd('demo', 'v1') }))
    assert.ok(created.txId)
    assert.equal(f.confirmCalls.length, 1)
    assert.deepEqual({ action: f.confirmCalls[0]?.action, skillId: f.confirmCalls[0]?.skillId, mode: f.confirmCalls[0]?.mode, timeout: f.confirmCalls[0]?.timeoutSeconds }, { action: 'create', skillId: 'demo', mode: 'ask', timeout: 7 })

    // declined / timeout never write.
    f.setConfirmOutcome('declined')
    const rev = f.home.revision()
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'nope', content: skillMd('nope', 'x') })), 'SKILL_CONFIRM_DECLINED')).code, 'SKILL_CONFIRM_DECLINED')
    assert.equal(f.skill.read('nope'), null)
    assert.equal(f.home.revision(), rev)
    f.setConfirmOutcome('timeout')
    await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'late', content: skillMd('late', 'x') })), 'SKILL_CONFIRM_TIMED_OUT')
    assert.equal(f.skill.read('late'), null)

    // unavailable: proceed + CONFIRM_UNAVAILABLE warning + diagnostics record.
    f.setConfirmOutcome('unavailable')
    const warned = await f.writer.execute(call(MODEL, 'create', { name: 'warned', content: skillMd('warned', 'x') }))
    assert.ok(warned.txId)
    assert.equal(warned.warning, 'CONFIRM_UNAVAILABLE')
    assert.equal(f.skill.read('warned'), skillMd('warned', 'x'))
    assert.ok(f.diagnostics.snapshot().some((d) => d.area === 'confirm' && d.code === 'confirm.unavailable'))

    // bare archive asks; absorbed archive never asks.
    f.setConfirmOutcome('confirmed')
    f.confirmCalls.length = 0
    assert.ok((await f.writer.execute(call(MODEL, 'delete', { name: 'warned', summary: 'cleanup' }))).txId)
    assert.equal(f.confirmCalls.length, 1)
    assert.equal(f.confirmCalls[0]?.action, 'archive')
    await f.writer.execute(call(MODEL, 'create', { name: 'umbrella', content: skillMd('umbrella', 'u') }))
    await f.writer.execute(call(MODEL, 'create', { name: 'part', content: skillMd('part', 'p') }))
    f.confirmCalls.length = 0
    const merged = await f.writer.execute(call(MODEL, 'delete', { name: 'part', absorbed_into: 'umbrella', summary: 'Consolidated into umbrella' }))
    assert.ok(merged.txId)
    assert.equal(f.confirmCalls.length, 0, 'absorbed_into archive is exempt from confirmation')

    // update/patch never ask.
    recordRead(f, MODEL, 'demo')
    f.confirmCalls.length = 0
    assert.ok((await f.writer.execute(call(MODEL, 'update', { name: 'demo', content: skillMd('demo', 'v2') }))).txId)
    assert.ok((await f.writer.execute(call(MODEL, 'patch', { name: 'demo', old_string: 'v2', new_string: 'v3', summary: 'p' }))).txId)
    assert.equal(f.confirmCalls.length, 0)

    // non-foreground creates and sessionPolicy=never never ask.
    f.confirmCalls.length = 0
    assert.ok((await f.writer.execute(call(MODEL, 'create', { name: 'subby', content: skillMd('subby', 'x') }, 'subagent'))).txId)
    assert.ok((await f.writer.execute(call(MODEL, 'create', { name: 'never2', content: skillMd('never2', 'x') }, 'foreground', { sessionPolicy: 'never' }))).txId)
    assert.equal(f.confirmCalls.length, 0)
    // the agent-authored create carries the managed marker.
    assert.equal(f.home.read((r) => r.getPath('markers/subby/.hermes-managed'))?.contentHash, sha256Hex(''))
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* Feedback (B state write)                                            */
/* ================================================================== */

test('feedback: records feedback.recorded + usage aggregation; reviewText warns; note/rating/availability rules', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'demo', content: skillMd('demo', 'body') }))
    const revBefore = f.home.revision()
    const fb = await f.writer.execute(call(MODEL, 'feedback', { name: 'demo', problem: 'outdated', note: '  wrong steps  ' }))
    assert.ok(fb.txId)
    assert.ok(fb.feedbackId)
    assert.equal(f.skill.read('demo'), skillMd('demo', 'body'), 'feedback never touches skill bytes')
    assert.equal(f.home.revision(), revBefore + 1, 'one B transaction')
    const event = f.home.read((r) => r.listEvents({ types: ['feedback.recorded'], limit: 10 })).at(-1)!
    assert.equal(event.payload.skillId, 'demo')
    assert.equal(event.payload.problem, 'outdated')
    assert.equal(event.payload.note, 'wrong steps')
    assert.equal(event.payload.source, 'skill')
    assert.equal(typeof event.payload.at, 'number')
    const usage = f.home.read((r) => r.getUsage({ prefix: 'skill:demo' }))[0]!
    assert.equal(usage.key, 'skill:demo')
    assert.equal(usage.window, 'all')
    const meta = usage.meta as Record<string, unknown>
    assert.equal(meta.feedback_warn, true)
    assert.equal(meta.feedback_count, 1)
    assert.equal(meta.feedback_last_problem, 'outdated')

    // second report aggregates; empty note is omitted from the event.
    const fb2 = await f.writer.execute(call(MODEL, 'feedback', { name: 'demo', problem: 'unsafe' }))
    assert.ok(fb2.txId)
    const usage2 = f.home.read((r) => r.getUsage({ prefix: 'skill:demo' }))[0]!
    const meta2 = usage2.meta as Record<string, unknown>
    assert.equal(meta2.feedback_count, 2)
    assert.equal(meta2.feedback_last_problem, 'unsafe')
    assert.equal(f.home.read((r) => r.listEvents({ types: ['feedback.recorded'], limit: 10 })).at(-1)!.payload.note, undefined)

    // review text surfaces the union warn flag and the warning line.
    const text = f.skill.reviewText()
    assert.ok(text.includes('- demo | active | use:0 view:0 patch:0 quality:⚠ chars:'))
    assert.ok(text.includes('Warning skills (1): demo'))

    // limits and availability.
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'feedback', { name: 'demo', problem: 'wrong', note: 'x'.repeat(21) })), 'MEMORY_NOTE_TOO_LONG')).params.limit, 20)
    assert.ok((await f.writer.execute(call(MODEL, 'feedback', { name: 'demo', problem: 'wrong', note: 'x'.repeat(20) }))).txId)
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'feedback', { name: 'demo', problem: 'wrong', rating: 'negative' })), 'PLAN_INVALID')).params.reason, 'args-rating-removed')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'feedback', { name: 'demo', problem: 'meh' })), 'PLAN_INVALID')).params.reason, 'args-problem')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'feedback', { name: 'demo' })), 'PLAN_INVALID')).params.reason, 'args-problem')
    f.config['review.analyzers.feedback.enabled'] = false
    await rejectsWith(f.writer.execute(call(MODEL, 'feedback', { name: 'demo', problem: 'wrong' })), 'FEEDBACK_UNAVAILABLE')
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* Action dispatch & required fields                                   */
/* ================================================================== */

test('13 actions: unknown/missing action and required-parameter table errors', async () => {
  const f = await makeFixture()
  try {
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'nope', {})), 'UNKNOWN_ACTION')).params.action, 'nope')
    assert.equal((await rejectsWith(f.writer.execute({ actor: MODEL, origin: 'foreground', args: {} }), 'UNKNOWN_ACTION')).params.action, null)
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'create', { content: 'x' })), 'PLAN_INVALID')).params.reason, 'args-name')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'Bad Name', content: 'x' })), 'PLAN_INVALID')).params.reason, 'args-name')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'demo' })), 'PLAN_INVALID')).params.field, 'content')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'create', { name: 'demo', content: 'not a skill' })), 'SKILL_INVALID')).params.reason, 'frontmatter')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'write_file', { name: 'demo', file_content: 'x' })), 'PLAN_INVALID')).params.field, 'file_path')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'remove_file', { name: 'demo' })), 'PLAN_INVALID')).params.field, 'file_path')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'pin', {})), 'PLAN_INVALID')).params.reason, 'args-name')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'delete', {})), 'PLAN_INVALID')).params.reason, 'args-name')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { name: 'demo' })), 'PLAN_INVALID')).params.field, 'extract')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { name: 'demo', extract: [] })), 'PLAN_INVALID')).params.reason, 'extract-empty')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { name: 'demo', extract: [{ heading: 'A', to_skill: 'b' }], outcome: 'keep' })), 'PLAN_INVALID')).params.reason, 'extract-outcome')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { name: 'demo', extract: [{ heading: 'A', to_skill: 'b' }], proposal_id: 'p1' })), 'PLAN_INVALID')).params.reason, 'args-mutex')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { name: 'demo', extract: [{ heading: 'A', to_skill: 'b' }], proposal_id: 'p1', outcome: 'extract' })), 'PLAN_INVALID')).params.reason, 'args-mutex')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { name: 'demo', extract: [{ heading: 'A', to_skill: 'b' }], proposal_id: 'p1', owner_covers: true })), 'PLAN_INVALID')).params.reason, 'args-mutex')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'extract', { name: 'demo', extract: [{ heading: 'A', to_skill: 'b' }], owner_covers: 'yes' })), 'PLAN_INVALID')).params.field, 'owner_covers')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', replace_all: 'yes', old_string: 'a', new_string: 'b', summary: 'x' })), 'PLAN_INVALID')).params.field, 'replace_all')
    assert.equal((await rejectsWith(f.writer.execute(call(MODEL, 'patch', { name: 'demo', section: 'nope', summary: 'x' })), 'PLAN_INVALID')).params.reason, 'args-section')

    // read-only actions work without any skill.
    assert.deepEqual((await f.writer.execute(call(MODEL, 'list', {}))).skills, [])
    assert.ok((await f.writer.execute(call(MODEL, 'review', {}))).message.includes('No skills yet'))
  } finally {
    await f.close()
  }
})

test('inspect: returns library summaries or one skill doc/support; missing skill is typed', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'demo', content: skillMd('demo', 'Body.') }))
    const library = await f.writer.execute(call(MODEL, 'inspect', {}))
    assert.equal(library.ok, true)
    assert.ok(library.skills.includes('demo'))
    const one = await f.writer.execute(call(MODEL, 'inspect', { name: 'demo' }))
    assert.equal(one.ok, true)
    assert.deepEqual(one.skills, ['demo'])
    assert.ok(one.message.includes('demo'))
    await rejectsWith(f.writer.execute(call(MODEL, 'inspect', { name: 'missing' })), 'SKILL_NOT_FOUND')
  } finally {
    await f.close()
  }
})

test('stale restage: retained plan re-proposes against current revision', async () => {
  const f = await makeFixture({ config: { 'evolution-approval.enabled': true } })
  f.config['evolution-approval.stageForeground'] = false
  try {
    await f.writer.execute(call(MODEL, 'create', { name: 'demo', content: skillMd('demo', 'v1') }))
    f.config['evolution-approval.stageForeground'] = true
    recordRead(f, MODEL, 'demo')
    const staged = await f.writer.execute(call(MODEL, 'update', { name: 'demo', content: skillMd('demo', 'v2') }))
    await rawWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'v3'))
    await rejectsWith(f.home.decide(staged.proposalId as string, 'approve', USER), 'PROPOSAL_STALE')
    const view = f.home.read((r) => r.getProposal(staged.proposalId as string))!
    assert.ok(view.plan !== null)
    const next = await f.writer.restage(call(USER, 'update', { name: 'demo', content: skillMd('demo', 'v2') }))
    assert.equal(next.pending, true)
    assert.notEqual(next.proposalId, staged.proposalId)
    assert.equal(f.skill.read('demo'), skillMd('demo', 'v3'))
  } finally {
    await f.close()
  }
})



