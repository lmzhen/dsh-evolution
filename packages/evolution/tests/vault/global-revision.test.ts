import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { VaultMemoryHome, type LegacyPlan } from '../../src/change/vault-home.ts'
import { MemoryService } from '../../src/domain/memory/memory-service.ts'
import { openVault } from '../../src/vault/vault.ts'
import { VaultDb } from '../../src/vault/store.ts'
import { freshVault, human } from './helpers.ts'

const USER = { type: 'user', id: 'u1' }

interface TxSummary { txId: string; rev: number; cls: string; baseRevision: number }

function summarizeTx(reader: { listTx(query: { limit: number }): Array<Record<string, unknown>> }): TxSummary[] {
  return reader.listTx({ limit: 20 }).map((tx) => ({ txId: String(tx.txId), rev: Number(tx.rev), cls: String(tx.class), baseRevision: Number(tx.baseRevision) }))
}

/** Turn a v5 file back into the real v4 on-disk shape (no global_rev / revision_counter, old local state revs). */
function downgradeToV4(file: string, mutate?: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(file)
  try {
    db.exec('DROP INDEX commits_global_rev')
    db.exec('ALTER TABLE commits DROP COLUMN global_rev')
    db.prepare("DELETE FROM meta WHERE key = 'revision_counter'").run()
    db.prepare("UPDATE meta SET value = '4' WHERE key = 'schema_version'").run()
    db.exec('PRAGMA user_version = 4')
    let localRev = 5000
    for (const row of db.prepare('SELECT seq FROM state_tx ORDER BY seq ASC').all() as Array<{ seq: number }>) {
      localRev += 1
      db.prepare('UPDATE state_tx SET rev = ? WHERE seq = ?').run(localRev, Number(row.seq))
    }
    db.prepare('UPDATE usage_state SET updated_rev = 9999 WHERE updated_tx IS NOT NULL').run()
    mutate?.(db)
  } finally { db.close() }
}

test('WP1 Slice 2: alternating A and B writes allocate one contiguous global revision across every read path', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const svc = new MemoryService(home as any)
    const events: Array<{ rev: number; txId: string; class: string; kind: string }> = []
    home.subscribe((event) => events.push(event))
    assert.equal(home.revision(), 0)
    assert.equal(home.read((reader: any) => reader.revision()), 0)

    const a1 = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'alpha fact for revision' }], actor: USER })
    assert.equal(a1.receipt?.rev, 1)
    const b1 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'rev.k1', value: 'v1', expect: null }] })
    assert.equal(b1.rev, 2)
    const b2 = await home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:rev', window: 'all', count: 2 }] })
    assert.equal(b2.rev, 3)
    const a2 = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'beta fact for revision' }], actor: USER })
    assert.equal(a2.receipt?.rev, 4)

    assert.equal(home.revision(), 4)
    assert.equal(home.read((reader: any) => reader.revision()), 4)
    assert.equal(home.contentRevision(), 2, 'contentRevision remains the commit sequence')
    assert.equal(vault.headSeq(), 2)
    assert.deepEqual(events.map((event) => [event.class, event.kind, event.rev]), [
      ['A', 'memory.write', 1], ['B', 'meta.set', 2], ['B', 'usage.bump', 3], ['A', 'memory.write', 4],
    ])
    const a1tx = a1.receipt!.txId
    const a2tx = a2.receipt!.txId
    assert.deepEqual(events.map((event) => event.txId), [a1tx, b1.txId, b2.txId, a2tx])

    const read = home.read((reader: any) => ({
      txs: summarizeTx(reader),
      before: reader.listTx({ beforeRev: 3, limit: 20 }).map((tx: any) => [tx.class, tx.rev]),
      getA1: reader.getTx(a1tx),
      getB1: reader.getTx(b1.txId),
      getB2: reader.getTx(b2.txId),
      getA2: reader.getTx(a2tx),
      usage: reader.getUsage({ prefix: 'skill:rev' })[0],
      path: reader.getPath('memory/MEMORY.md'),
      stats: reader.quickStats(),
    }))
    assert.deepEqual(read.txs, [
      { txId: a2tx, rev: 4, cls: 'A', baseRevision: 1 },
      { txId: b2.txId, rev: 3, cls: 'B', baseRevision: 0 },
      { txId: b1.txId, rev: 2, cls: 'B', baseRevision: 0 },
      { txId: a1tx, rev: 1, cls: 'A', baseRevision: 0 },
    ])
    assert.deepEqual(read.before, [['B', 2], ['A', 1]])
    assert.equal(read.getA1.rev, 1)
    assert.equal(read.getB1.rev, 2)
    assert.equal(read.getB2.rev, 3)
    assert.equal(read.getA2.rev, 4)
    assert.equal(read.usage?.updatedRev, 3)
    assert.equal(read.usage?.updatedTx, b2.txId)
    assert.equal(read.path?.updatedRev, 4, 'path updatedRev is the global rev of the latest touching commit')
    assert.equal(read.path?.updatedTx, a2tx)
    assert.equal(read.stats.revision, 4)

    const commitRows = vault.db.db.prepare('SELECT seq, global_rev FROM commits ORDER BY seq ASC').all() as Array<Record<string, unknown>>
    assert.deepEqual(commitRows.map((row) => Number(row.global_rev)), [1, 4])
    const stateRows = vault.db.db.prepare('SELECT rev FROM state_tx ORDER BY seq ASC').all() as Array<Record<string, unknown>>
    assert.deepEqual(stateRows.map((row) => Number(row.rev)), [2, 3])
    assert.equal(vault.db.revision(), 4)

    const replay = await home.state({ kind: 'usage.bump', actor: USER, dedupeKey: 'dedupe-global-rev', usage: [{ key: 'skill:dedupe', window: 'all', count: 1 }] })
    assert.equal(replay.rev, 5)
    const deduped = await home.state({ kind: 'usage.bump', actor: USER, dedupeKey: 'dedupe-global-rev', usage: [{ key: 'skill:dedupe', window: 'all', count: 1 }] })
    assert.equal(deduped.deduped, true)
    assert.equal(deduped.rev, 5)
    assert.equal(home.revision(), 5, 'a deduplicated B write does not allocate another revision')
  } finally {
    vault.close()
  }
})

