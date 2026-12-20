import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { importV1Home } from '../../src/migrate/v1-source.ts'
import { freshVault } from '../vault/helpers.ts'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

test('V1 migration reconstructs historical A transactions as an E2 commit chain plus final import commit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-history-'))
  const old = join(dir, 'old-evolution')
  await mkdir(old, { recursive: true })
  const oldText = 'old memory\n'
  const newText = 'new memory\n'
  const db = new DatabaseSync(join(old, 'home.db'))
  try {
    db.exec(`
      CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB);
      CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER);
      CREATE TABLE tx(tx_id TEXT PRIMARY KEY, "class" TEXT, kind TEXT, actor_type TEXT, actor_id TEXT, at INTEGER, base_rev INTEGER, rev INTEGER, result_json TEXT);
      CREATE TABLE tx_op(tx_id TEXT, seq INTEGER, op TEXT, path TEXT, before_hash TEXT, after_hash TEXT);
      PRAGMA application_id = 0x45564f4c;
      PRAGMA user_version = 1;
    `)
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(oldText), oldText)
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(newText), newText)
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('memory/MEMORY.md', 'memory', null, sha(newText))
    const insertTx = db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
    insertTx.run('tx1', 'A', 'memory.write', 'user', 'u1', 100, 0, 1, JSON.stringify({ summary: 'add old' }))
    insertTx.run('tx2', 'A', 'memory.write', 'user', 'u1', 200, 1, 2, JSON.stringify({ title: 'update new', rationale: 'why' }))
    insertTx.run('txb', 'B', 'run.finish', 'system', null, 150, 1, 3, null)
    const insertOp = db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash) VALUES(?, ?, ?, ?, ?, ?)')
    insertOp.run('tx1', 1, 'write', 'memory/MEMORY.md', null, sha(oldText))
    insertOp.run('tx2', 1, 'write', 'memory/MEMORY.md', sha(oldText), sha(newText))
  } finally {
    db.close()
  }
  const { vault, root } = await freshVault()
  try {
    const result = await importV1Home(vault, old)
    assert.deepEqual(result.report.history, { imported: true, commits: 3 })
    assert.equal(result.committed, true)
    assert.equal(vault.headSeq(), 3)
    assert.equal(vault.snapshot(1).manifest.entries[0]?.blob, sha(oldText))
    assert.equal(vault.snapshot(2).manifest.entries[0]?.blob, sha(newText))
    const commits = vault.db.listCommits(10).reverse()
    assert.deepEqual(commits.map((commit) => commit.intent), ['memory.write', 'memory.write', 'migration.import'])
    assert.equal(commits[0]?.summary, 'add old')
    assert.equal(commits[0]?.actor.kind, 'human')
    assert.equal(commits[0]?.origin, 'ui')
    assert.equal(commits[0]?.createdAt, 100)
    assert.equal(commits[1]?.summary, 'update new')
    assert.equal(commits[1]?.reason, 'why')
    assert.equal(commits[2]?.origin, 'migration')
    assert.deepEqual(commits[2]?.changes, [])
    assert.equal(commits[2]?.parentSeq, 2)
    assert.equal(await readFile(join(root, 'memory', 'MEMORY.md'), 'utf8'), newText)
    const home = new VaultMemoryHome(vault)
    const txs = home.read((reader: any) => reader.listTx())
    assert.deepEqual(txs.map((tx: { kind: string }) => tx.kind), ['migration.import', 'memory.write', 'memory.write'])
  } finally {
    vault.close()
  }
})

