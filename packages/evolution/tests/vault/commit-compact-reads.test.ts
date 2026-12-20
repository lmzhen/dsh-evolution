import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { freshVault, human } from './helpers.ts'

test('WP1 compact commit reads return the same header/changes as full commits without decoding manifests', async () => {
  const { vault } = await freshVault()
  try {
    const a = vault.putText('---\nname: demo\ndescription: Demo\n---\n\n# Demo\n', 'skill-doc')
    const first = await vault.commit({ base: 0, intent: 'skill.create', summary: 'create demo', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: a }] }, { actor: human, origin: 'ui' })
    const b = vault.putText('---\nname: demo\ndescription: Demo2\n---\n\n# Demo\n', 'skill-doc')
    const second = await vault.commit({ base: 1, intent: 'skill.update', summary: 'update demo', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: b }] }, { actor: human, origin: 'ui' })
    const headers = vault.db.listCommitHeaders(10)
    assert.deepEqual(headers.map((h) => h.seq), [2, 1])
    for (const header of headers) {
      const full = vault.db.getCommit(header.seq)!
      assert.equal(header.id, full.id)
      assert.equal(header.intent, full.intent)
      assert.equal(header.summary, full.summary)
      assert.equal(header.parentSeq, full.parentSeq)
      assert.equal(header.createdAt, full.createdAt)
      assert.deepEqual(header.actor, full.actor)
      assert.equal(Object.hasOwn(header, 'manifest'), false)
    }
    const compactChanges = vault.db.listCommitChanges(10)
    assert.deepEqual(compactChanges.map((c) => c.changes), [second.commit.changes, first.commit.changes])
    assert.equal(compactChanges[0]?.seq, 2)

    const home = new VaultMemoryHome(vault)
    vault.db.listCommits = () => { throw new Error('manifest-decoding listCommits must not be called by history/path views') }
    vault.history = () => { throw new Error('vault.history must not be called by listTx') }
    const read = home.read((reader) => ({
      txs: reader.listTx({ class: 'A', limit: 10 }),
      paths: reader.listPaths({ includeDeleted: true }).length,
    }))
    assert.equal(read.txs.length, 2)
    assert.equal(read.txs[0]?.txId, second.commit.id)
    assert.ok(read.paths >= 1)
  } finally { vault.close() }
})
