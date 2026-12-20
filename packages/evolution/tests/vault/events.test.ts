import assert from 'node:assert/strict'
import test from 'node:test'
import type { Actor } from '../../src/shared/model.ts'
import { freshVault, human, model } from './helpers.ts'

test('Vault event API appends B-events without moving head, filters and replays request ids', async () => {
  const { vault } = await freshVault()
  try {
    const skillBlob = vault.putText('---\nname: demo\ndescription: Demo\n---\n\n# Demo\n', 'skill-doc')
    const commit = await vault.commit({
      base: 0, intent: 'skill.create', summary: 'create demo',
      changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: skillBlob }],
    }, { actor: human, origin: 'ui', events: [{ kind: 'skill.write', actor: human, payload: { skillId: 'demo' } }] })
    const head = vault.headSeq()
    const first = await vault.appendEvents([
      { kind: 'skill.read', actor: model, payload: { skillId: 'demo', count: 2 } },
      { kind: 'feedback', actor: human, payload: { skillId: 'demo', rating: 1 } },
    ], { requestId: 'req-events-1' })
    assert.equal(first.seqs.length, 2)
    assert.equal(vault.headSeq(), head)
    assert.equal(first.eventSeq, first.seqs[1])
    assert.equal(vault.eventSeq(), first.eventSeq)
    assert.equal(vault.getCommit(commit.commit.seq)?.id, commit.commit.id)

    const all = vault.listEvents()
    assert.deepEqual(all.map((event) => event.kind), ['commit', 'skill.write', 'skill.read', 'feedback'])
    const current = vault.listEvents({ sinceSeq: first.seqs[0] })
    assert.deepEqual(current.map((event) => event.kind), ['feedback'])
    const before = vault.listEvents({ untilSeq: first.seqs[1] })
    assert.deepEqual(before.map((event) => event.kind), ['commit', 'skill.write', 'skill.read'])
    const onlyFeedback = vault.listEvents({ kinds: ['feedback', 'skill.read'], limit: 1 })
    assert.deepEqual(onlyFeedback.map((event) => event.kind), ['feedback'])
    assert.equal(onlyFeedback[0]?.payload.count, undefined)
    assert.equal(onlyFeedback[0]?.payload.rating, 1)
    assert.deepEqual(current[0]?.actor, human)

    await assert.rejects(
      () => vault.appendEvents([{ kind: 'feedback', actor: model, payload: { skillId: 'demo', rating: -1 } }], { requestId: 'req-events-1' }),
      (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'request-conflict',
    )
    const replay = await vault.appendEvents([
      { kind: 'skill.read', actor: model, payload: { skillId: 'demo', count: 2 } },
      { kind: 'feedback', actor: human, payload: { skillId: 'demo', rating: 1 } },
    ], { requestId: 'req-events-1' })
    assert.deepEqual(replay.seqs, first.seqs)
    assert.equal(vault.listEvents({ kinds: ['feedback'] }).length, 1)
    const empty = await vault.appendEvents([])
    assert.deepEqual(empty.seqs, [])
    assert.equal(empty.eventSeq, vault.eventSeq())
    const actor: Actor = { kind: 'system' }
    const system = await vault.appendEvents([{ kind: 'maintenance.report', payload: { ok: true } }])
    assert.deepEqual(vault.listEvents({ kinds: ['maintenance.report'] })[0]?.actor, actor)
    assert.equal(vault.listEvents({ kinds: ['maintenance.report'] })[0]?.seq, system.seqs[0])
  } finally {
    vault.close()
  }
})