test('WP4 v1 history does not copy final attrs onto earlier skill versions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-history-attrs-'))
  const old = join(dir, 'old-evolution')
  await mkdir(old, { recursive: true })
  const oldDoc = '---\nname: hist\ndescription: History\n---\n\nold body\n'
  const newDoc = '---\nname: hist\ndescription: History\n---\n\nnew body\n'
  const db = new DatabaseSync(join(old, 'home.db'))
  try {
    db.exec(`
      CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB);
      CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER);
      CREATE TABLE tx(tx_id TEXT PRIMARY KEY, "class" TEXT, kind TEXT, actor_type TEXT, actor_id TEXT, at INTEGER, base_rev INTEGER, rev INTEGER, result_json TEXT);
      CREATE TABLE tx_op(tx_id TEXT, seq INTEGER, op TEXT, path TEXT, before_hash TEXT, after_hash TEXT);
      PRAGMA application_id = 0x45564f4c;
      PRAGMA user_version = 1;
    `)
    const put = db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)')
    put.run(sha(oldDoc), oldDoc); put.run(sha(newDoc), newDoc); put.run(sha(''), '')
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('skills/hist/SKILL.md', 'skill', 'hist', sha(newDoc))
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('markers/hist/.pinned', 'marker', 'hist', sha(''))
    const tx = db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
    tx.run('tx1', 'A', 'skill.create', 'user', 'u1', 100, 0, 1, JSON.stringify({ summary: 'create hist' }))
    tx.run('tx2', 'A', 'skill.update', 'user', 'u1', 200, 1, 2, JSON.stringify({ summary: 'update hist' }))
    const op = db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash) VALUES(?, ?, ?, ?, ?, ?)')
    op.run('tx1', 1, 'write', 'skills/hist/SKILL.md', null, sha(oldDoc))
    op.run('tx2', 1, 'write', 'skills/hist/SKILL.md', sha(oldDoc), sha(newDoc))
  } finally { db.close() }
  const { vault } = await freshVault()
  try {
    const result = await importV1Home(vault, old)
    assert.equal(result.report.history.imported, true)
    const early = vault.snapshot(1).manifest.entries.find((entry) => entry.path === 'skills/hist/SKILL.md')
    const latest = vault.snapshot().manifest.entries.find((entry) => entry.path === 'skills/hist/SKILL.md')
    assert.equal(early?.attrs?.pinned, undefined, 'historical version must not inherit final pinned marker')
    assert.equal(latest?.attrs?.pinned, true, 'final imported manifest keeps real attrs')
  } finally { vault.close() }
})

test('V1 history skips invalid legacy backup paths instead of failing E2 manifest validation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-history-invalid-'))
  const old = join(dir, 'old-evolution')
  await mkdir(old, { recursive: true })
  const valid = 'memory\n'
  const backup = 'backup\n'
  const db = new DatabaseSync(join(old, 'home.db'))
  try {
    db.exec(`
      CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB);
      CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER);
      CREATE TABLE tx(tx_id TEXT PRIMARY KEY, "class" TEXT, kind TEXT, actor_type TEXT, actor_id TEXT, at INTEGER, base_rev INTEGER, rev INTEGER, result_json TEXT);
      CREATE TABLE tx_op(tx_id TEXT, seq INTEGER, op TEXT, path TEXT, before_hash TEXT, after_hash TEXT);
      PRAGMA application_id = 0x45564f4c;
      PRAGMA user_version = 1;
    `)
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(valid), valid)
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(backup), backup)
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('memory/MEMORY.md', 'memory', null, sha(valid))
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      'tx1', 'A', 'memory.write', 'user', 'u1', 100, 0, 1, JSON.stringify({ summary: 'write with backups' }),
    )
    const op = db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash) VALUES(?, ?, ?, ?, ?, ?)')
    op.run('tx1', 1, 'write', 'memory/MEMORY.md', null, sha(valid))
    op.run('tx1', 2, 'write', 'memory/MEMORY.md.qa-bak', null, sha(backup))
    op.run('tx1', 3, 'write', 'skills/_bad.qa-bak/SKILL.md', null, sha(backup))
  } finally {
    db.close()
  }
  const { vault } = await freshVault()
  try {
    const result = await importV1Home(vault, old)
    assert.deepEqual(result.report.history, { imported: true, commits: 2 })
    assert.deepEqual(vault.snapshot().manifest.entries.map((entry) => entry.path), ['memory/MEMORY.md'])
    assert.equal(vault.headSeq(), 2)
    assert.equal(vault.snapshot(1).manifest.entries[0]?.blob, sha(valid))
  } finally {
    vault.close()
  }
})