test('WP1 Slice 2: B-only and A-only sequences stay monotonic and failed writes consume no revision', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const first = await home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:only', window: 'all', count: 1 }] })
    assert.equal(first.rev, 1)
    const second = await home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:only', window: 'all', count: 2, expectRev: 1 }] })
    assert.equal(second.rev, 2)
    assert.equal(home.read((reader: any) => reader.getUsage({ prefix: 'skill:only' })[0]?.updatedRev), 2)
    assert.equal(home.contentRevision(), 0)

    await assert.rejects(
      () => home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:only', window: 'all', count: 3, expectRev: 1 }] }),
      (error: { code?: string }) => error.code === 'STALE',
    )
    await assert.rejects(
      () => home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'rev.stale', value: 'bad', expect: 'missing' }] }),
      (error: { code?: string }) => error.code === 'STALE',
    )
    const c1 = await vault.commit({ base: 0, intent: 'test.only', summary: 'A only one', changes: [] }, { actor: human, origin: 'ui' })
    const c2 = await vault.commit({ base: c1.commit.seq, intent: 'test.only', summary: 'A only two', changes: [] }, { actor: human, origin: 'ui' })
    assert.equal(vault.db.getCommitGlobalRev(c1.commit.seq), 3)
    assert.equal(vault.db.getCommitGlobalRev(c2.commit.seq), 4)
    await assert.rejects(
      () => vault.commit({ base: 0, intent: 'test.only', summary: 'stale base', changes: [] }, { actor: human, origin: 'ui' }),
      (error: { code?: string }) => error.code === 'STALE',
    )
    assert.equal(home.revision(), 4)
    assert.equal(home.contentRevision(), 2)
    const txs = home.read((reader: any) => summarizeTx(reader))
    assert.deepEqual(txs.map((tx) => [tx.cls, tx.rev, tx.baseRevision]), [['A', 4, 3], ['A', 3, 0], ['B', 2, 0], ['B', 1, 0]])
  } finally {
    vault.close()
  }
})

