import assert from 'node:assert/strict'
import test from 'node:test'
import { makeFixture, skillMd } from './write-fixture.ts'

test('restaged approval keeps its original round as a tag-only restaged version', async () => {
  const f = await makeFixture()
  try {
    assert.equal((await f.writer.execute({ args: { action: 'create', name: 'restage-demo', content: skillMd('restage-demo', 'body v1') }, actor: { type: 'user' }, origin: 'foreground' })).ok, true)
    const staged = await f.writer.restage({
      args: { action: 'update', name: 'restage-demo', content: skillMd('restage-demo', 'body v2') },
      actor: { type: 'user' }, origin: 'command',
      provenance: { kind: 'turn', source: 'agent-turn', sessionId: 'session-orig', turn: 5 },
      restagedFrom: 'proposal-orig',
    })
    assert.equal(staged.pending, true)
    const proposal = f.home.read((reader) => reader.getProposal(staged.proposalId!))!
    assert.deepEqual((proposal.plan?.meta as { editRound?: unknown; restagedFrom?: unknown } | undefined)?.editRound, { kind: 'turn', source: 'agent-turn', sessionId: 'session-orig', turn: 5 })
    assert.equal((proposal.plan?.meta as { restagedFrom?: unknown } | undefined)?.restagedFrom, 'proposal-orig')
    const decided = await f.home.decide(staged.proposalId!, 'approve', { type: 'user', id: 'operator' })
    assert.equal(decided.status, 'applied')
    const version = f.history.versions({ skillId: 'restage-demo', chain: 'content', limit: 5 }).find((v) => v.action === 'update')!
    assert.deepEqual(version.provenance, { label: 'restaged' })
    const tx = f.home.read((reader) => reader.getTx(version.txId))!
    assert.equal(tx.proposalId, staged.proposalId)
    assert.deepEqual(tx.editRound, { kind: 'turn', source: 'agent-turn', sessionId: 'session-orig', turn: 5, appliedVia: 'restage' })
  } finally { await f.close() }
})

test('extract step 1 provenance survives step 2 auto-approval as a tag-only extracted version', async () => {
  const f = await makeFixture()
  try {
    const alphaBody = '## One\n\nold one\n\n## Details\n\nSome detail.\n\n## Two\n\nold two'
    assert.equal((await f.writer.execute({ args: { action: 'create', name: 'alpha', content: skillMd('alpha', alphaBody) }, actor: { type: 'session', id: 'session-a' }, origin: 'foreground' })).ok, true)
    assert.equal((await f.writer.execute({ args: { action: 'create', name: 'owner', content: skillMd('owner', '## Base\n\nbase') }, actor: { type: 'session', id: 'sub-1' }, origin: 'subagent' })).ok, true)
    const step1 = await f.writer.execute({
      args: { action: 'extract', name: 'alpha', extract: [{ heading: 'Two', to_skill: 'owner' }], owner_covers: true, summary: 'extract two' },
      actor: { type: 'session', id: 'session-a' }, origin: 'foreground',
      provenance: { kind: 'turn', source: 'agent-turn', sessionId: 'session-a', turn: 9 },
    })
    assert.equal(step1.ok, true)
    assert.equal(typeof step1.proposalId, 'string')
    const step2 = await f.writer.execute({ args: { action: 'extract', proposal_id: step1.proposalId }, actor: { type: 'session', id: 'session-a' }, origin: 'foreground' })
    assert.equal(step2.ok, true)
    assert.equal(f.skill.read('owner')?.includes('## Two'), true)
    const tx = f.home.read((reader) => reader.listTx({ kind: 'skill.extract' }))[0]!
    assert.equal(tx.proposalId, step1.proposalId)
    assert.deepEqual(tx.editRound, { kind: 'turn', source: 'agent-turn', sessionId: 'session-a', turn: 9, appliedVia: 'extract' })
    const version = f.history.versions({ skillId: 'owner', chain: 'content', limit: 5 })[0]!
    assert.deepEqual(version.provenance, { label: 'extracted' })
  } finally { await f.close() }
})
