import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { openVault } from '../../src/vault/vault.ts'
import { freshVault } from './helpers.ts'

test('WP1 materialized state keeps meta/usage/artifact latest values beyond 5000 later events', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const events: Array<{ kind: string; payload: Record<string, unknown> }> = [
      { kind: 'meta.recorded', payload: { key: 'review.last', value: 'old-value' } },
      { kind: 'meta.recorded', payload: { key: 'review.last', value: 'keep-me' } },
      { kind: 'artifact.recorded', payload: { artifactId: 'art-old', artifactKind: 'review', contentHash: 'hash-old', createdAt: 7, meta: { note: 'keep' } } },
      { kind: 'usage.recorded', payload: { key: 'skill:demo', window: 'all', count: 42, meta: { views: 3 }, updatedTx: 'tx-old', updatedRev: 1 } },
    ]
    for (let i = 0; i < 5100; i++) {
      events.push({ kind: 'meta.recorded', payload: { key: `noise.${i}`, value: String(i) } })
      events.push({ kind: 'artifact.recorded', payload: { artifactId: `noise-art-${i}`, artifactKind: 'noise', contentHash: `h${i}`, createdAt: i } })
    }
    for (let i = 0; i < 5100; i++) events.push({ kind: 'usage.recorded', payload: { key: 'skill:demo', window: 'all', count: i + 100, updatedTx: `tx-${i}`, updatedRev: i + 2 } })
    await vault.appendEvents(events)
    assert.equal(home.read((r) => r.getMeta('review.last')), 'keep-me')
    const meta = home.read((r) => r.listMeta('review.'))
    assert.deepEqual(meta, { 'review.last': 'keep-me' })
    const usage = home.read((r) => r.getUsage({ prefix: 'skill:demo' }))
    assert.equal(usage.length, 1)
    assert.equal(usage[0]?.count, 5199)
    assert.equal(usage[0]?.updatedTx, 'tx-5099')
    const artifact = home.read((r) => r.getArtifact('art-old'))
    assert.equal(artifact?.kind, 'review')
    assert.equal(artifact?.createdAt, 7)
    assert.deepEqual(artifact?.meta, { note: 'keep' })
    const listed = home.read((r) => r.listArtifacts({ kind: 'review', limit: 10 }))
    assert.equal(listed.length, 1)

    await vault.appendEvents([{ kind: 'meta.recorded', payload: { key: 'review.last', value: null } }])
    assert.equal(home.read((r) => r.getMeta('review.last')), null)
    assert.deepEqual(home.read((r) => r.listMeta('review.')), {})
  } finally {
    vault.close()
  }
})

test('WP1 revision counts materialized state transactions without a 5000 saturation window', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const txs = Array.from({ length: 5001 }, (_, i) => ({ kind: 'legacy.state.tx', payload: { txId: `tx-${i}`, kind: 'meta.set', actor: { type: 'system' }, at: i, rev: i + 1, runId: null, result: {} } }))
    await vault.appendEvents(txs)
    assert.equal(vault.headSeq(), 0)
    assert.equal(home.revision(), 5001)
    assert.equal(home.read((r) => r.revision()), 5001)
    assert.equal(home.read((r) => r.listTx({ class: 'B', limit: 2 })).length, 2)
    await vault.appendEvents([{ kind: 'legacy.state.tx', payload: { txId: 'tx-extra', kind: 'meta.set', actor: { type: 'system' }, at: 6000, rev: 5002, runId: null, result: {} } }])
    assert.equal(home.revision(), 5002)
    await vault.appendEvents([{ kind: 'meta.recorded', payload: { key: 'k', value: 'v' } }])
    assert.equal(home.revision(), 5002, 'non-state audit events do not change the state revision')
  } finally {
    vault.close()
  }
})