test('WP1 Slice 2: reopen continues the persistent counter without reuse across A and B writes', async () => {
  const { vault, root, heldRoot, io } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const b1 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'reopen.k', value: 'one' }] })
    assert.equal(b1.rev, 1)
    await assert.rejects(
      () => home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'reopen.k', value: 'bad', expect: 'other' }] }),
      (error: { code?: string }) => error.code === 'STALE',
    )
    assert.equal(home.revision(), 1)
  } finally {
    vault.close()
  }
  const reopened = await openVault({ root, heldRoot, io })
  try {
    const home = new VaultMemoryHome(reopened)
    assert.equal(home.revision(), 1)
    const b2 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'reopen.k', value: 'two', expect: 'one' }] })
    assert.equal(b2.rev, 2)
    const blob = reopened.putText('---\nname: rev\ndescription: Revision test\n---\n\n# Rev\n', 'skill-doc')
    const commit = await reopened.commit({
      base: 0, intent: 'skill.create', summary: 'create rev',
      changes: [{ op: 'put', path: 'skills/rev/SKILL.md', blob }],
    }, { actor: human, origin: 'ui' })
    assert.equal(reopened.db.getCommitGlobalRev(commit.commit.seq), 3)
    const b3 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'reopen.k', value: 'three', expect: 'two' }] })
    assert.equal(b3.rev, 4)
    assert.equal(home.revision(), 4)
    assert.deepEqual(home.read((reader: any) => summarizeTx(reader)).map((tx) => [tx.cls, tx.rev]), [['B', 4], ['A', 3], ['B', 2], ['B', 1]])
  } finally {
    reopened.close()
  }
  const again = await openVault({ root, heldRoot, io })
  try {
    assert.equal(new VaultMemoryHome(again).revision(), 4)
  } finally {
    again.close()
  }
})

test('WP1 Slice 2: counter accepts revisions above 32-bit and fails closed on invalid or overflowing values', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const setCounter = (value: string): void => { vault.db.db.prepare("UPDATE meta SET value = ? WHERE key = 'revision_counter'").run(value) }
    setCounter('2147483648')
    assert.equal(vault.db.revision(), 2147483648)
    const big = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'big.k', value: '1' }] })
    assert.equal(big.rev, 2147483649)
    assert.equal(vault.db.getCommitGlobalRev(0), 0)

    setCounter(String(Number.MAX_SAFE_INTEGER - 1))
    const max = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'big.k2', value: '1' }] })
    assert.equal(max.rev, Number.MAX_SAFE_INTEGER)
    const stateCount = Number((vault.db.db.prepare('SELECT COUNT(*) AS count FROM state_tx').get() as { count: number }).count)
    await assert.rejects(
      () => home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'big.k3', value: '1' }] }),
      (error: { code?: string; params?: { reason?: string } }) => error.code === 'VAULT_CORRUPT' && error.params?.reason === 'revision-overflow',
    )
    assert.equal(Number((vault.db.db.prepare('SELECT COUNT(*) AS count FROM state_tx').get() as { count: number }).count), stateCount)
    assert.equal(vault.db.getMeta('revision_counter'), String(Number.MAX_SAFE_INTEGER))
    assert.equal(vault.db.getProjectedMeta('big.k3'), null)

    for (const invalid of ['-1', '1.5', '01', '9007199254740993', 'abc', '']) {
      setCounter(invalid)
      assert.throws(() => vault.db.revision(), (error: { code?: string; params?: { reason?: string } }) => error.code === 'VAULT_CORRUPT' && error.params?.reason === 'revision-counter')
      await assert.rejects(
        () => home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'bad.counter', value: '1' }] }),
        (error: { code?: string; params?: { reason?: string } }) => error.code === 'VAULT_CORRUPT' && error.params?.reason === 'revision-counter',
      )
    }
  } finally {
    vault.close()
  }
})

