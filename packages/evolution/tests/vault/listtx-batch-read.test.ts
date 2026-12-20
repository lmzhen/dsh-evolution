import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { freshVault, human } from './helpers.ts'
import type { Vault } from '../../src/vault/vault.ts'

const USER = { type: 'user', id: 'u1' }
const SKILL = 'skills/demo/SKILL.md'

function skillText(version: number): string {
  return `---\nname: demo\ndescription: Demo skill\n---\n\n# Demo\n\nversion ${version}\n`
}

async function commitVersion(vault: Vault, base: number, version: number, extra: { intent?: string; summary?: string; reason?: string } = {}) {
  return await vault.commit({
    base,
    intent: extra.intent ?? 'skill.update',
    summary: extra.summary ?? `update demo v${version}`,
    ...(extra.reason === undefined ? {} : { reason: extra.reason }),
    changes: [{ op: 'put', path: SKILL, blob: vault.putText(skillText(version), 'skill-doc') }],
  }, { actor: human, origin: 'ui' })
}

async function attachTxMeta(vault: Vault, commitId: string, payload: Record<string, unknown>): Promise<void> {
  await vault.appendEvents([{ kind: 'legacy.tx.meta', payload }], { commitId })
}

test('listCommitHeaders joins parent global rev and tx_meta in one batch read with point-query parity', async () => {
  const { vault } = await freshVault()
  try {
    const c1 = await commitVersion(vault, 0, 1, { intent: 'skill.create', summary: 'create demo' })
    const c2 = await commitVersion(vault, c1.headSeq, 2, { reason: 'tidy the heading' })
    const meta = { runId: 'run-header', undoOf: 'tx-earlier', migrationRef: 'm-1' }
    await attachTxMeta(vault, c2.commit.id, meta)
    const headers = vault.db.listCommitHeaders(10)
    assert.deepEqual(headers.map((header) => header.seq), [2, 1])
    const [h2, h1] = headers
    assert.equal(h1?.baseRevision, 0)
    assert.equal(h1?.legacyMeta, null)
    assert.equal(h2?.baseRevision, vault.db.getCommitGlobalRev(c1.commit.seq))
    assert.deepEqual(h2?.legacyMeta, meta)
    for (const header of headers) {
      const full = vault.db.getCommit(header.seq)!
      assert.equal(header.id, full.id)
      assert.equal(header.parentSeq, full.parentSeq)
      assert.equal(header.intent, full.intent)
      assert.equal(header.summary, full.summary)
      assert.equal(header.reason, full.reason)
      assert.equal(header.createdAt, full.createdAt)
      assert.equal(header.rev, vault.db.getCommitGlobalRev(header.seq))
      assert.equal(header.baseRevision, header.parentSeq === null ? 0 : vault.db.getCommitGlobalRev(header.parentSeq))
      assert.deepEqual(header.legacyMeta, vault.db.getTxMeta(header.id))
    }
  } finally { vault.close() }
})

test('listTx keeps mixed A/B DTOs, ordering, beforeRev and filters; joined A rows equal the getTx point-read path', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const a1 = await commitVersion(vault, 0, 1, { intent: 'skill.create', summary: 'create demo' })
    await attachTxMeta(vault, a1.commit.id, { runId: 'run-1', undoOf: 'tx-origin' })
    const b1 = await home.state({ kind: 'meta.set', actor: USER, meta: [{ key: 'parity.k', value: 'v1', expect: null }] })
    const a2 = await commitVersion(vault, a1.headSeq, 2, { intent: 'skill.update', summary: 'update demo' })
    await attachTxMeta(vault, a2.commit.id, { runId: 'run-2' })
    const b2 = await home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:parity', window: 'all', count: 2 }] })
    const a3 = await commitVersion(vault, a2.headSeq, 3, { intent: 'skill.update', summary: 'update demo 3', reason: 'third edit' })

    const all = home.read((reader) => reader.listTx({ limit: 20 }))
    assert.deepEqual(all.map((tx) => [tx.class, tx.rev, tx.baseRevision, tx.kind]), [
      ['A', 5, 3, 'skill.update'],
      ['B', 4, 0, 'usage.bump'],
      ['A', 3, 1, 'skill.update'],
      ['B', 2, 0, 'meta.set'],
      ['A', 1, 0, 'skill.create'],
    ])
    assert.equal(all[0]?.txId, a3.commit.id)
    assert.deepEqual(all[0]?.actor, { type: 'user', id: 'tester' })
    assert.deepEqual(all[0]?.result, { title: 'update demo 3', summary: 'update demo 3', reason: 'third edit' })
    assert.deepEqual([all[0]?.runId, all[0]?.undoOf, all[0]?.proposalId, all[0]?.migrationRef], [null, null, null, null])
    const a1Row = all.find((tx) => tx.txId === a1.commit.id)
    assert.deepEqual([a1Row?.runId, a1Row?.undoOf], ['run-1', 'tx-origin'])
    const a2Row = all.find((tx) => tx.txId === a2.commit.id)
    assert.deepEqual([a2Row?.runId, a2Row?.undoOf], ['run-2', null])
    assert.equal(all.find((tx) => tx.txId === b1.txId)?.runId, null)
    assert.equal(all.find((tx) => tx.txId === b2.txId)?.baseRevision, 0)

    // The batched A header path produces exactly the same DTO as the single-commit point-read path.
    for (const row of all) {
      assert.deepEqual(row, home.read((reader) => reader.getTx(String(row.txId))), `DTO parity for ${String(row.class)} ${String(row.txId)}`)
    }

    const query = (q: { class?: 'A' | 'B'; kind?: string; runId?: string; limit?: number; beforeRev?: number }) => home.read((reader) => reader.listTx(q))
    assert.deepEqual(query({ class: 'A' }).map((tx) => tx.txId), [a3.commit.id, a2.commit.id, a1.commit.id])
    assert.deepEqual(query({ class: 'B' }).map((tx) => tx.txId), [b2.txId, b1.txId])
    assert.deepEqual(query({ kind: 'skill.update' }).map((tx) => tx.txId), [a3.commit.id, a2.commit.id])
    assert.deepEqual(query({ runId: 'run-2' }).map((tx) => tx.txId), [a2.commit.id])
    assert.deepEqual(query({ beforeRev: 3 }).map((tx) => [tx.class, tx.rev]), [['B', 2], ['A', 1]])
    assert.deepEqual(query({ class: 'A', beforeRev: 5, limit: 1 }).map((tx) => tx.rev), [3])
    assert.deepEqual(query({ limit: 2 }).map((tx) => tx.rev), [5, 4])

    // tx_meta is read live through the join (a later metadata upsert is visible without stale caching).
    await attachTxMeta(vault, a3.commit.id, { runId: 'run-3', undoOf: 'tx-next' })
    const refreshed = query({ class: 'A', limit: 1 })[0]
    assert.deepEqual([refreshed?.runId, refreshed?.undoOf], ['run-3', 'tx-next'])
  } finally { vault.close() }
})