test('WP1 meta/usage CAS reads the current projection after >5000 unrelated state events', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    await home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key: 'review.last', value: 'keep-me', expect: null }] })
    const noise = Array.from({ length: 5000 }, (_, i) => ({ kind: 'meta.recorded', payload: { key: `noise.${i}`, value: String(i) } }))
    await vault.appendEvents(noise)
    await assert.rejects(() => home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key: 'review.last', value: 'bad', expect: 'other' }] }), (error: { code?: string }) => error.code === 'STALE')
    await home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key: 'review.last', value: 'new-value', expect: 'keep-me' }] })
    assert.equal(home.read((r) => r.getMeta('review.last')), 'new-value')

    await home.state({ kind: 'usage.bump', actor: { type: 'user' }, usage: [{ key: 'skill:demo', window: 'all', count: 1 }] })
    const first = home.read((r) => r.getUsage({ prefix: 'skill:demo' }))[0]
    await vault.appendEvents(noise.map((event, i) => ({ kind: 'meta.recorded', payload: { key: `second.${i}`, value: '1' } })))
    await assert.rejects(() => home.state({ kind: 'usage.bump', actor: { type: 'user' }, usage: [{ key: 'skill:demo', window: 'all', count: 3, expectRev: 999_999 }] }), (error: { code?: string }) => error.code === 'STALE')
    assert.equal(typeof first?.updatedRev, 'number')
  } finally {
    vault.close()
  }
})

test('WP1 schema v2 vault upgrades once by backfilling current state from events', async () => {
  const { dir, root, heldRoot, vault } = await freshVault()
  try {
    vault.close()
    const dbFile = join(root, 'state.db')
    const db = new DatabaseSync(dbFile)
    try {
      db.exec('DROP INDEX commits_global_rev')
      db.exec('ALTER TABLE commits DROP COLUMN global_rev')
      db.prepare("DELETE FROM meta WHERE key = 'revision_counter'").run()
      db.exec('DROP TABLE meta_state; DROP TABLE usage_state; DROP TABLE artifact_state; DROP TABLE state_tx; DROP TABLE tx_meta;')
      db.exec('ALTER TABLE requests DROP COLUMN payload_hash')
      db.exec('PRAGMA user_version = 2')
      db.prepare("UPDATE meta SET value = '2' WHERE key = 'schema_version'").run()
      const insert = db.prepare('INSERT INTO events(at, kind, actor, commit_id, payload) VALUES(?, ?, ?, ?, ?)')
      insert.run(10, 'meta.recorded', '{"kind":"system"}', null, JSON.stringify({ key: 'review.last', value: 'from-v2' }))
      insert.run(11, 'meta.recorded', '{"kind":"system"}', null, JSON.stringify({ key: 'review.last', value: 'from-v2-newer' }))
      insert.run(12, 'usage.recorded', '{"kind":"system"}', null, JSON.stringify({ key: 'skill:old', window: 'all', count: 7, meta: null, updatedTx: 'tx-b', updatedRev: 3 }))
      insert.run(13, 'artifact.recorded', '{"kind":"system"}', null, JSON.stringify({ artifactId: 'art-v2', artifactKind: 'report', contentHash: 'abc', createdAt: 12, meta: { x: 1 } }))
      insert.run(14, 'legacy.state.tx', '{"kind":"system"}', null, JSON.stringify({ txId: 'tx-b', kind: 'meta.set', actor: { type: 'user' }, at: 12, rev: 4, runId: null, result: {} }))
      insert.run(15, 'legacy.tx.meta', '{"kind":"system"}', 'tx-a', JSON.stringify({ runId: 'run-1', undoOf: 'tx-prev' }))
      db.prepare('INSERT INTO requests(request_id, action, result, created_at) VALUES(?, ?, ?, ?)').run('old-req-no-hash', 'legacy.action', '{}', 1)
    } finally { db.close() }
    const migrated = await openVault({ root, io: createNodeVaultIo(), heldRoot })
    try {
      const home = new VaultMemoryHome(migrated)
      assert.equal(home.read((r) => r.getMeta('review.last')), 'from-v2-newer')
      assert.equal(home.read((r) => r.getUsage({ prefix: 'skill:old' }))[0]?.count, 7)
      assert.equal(home.read((r) => r.getArtifact('art-v2'))?.kind, 'report')
      assert.equal(home.revision(), 1)
      assert.equal(migrated.db.getTxMeta('tx-a')?.runId, 'run-1')
      assert.equal(migrated.db.getRequest('old-req-no-hash')?.payloadHash, null, 'v2 request rows are retained with null hash and cannot be silently replayed')
    } finally { migrated.close() }
  } finally {
    // freshVault home was intentionally closed before the simulated v2 edit
    const { rm } = await import('node:fs/promises')
    await rm(dir, { recursive: true, force: true })
  }
})