test('WP1 Slice 2: real v4 history upgrades once by event order and keeps CAS, ordering and counter across reopen', async () => {
  const { vault, root, heldRoot, io } = await freshVault()
  const file = join(root, 'state.db')
  let before: TxSummary[] = []
  let b2tx = ''
  try {
    const home = new VaultMemoryHome(vault)
    const svc = new MemoryService(home as any)
    const a1 = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'migration fact one' }], actor: USER })
    assert.equal(a1.receipt?.rev, 1)
    const b1 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'mig.k', value: 'one' }] })
    const a2 = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'migration fact two' }], actor: USER })
    const b2 = await home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:mig', window: 'all', count: 1 }] })
    const b3 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'mig.k2', value: 'two' }] })
    const a3 = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'migration fact three' }], actor: USER })
    assert.deepEqual([b1.rev, b2.rev, b3.rev], [2, 4, 5])
    assert.deepEqual([a1.receipt?.rev, a2.receipt?.rev, a3.receipt?.rev], [1, 3, 6])
    assert.equal(home.revision(), 6)
    before = home.read((reader: any) => summarizeTx(reader))
    assert.deepEqual(before.map((tx) => [tx.rev, tx.cls]), [[6, 'A'], [5, 'B'], [4, 'B'], [3, 'A'], [2, 'B'], [1, 'A']])
    b2tx = b2.txId
  } finally {
    vault.close()
  }
  downgradeToV4(file)
  const original = new Uint8Array(await readFile(file))
  assert.throws(
    () => VaultDb.open(io, file, io.now(), true),
    (error: { code?: string; params?: { reason?: string } }) => error.code === 'VAULT_CORRUPT' && error.params?.reason === 'schema-version',
  )
  assert.deepEqual(new Uint8Array(await readFile(file)), original, 'readOnly open of a v4 file never upgrades or writes')

  const reopened = await openVault({ root, io, heldRoot })
  try {
    const home = new VaultMemoryHome(reopened)
    assert.equal(home.revision(), 6)
    const after = home.read((reader: any) => summarizeTx(reader))
    assert.deepEqual(after, before, 'migrated tx order and revisions are stable across same-second commits and B interleaving')
    const raw = new DatabaseSync(file, { readOnly: true })
    try {
      assert.equal(Number((raw.prepare("SELECT value FROM meta WHERE key = 'revision_counter'").get() as { value: string }).value), 6)
      assert.equal(String((raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), '5')
      assert.equal(Number((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), 5)
      const commitRevs = (raw.prepare('SELECT global_rev FROM commits ORDER BY seq ASC').all() as Array<{ global_rev: number }>).map((row) => Number(row.global_rev))
      assert.deepEqual(commitRevs, [1, 3, 6])
      const stateRevs = (raw.prepare('SELECT tx_id, rev FROM state_tx ORDER BY seq ASC').all() as Array<{ tx_id: string; rev: number }>)
      assert.deepEqual(stateRevs.map((row) => Number(row.rev)), [2, 4, 5])
      assert.equal(stateRevs.find((row) => row.tx_id === b2tx)?.rev, 4)
      const usage = raw.prepare('SELECT updated_rev, updated_tx FROM usage_state WHERE key = ? AND window = ?').get('skill:mig', 'all') as { updated_rev: number; updated_tx: string }
      assert.equal(Number(usage.updated_rev), 4, 'usage_state.updated_rev is rewritten to the owning state tx global rev')
      assert.equal(usage.updated_tx, b2tx)
    } finally { raw.close() }

    const nextB = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'mig.k', value: 'after-upgrade', expect: 'one' }] })
    assert.equal(nextB.rev, 7)
    await assert.rejects(
      () => home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'mig.k', value: 'bad', expect: 'one' }] }),
      (error: { code?: string }) => error.code === 'STALE',
    )
    assert.equal(home.revision(), 7)
    const nextUsage = await home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:mig', window: 'all', count: 2, expectRev: 4 }] })
    assert.equal(nextUsage.rev, 8)
    const svc = new MemoryService(home as any)
    const a4 = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'after migration fact' }], actor: USER })
    assert.equal(a4.receipt?.rev, 9)
    assert.equal(home.revision(), 9)
    assert.equal(home.contentRevision(), 4)
    assert.equal(reopened.db.getCommitGlobalRev(4), 9)
  } finally {
    reopened.close()
  }
  const again = await openVault({ root, io, heldRoot })
  try {
    assert.equal(new VaultMemoryHome(again).revision(), 9)
    assert.equal(new VaultMemoryHome(again).read((reader: any) => reader.getTx(b2tx)?.rev), 4)
  } finally {
    again.close()
  }
})