async function measureAClassScan(commitCount: number): Promise<{ rows: number; prepares: number; metaCalls: number; revCalls: number }> {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    for (let i = 1; i <= commitCount; i += 1) {
      const committed = await commitVersion(vault, i - 1, i)
      if (i % 3 === 0) await attachTxMeta(vault, committed.commit.id, { runId: `run-${i}`, undoOf: `tx-${i - 1}` })
    }
    let metaCalls = 0
    let revCalls = 0
    const getMeta = vault.db.getTxMeta.bind(vault.db)
    vault.db.getTxMeta = (id: string) => { metaCalls += 1; return getMeta(id) }
    const getRev = vault.db.getCommitGlobalRev.bind(vault.db)
    vault.db.getCommitGlobalRev = (seq: number) => { revCalls += 1; return getRev(seq) }
    let prepares = 0
    const raw = vault.db.db
    const originalPrepare = raw.prepare.bind(raw)
    raw.prepare = ((sql: string) => { prepares += 1; return originalPrepare(sql) }) as typeof raw.prepare
    let rows = 0
    try {
      for (let round = 0; round < 3; round += 1) {
        metaCalls = 0
        revCalls = 0
        prepares = 0
        rows = home.read((reader) => reader.listTx({ class: 'A', limit: 100000 })).length
      }
    } finally {
      raw.prepare = originalPrepare
    }
    return { rows, prepares, metaCalls, revCalls }
  } finally { vault.close() }
}

test('listTx A-row SQL count is constant and makes no per-row tx_meta/parent-rev point queries', async () => {
  const small = await measureAClassScan(2)
  const large = await measureAClassScan(30)
  assert.equal(small.rows, 2)
  assert.equal(large.rows, 30)
  assert.equal(small.metaCalls, 0, 'joined tx_meta replaces getTxMeta per A row')
  assert.equal(large.metaCalls, 0)
  assert.equal(small.revCalls, 0, 'joined parent global_rev replaces getCommitGlobalRev per A row')
  assert.equal(large.revCalls, 0)
  assert.equal(large.prepares, small.prepares, 'SQL statement count does not grow with A row count')
  assert.ok(small.prepares <= 8, `constant overhead stays small (got ${small.prepares})`)
})

test('listCommitHeaders refuses a missing parent global rev instead of silently projecting baseRevision 0', async () => {
  const { vault } = await freshVault()
  try {
    const c1 = await commitVersion(vault, 0, 1, { intent: 'skill.create' })
    await commitVersion(vault, c1.headSeq, 2)
    vault.db.db.prepare('DELETE FROM commits WHERE seq = ?').run(c1.commit.seq)
    assert.throws(
      () => vault.db.listCommitHeaders(10),
      (error: { code?: string; params?: Record<string, unknown> }) => error.code === 'VAULT_CORRUPT' && error.params?.reason === 'commit-global-rev',
    )
  } finally { vault.close() }
})

test('A-only listTx pushes the final limit to SQL only when no post-filter runId is requested', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    let head = 0
    for (let i = 1; i <= 4; i += 1) head = (await commitVersion(vault, head, i, { intent: 'skill.update' })).headSeq
    const calls: Array<{ limit?: number; filter?: { intent?: string; beforeRev?: number } }> = []
    const original = vault.db.listCommitHeaders.bind(vault.db)
    vault.db.listCommitHeaders = (limit?: number, filter?: { intent?: string; beforeRev?: number }) => {
      calls.push({ ...(limit === undefined ? {} : { limit }), ...(filter === undefined ? {} : { filter }) })
      return original(limit, filter)
    }
    const top = home.read((reader) => reader.listTx({ class: 'A', kind: 'skill.update', limit: 2 }))
    assert.deepEqual(top.map((row) => row.rev), [4, 3])
    assert.deepEqual(calls.at(-1), { limit: 2, filter: { intent: 'skill.update' } })
    home.read((reader) => reader.listTx({ class: 'A', kind: 'skill.update', limit: 2, runId: 'run-1' }))
    assert.equal(calls.at(-1)?.limit, Number.MAX_SAFE_INTEGER, 'runId still needs post-mapping filtering')
    home.read((reader) => reader.listTx({ class: 'A', kind: 'skill.update', limit: 2 }))
    assert.equal(calls.at(-1)?.limit, 2)
  } finally { vault.close() }
})
