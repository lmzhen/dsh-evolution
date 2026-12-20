import assert from 'node:assert/strict'
import test from 'node:test'
import { freshVault, human } from './helpers.ts'

const skill = (vault: { putText(text: string, kind?: string): string }, suffix = '') => vault.putText(`---\nname: demo\ndescription: Demo${suffix}\n---\n\n# Demo\n`, 'skill-doc')

test('WP1 requestId: commit replays only the identical payload/actor/origin and rejects conflicts', async () => {
  const { vault } = await freshVault()
  try {
    const blob = skill(vault)
    const changeSet = { base: 0, intent: 'skill.create', changes: [{ op: 'put' as const, path: 'skills/demo/SKILL.md', blob }], summary: 'one' }
    const options = { actor: human, origin: 'ui' as const, requestId: 'req-commit-1' }
    const first = await vault.commit(changeSet, options)
    const replay = await vault.commit(changeSet, options)
    assert.equal(replay.replayed, true)
    assert.equal(replay.commit.id, first.commit.id)
    assert.equal(vault.headSeq(), 1)
    await assert.rejects(() => vault.commit({ ...changeSet, summary: 'changed' }, options), (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'request-conflict')
    await assert.rejects(() => vault.commit(changeSet, { ...options, actor: { kind: 'human', id: 'other' } }), (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'request-conflict')
    await assert.rejects(() => vault.commit({ ...changeSet, base: 1, intent: 'skill.update' }, options), (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'request-conflict')
    assert.equal(vault.headSeq(), 1)
  } finally { vault.close() }
})

test('WP1 requestId: proposal/events cross-operation reuse is rejected; identical retry is a no-op', async () => {
  const { vault } = await freshVault()
  try {
    const blob = skill(vault)
    const changeSet = { base: 0, intent: 'skill.create', changes: [{ op: 'put' as const, path: 'skills/demo/SKILL.md', blob }], summary: 'proposal' }
    const stageOptions = { actor: human, origin: 'ui' as const, requestId: 'req-stage-1' }
    const first = await vault.stageProposal(changeSet, stageOptions)
    assert.equal((await vault.stageProposal(changeSet, stageOptions)).id, first.id)
    await assert.rejects(() => vault.stageProposal({ ...changeSet, summary: 'different' }, stageOptions), (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'request-conflict')
    assert.equal(vault.listProposals().length, 1)

    await vault.appendEvents([{ kind: 'maintenance.report', payload: { ok: true } }], { requestId: 'req-cross-1' })
    await assert.rejects(() => vault.commit(changeSet, { actor: human, origin: 'ui', requestId: 'req-cross-1' }), (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'request-conflict')
    await assert.rejects(() => vault.appendEvents([{ kind: 'maintenance.report', payload: { ok: true } }], { requestId: 'req-stage-1' }), (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'request-conflict')
    assert.equal(vault.headSeq(), 0)
    assert.equal(vault.listEvents({ kinds: ['maintenance.report'] }).length, 1)
  } finally { vault.close() }
})

test('WP1 retention APIs are removed so no live path can delete current state or running runs', () => {
  return import('../../src/vault/vault.ts').then(async ({ Vault }) => {
    const { VaultDb } = await import('../../src/vault/store.ts')
    for (const name of ['pruneHistory', 'pruneEventLog', 'pruneRuns']) assert.equal(typeof (Vault.prototype as Record<string, unknown>)[name], 'undefined', name)
    for (const name of ['pruneHistory', 'pruneEvents', 'pruneRuns']) assert.equal(typeof (VaultDb.prototype as Record<string, unknown>)[name], 'undefined', name)
  })
})