test('WP1 Slice 2: v4 migration merges commits without events by commits.seq after the nearest anchored commit', async () => {
  const { vault, root, heldRoot, io } = await freshVault()
  const file = join(root, 'state.db')
  try {
    const home = new VaultMemoryHome(vault)
    const svc = new MemoryService(home as any)
    await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'silent fact one' }], actor: USER })
    await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'silent fact two' }], actor: USER })
    const b = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'silent.k', value: 'v' }] })
    assert.equal(b.rev, 3)
    await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'silent fact three' }], actor: USER })
  } finally {
    vault.close()
  }
  downgradeToV4(file, (db) => {
    db.prepare('UPDATE commits SET seq = 5 WHERE seq = 3').run()
    const insert = db.prepare('INSERT INTO commits(seq, id, parent_id, parent_seq, manifest, changes, actor, origin, intent, summary, reason, created_at, request_id) VALUES(?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)')
    insert.run(3, 'tx_silent_3', '{"entries":[]}', '[]', '{"kind":"system"}', 'system', 'test.silent', 'silent three', 0)
    insert.run(4, 'tx_silent_4', '{"entries":[]}', '[]', '{"kind":"system"}', 'system', 'test.silent', 'silent four', 0)
  })
  const db = VaultDb.open(io, file, io.now())
  try {
    const rows = db.db.prepare('SELECT seq, id, global_rev FROM commits ORDER BY seq ASC').all() as Array<{ seq: number; id: string; global_rev: number }>
    assert.deepEqual(rows.map((row) => [Number(row.seq), Number(row.global_rev)]), [[1, 1], [2, 2], [3, 3], [4, 4], [5, 6]])
    const states = db.db.prepare('SELECT rev FROM state_tx ORDER BY seq ASC').all() as Array<{ rev: number }>
    assert.deepEqual(states.map((row) => Number(row.rev)), [5])
    assert.equal(db.revision(), 6)
  } finally {
    db.close()
  }
  const again = VaultDb.open(io, file, io.now())
  try {
    assert.equal(again.revision(), 6)
    assert.deepEqual((again.db.prepare('SELECT global_rev FROM commits ORDER BY seq ASC').all() as Array<{ global_rev: number }>).map((row) => Number(row.global_rev)), [1, 2, 3, 4, 6])
  } finally {
    again.close()
  }
})

test('WP1 Slice 2: inconsistent v4 history rejects the upgrade atomically and leaves the file untouched at v4', async () => {
  const { vault, root, io } = await freshVault()
  const file = join(root, 'state.db')
  try {
    const home = new VaultMemoryHome(vault)
    await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'broken.k', value: '1' }] })
  } finally {
    vault.close()
  }
  downgradeToV4(file, (db) => {
    const seq = Number((db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM events').get() as { seq: number }).seq)
    db.prepare('INSERT INTO state_tx(seq, tx_id, kind, actor, at, rev, run_id, result, base_revision) VALUES(?, ?, ?, ?, ?, ?, NULL, ?, 0)').run(seq, 'tx_b_ghost', 'meta.set', '{}', 0, 999, '{}')
  })
  assert.throws(
    () => VaultDb.open(io, file, io.now()),
    (error: { code?: string; params?: { reason?: string } }) => error.code === 'VAULT_CORRUPT' && error.params?.reason === 'revision-migration-state-tx-unanchored',
  )
  const raw = new DatabaseSync(file, { readOnly: true })
  try {
    assert.equal(Number((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), 4)
    assert.equal(String((raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value), '4')
    assert.equal((raw.prepare('PRAGMA table_info(commits)').all() as Array<{ name: string }>).some((column) => column.name === 'global_rev'), false)
    assert.equal(raw.prepare("SELECT value FROM meta WHERE key = 'revision_counter'").get(), undefined)
    assert.equal(Number((raw.prepare("SELECT COUNT(*) AS count FROM state_tx WHERE tx_id = 'tx_b_ghost'").get() as { count: number }).count), 1)
  } finally { raw.close() }
})

test('WP1 Slice 2: run finish reports the persisted global revision without consuming another one', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    await vault.commit({ base: 0, intent: 'test.run', summary: 'A before run', changes: [] }, { actor: human, origin: 'ui' })
    const state = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'run.rev', value: '1' }] })
    assert.equal(state.rev, 2)
    const owner = { instanceId: 'rev-run-owner', pid: 9001 }
    const claimed = await home.run.claim({ kind: 'curator', key: 'rev-run', owner, ttlMs: 60_000 })
    assert.equal(claimed.claimed, true)
    assert.equal(home.revision(), 2)
    assert.equal(vault.headSeq(), 1, 'content sequence is intentionally behind the global revision here')
    const finished = await home.run.finish(claimed.runId!, owner, 'succeeded')
    assert.equal(finished.rev, 2)
    assert.equal(home.revision(), 2, 'run finish is an audit event, not an A/B transaction')
    assert.equal(vault.headSeq(), 1)
    assert.deepEqual(home.read((reader: any) => summarizeTx(reader)).map((tx) => [tx.cls, tx.rev]), [['B', 2], ['A', 1]])
  } finally {
    vault.close()
  }
})

test('WP1 Slice 2: v4 migration rewrites deduplicated B receipts to the migrated global revision', async () => {
  const { vault, root, heldRoot, io } = await freshVault()
  const file = join(root, 'state.db')
  let txId = ''
  try {
    const home = new VaultMemoryHome(vault)
    const first = await home.state({ kind: 'usage.bump', actor: USER, dedupeKey: 'migrate-dedupe', usage: [{ key: 'skill:dedupe-mig', window: 'all', count: 1 }] })
    assert.equal(first.rev, 1)
    txId = first.txId
  } finally {
    vault.close()
  }
  downgradeToV4(file)
  // A real v4 dedupe receipt embedded the old local state rev (5001+), not the global rev assigned by the upgrade.
  const rawW = new DatabaseSync(file)
  try {
    const row = rawW.prepare("SELECT key, value FROM meta_state WHERE key LIKE 'state.dedupe.%'").get() as { key: string; value: string }
    const parsed = JSON.parse(row.value) as { txId: string; rev: number; artifactIds: string[] }
    assert.equal(parsed.txId, txId)
    rawW.prepare('UPDATE meta_state SET value = ? WHERE key = ?').run(JSON.stringify({ ...parsed, rev: 5001 }), row.key)
  } finally { rawW.close() }
  const reopened = await openVault({ root, io, heldRoot })
  try {
    const home = new VaultMemoryHome(reopened)
    assert.equal((home.read((reader: any) => reader.getTx(txId)) as { rev: number }).rev, 1)
    const deduped = await home.state({ kind: 'usage.bump', actor: USER, dedupeKey: 'migrate-dedupe', usage: [{ key: 'skill:dedupe-mig', window: 'all', count: 1 }] })
    assert.equal(deduped.deduped, true)
    assert.equal(deduped.rev, 1, 'the deduplicated receipt returns the migrated global rev, not the old local rev')
    assert.equal(deduped.txId, txId)
    assert.equal(home.revision(), 1)
  } finally {
    reopened.close()
  }
})

test('WP1 Slice 2: v4 migration rejects unmappable usage/dedupe owners and malformed state events instead of mixing revisions', async () => {
  const cases: Array<{ name: string; reason: string; mutate: (db: DatabaseSync) => void }> = [
    { name: 'usage updated_tx not anchored as a state tx', reason: 'revision-migration-usage-owner', mutate: (db) => { db.prepare("UPDATE usage_state SET updated_tx = 'tx_b_missing', updated_rev = 5001 WHERE updated_tx IS NOT NULL").run() } },
    { name: 'usage local rev without owner', reason: 'revision-migration-usage-owner', mutate: (db) => { db.prepare('UPDATE usage_state SET updated_tx = NULL, updated_rev = 5001 WHERE updated_tx IS NOT NULL').run() } },
    { name: 'dedupe record points at unknown tx', reason: 'revision-migration-dedupe', mutate: (db) => { for (const row of db.prepare("SELECT key, value FROM meta_state WHERE key LIKE 'state.dedupe.%'").all() as Array<{ key: string; value: string }>) { const parsed = JSON.parse(row.value) as { txId: string; rev: number }; db.prepare('UPDATE meta_state SET value = ? WHERE key = ?').run(JSON.stringify({ ...parsed, txId: 'tx_b_missing' }), row.key) } } },
    { name: 'malformed legacy.state.tx payload', reason: 'revision-migration-state-event', mutate: (db) => { const seq = Number((db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM events').get() as { seq: number }).seq); db.prepare('INSERT INTO events(seq, at, kind, actor, commit_id, payload) VALUES(?, ?, ?, ?, NULL, ?)').run(seq, 0, 'legacy.state.tx', '{"kind":"system"}', 'null') } },
  ]
  for (const item of cases) {
    const { vault, root, io } = await freshVault()
    const file = join(root, 'state.db')
    try {
      const home = new VaultMemoryHome(vault)
      await home.state({ kind: 'usage.bump', actor: USER, dedupeKey: 'owner-check', usage: [{ key: 'skill:owner', window: 'all', count: 1 }] })
    } finally { vault.close() }
    downgradeToV4(file, item.mutate)
    assert.throws(() => VaultDb.open(io, file, io.now()), (error: { code?: string; params?: { reason?: string } }) => error.code === 'VAULT_CORRUPT' && error.params?.reason === item.reason, item.name)
    const raw = new DatabaseSync(file, { readOnly: true })
    try {
      assert.equal(Number((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), 4, `${item.name}: failed migration stays rolled back at v4`)
      assert.equal((raw.prepare('PRAGMA table_info(commits)').all() as Array<{ name: string }>).some((column) => column.name === 'global_rev'), false, `${item.name}: rolled back global_rev column`)
    } finally { raw.close() }
  }
})

test('WP1 Slice 2: open-time invariant rejects duplicate state_tx revisions even when counts and ranges look valid', async () => {
  const { vault, root, heldRoot, io } = await freshVault()
  const file = join(root, 'state.db')
  let s2tx = ''
  try {
    const home = new VaultMemoryHome(vault)
    const s1 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'dup.a', value: '1' }] })
    const s2 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'dup.b', value: '1' }] })
    assert.deepEqual([s1.rev, s2.rev], [1, 2])
    s2tx = s2.txId
    const c1 = await vault.commit({ base: 0, intent: 'test.dup', summary: 'dup c1', changes: [] }, { actor: human, origin: 'ui' })
    const c2 = await vault.commit({ base: c1.commit.seq, intent: 'test.dup', summary: 'dup c2', changes: [] }, { actor: human, origin: 'ui' })
    assert.equal(vault.db.getCommitGlobalRev(c2.commit.seq), 4)
  } finally { vault.close() }
  // State revs become [1, 1] while commits keep [3, 4]: count 4 == counter, every rev in range, no A/B collision, yet rev 2 is missing and 1 is reused.
  const raw = new DatabaseSync(file)
  try { raw.prepare('UPDATE state_tx SET rev = 1 WHERE tx_id = ?').run(s2tx) } finally { raw.close() }
  assert.throws(
    () => VaultDb.open(io, file, io.now(), true),
    (error: { code?: string; params?: { reason?: string; rev?: number } }) => error.code === 'VAULT_CORRUPT' && error.params?.reason === 'revision-state-duplicate' && error.params?.rev === 1,
  )
  void heldRoot
})

test('WP1 Slice 2: apply receipt derives memory.changed from the content parent, not from the global baseRevision', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    await vault.commit({ base: 0, intent: 'test.before', summary: 'A before memory', changes: [] }, { actor: human, origin: 'ui' })
    await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'receipt.gap', value: '1' }] })
    assert.equal(home.revision(), 2)
    assert.equal(home.contentRevision(), 1)
    const text = '- fact created now\n'
    const hash = createHash('sha256').update(text, 'utf8').digest('hex')
    const plan: LegacyPlan = {
      kind: 'memory.write', actor: { type: 'user', id: 'u1' },
      title: 'memory memory: 1 operation(s)', rationale: 'receipt base probe',
      baseRevision: home.revision(),
      ops: [{ op: 'write', path: 'memory/MEMORY.md', pathKind: 'memory', content: { hash, kind: 'memory', text, mode: 0o644 }, expectedBefore: null, mode: 0o644 }],
      events: [], preview: { files: [] }, policy: { requiresApproval: false, reasons: [] },
      meta: { target: 'memory', operations: [{ action: 'add', facts: 'fact created now', date: '2026-12-20' }], origin: 'user' },
    }
    const receipt = await home.apply(plan)
    assert.equal(receipt.rev, 3)
    assert.equal(receipt.contentRev, 2)
    assert.equal(receipt.baseRevision, 2)
    assert.equal(receipt.events[0]?.type, 'memory.changed')
    assert.equal(receipt.events[0]?.payload.action, 'created', 'baseRevision is the global CAS rev (2) while the content parent is commit seq 1')
    assert.equal(vault.listEvents({ kinds: ['memory.write'] }).at(-1)?.payload.action, 'created')
  } finally {
    vault.close()
  }
})
