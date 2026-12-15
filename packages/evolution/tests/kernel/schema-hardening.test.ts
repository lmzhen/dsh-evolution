/**
 * R26 P2 schema hardening (34 §D): SQLite rowid tables accept NULL in a TEXT PRIMARY KEY unless
 * NOT NULL is declared. The v1 schema now pins every TEXT PK/key column NOT NULL, keeps hash
 * columns to lowercase 64-hex sha256 (NULL only on nullable FK links), and checks rev/count/size/
 * pid ranges. `kind` columns stay open sets (forward-compatible; only `path.kind` is fixed), and
 * SCHEMA_VERSION/APPLICATION_ID are unchanged. Raw node:sqlite runs on the closed home.db; OS temp
 * only; no real home; no network.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { foreignKeyCheck, openHomeDb, quickCheck } from '../../src/kernel/db.ts'
import { HomeKernel } from '../../src/kernel/home.ts'
import { createInMemoryLockPort } from '../../src/kernel/lock.ts'
import { validatePlanShape, type ContentOp, type TxPlan } from '../../src/kernel/plan.ts'
import { APPLICATION_ID, SCHEMA_SQL, SCHEMA_VERSION, TABLE_NAMES } from '../../src/kernel/schema.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { resolveHomePaths, type HomePaths } from '../../src/shared/paths.ts'

const ROOT = join(tmpdir(), 'evolution-schema-hardening')
const T0 = 1_700_000_000_000
const actor = { type: 'user', id: 'u1' } as const
const SKILL_PATH = 'skills/demo/SKILL.md'

interface Fixture { dir: string; paths: HomePaths; home: HomeKernel; txId: string; hash: string }

function cleanup(dir: string): void {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 }) } catch { /* best effort on Windows handles */ }
}

function writeOp(path: string, pathKind: 'skill' | 'support', text: string, before: string | null): ContentOp {
  return { op: 'write', path, pathKind, content: { hash: sha256Hex(text), kind: pathKind, text }, expectedBefore: before }
}

function plan(ops: ContentOp[], extra: Partial<TxPlan> = {}): TxPlan {
  return validatePlanShape({ kind: 'test', actor, title: 'schema', rationale: 'schema hardening', baseRevision: 0, inputs: [], ops, events: [], preview: { files: [] }, policy: { requiresApproval: false }, ...extra })
}

/** Fresh temp home; closed after seeding so raw SQLite can inspect the file (no lab path, no real home). */
async function makeHome(): Promise<Fixture> {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'home-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => T0 })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  await home.open()
  return { dir, paths, home, txId: '', hash: '' }
}

/** Seed one valid row-set through public paths: apply (content/path/tx/tx_op/event), state, run, proposal. */
async function seed(f: Fixture): Promise<void> {
  const applied = await f.home.apply(plan([writeOp(SKILL_PATH, 'skill', 'v1', null)], { events: [{ type: 'skill.changed', payload: { action: 'created', skillId: 'demo' } }] }))
  f.txId = applied.txId
  f.hash = sha256Hex('v1')
  await f.home.state({ kind: 'artifact.put', actor, artifacts: [{ id: 'art_1', kind: 'report', content: { text: 'report' } }], usage: [{ key: 'skill:demo', count: 1 }], meta: [{ key: 'probe.meta', value: '1' }] })
  const owner = { instanceId: f.home.instanceId, pid: process.pid }
  const claim = await f.home.run.claim({ kind: 'maintain', key: 'k-seed', owner, ttlMs: 60_000 })
  await f.home.run.finish(claim.runId!, owner, 'succeeded')
  const proposal = await f.home.propose(plan([writeOp('skills/proposed/SKILL.md', 'skill', 'p1', null)], { baseRevision: f.home.revision() }))
  assert.ok(proposal.proposalId.length > 0)
  await f.home.close()
}

function rejects(raw: DatabaseSync, label: string, sql: string, params: Array<string | number | null>, pattern: RegExp): void {
  assert.throws(() => raw.prepare(sql).run(...params), pattern, label)
}

const NN = /NOT NULL constraint failed/
const CHECK = /CHECK constraint failed/

test('R26-P2a: every TEXT primary key / key column rejects NULL on all 11 tables; event.seq stays the INTEGER rowid PK', async () => {
  const f = await makeHome()
  try {
    await seed(f)
    const raw = new DatabaseSync(f.paths.dbFile)
    try {
      raw.exec('PRAGMA foreign_keys = ON')
      assert.equal(Number((raw.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys), 1)
      const h = f.hash, t = f.txId
      // meta.key: previously multiple NULL keys were accepted.
      rejects(raw, 'meta.key NULL', 'INSERT INTO meta(key,value) VALUES(?,?)', [null, 'v'], NN)
      // content.hash: NULL passed `CHECK (length(hash)=64)` before; empty hash fails the length part.
      rejects(raw, 'content.hash NULL', 'INSERT INTO content(hash,kind,text,size,created_at) VALUES(?,?,?,?,?)', [null, 'skill', 't', 1, 1], NN)
      rejects(raw, 'content.hash empty', 'INSERT INTO content(hash,kind,text,size,created_at) VALUES(?,?,?,?,?)', ['', 'skill', 't', 1, 1], CHECK)
      // run.run_id
      rejects(raw, 'run.run_id NULL', 'INSERT INTO run(run_id,kind,key,owner_instance,owner_pid,status,lease_expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', [null, 'maintain', 'k-null', 'i', 1, 'succeeded', 1, 1, 1], NN)
      // artifact.id
      rejects(raw, 'artifact.id NULL', 'INSERT INTO artifact(id,kind,content_hash,created_at) VALUES(?,?,?,?)', [null, 'report', h, 1], NN)
      // tx.tx_id
      rejects(raw, 'tx.tx_id NULL', 'INSERT INTO tx(tx_id,"class",kind,actor_type,at,base_rev,rev) VALUES(?,?,?,?,?,?,?)', [null, 'B', 'probe', 'user', 1, 0, 9001], NN)
      // path.path
      rejects(raw, 'path.path NULL', 'INSERT INTO path(path,kind,skill_id,content_hash,materialized_hash,disk_size,disk_mtime_ms,mode,deleted,updated_tx,updated_rev) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [null, 'skill', 'demo', h, null, null, null, 420, 0, t, 1], NN)
      // tx_op (tx_id, seq) composite PK: both halves NOT NULL.
      const opSql = 'INSERT INTO tx_op(tx_id,seq,op,path,before_hash,after_hash,before_mode,after_mode) VALUES(?,?,?,?,?,?,?,?)'
      rejects(raw, 'tx_op.tx_id NULL', opSql, [null, 9001, 'write', SKILL_PATH, null, h, null, null], NN)
      rejects(raw, 'tx_op.seq NULL', opSql, [t, null, 'write', SKILL_PATH, null, h, null, null], NN)
      // event: parent tx is NOT NULL; seq is INTEGER PRIMARY KEY (rowid alias) so NULL is auto-assigned, never stored.
      rejects(raw, 'event.tx_id NULL', 'INSERT INTO event(tx_id,type,actor_type,at,payload_json) VALUES(?,?,?,?,?)', [null, 'skill.changed', 'user', 1, '{}'], NN)
      const auto = raw.prepare('INSERT INTO event(tx_id,type,actor_type,at,payload_json) VALUES(?,?,?,?,?)').run(t, 'skill.changed', 'user', 2, '{}')
      const seq = Number(auto.lastInsertRowid)
      assert.ok(seq > 0, 'event.seq NULL auto-assigns a rowid')
      assert.equal((raw.prepare('SELECT seq FROM event WHERE seq=?').get(seq) as { seq?: number } | undefined)?.seq, seq)
      raw.prepare('DELETE FROM event WHERE seq=?').run(seq)
      // proposal.proposal_id
      rejects(raw, 'proposal.proposal_id NULL', 'INSERT INTO proposal(proposal_id,kind,plan_json,base_rev,applicable,status,created_by_type,created_at) VALUES(?,?,?,?,?,?,?,?)', [null, 'test', '{}', 0, 1, 'pending', 'user', 1], NN)
      // usage (key, window) composite PK: both halves NOT NULL.
      const usageSql = 'INSERT INTO usage(key,window,count,meta_json,updated_tx,updated_rev) VALUES(?,?,?,?,?,?)'
      rejects(raw, 'usage.key NULL', usageSql, [null, 'all', 1, null, null, null], NN)
      rejects(raw, 'usage.window NULL', usageSql, ['u:window-null', null, 1, null, null, null], NN)
      // dirty.path
      rejects(raw, 'dirty.path NULL', 'INSERT INTO dirty(path,before_hash,after_hash,op,mode,tx_id,created_at) VALUES(?,?,?,?,?,?,?)', [null, null, h, 'write', null, t, 1], NN)
      assert.deepEqual(foreignKeyCheck(raw), [])
    } finally {
      raw.close()
    }
  } finally {
    cleanup(f.dir)
  }
})

test('R26-P2b: all 8 hash columns accept only lowercase 64-hex sha256 (NULL only on nullable FK links)', async () => {
  const f = await makeHome()
  try {
    await seed(f)
    const raw = new DatabaseSync(f.paths.dbFile)
    try {
      // FK is OFF here: on a child FK column SQLite reports the missing parent (FOREIGN KEY) before the column
      // CHECK, which would mask the hash format rule; the parent content CHECK is proved directly below.
      raw.exec('PRAGMA foreign_keys = OFF')
      const h = f.hash, t = f.txId
      const bad = ['z'.repeat(64), 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]
      for (const value of bad) {
        rejects(raw, `content.hash ${value.length}/${value[0]}`, 'INSERT INTO content(hash,kind,text,size,created_at) VALUES(?,?,?,?,?)', [value, 'skill', 't', 1, 1], CHECK)
        rejects(raw, `artifact.content_hash ${value.length}/${value[0]}`, 'INSERT INTO artifact(id,kind,content_hash,created_at) VALUES(?,?,?,?)', ['art_bad', 'report', value, 1], CHECK)
        rejects(raw, `tx_op.before_hash ${value.length}/${value[0]}`, 'INSERT INTO tx_op(tx_id,seq,op,path,before_hash,after_hash,before_mode,after_mode) VALUES(?,?,?,?,?,?,?,?)', [t, 9001, 'write', SKILL_PATH, value, h, null, null], CHECK)
        rejects(raw, `tx_op.after_hash ${value.length}/${value[0]}`, 'INSERT INTO tx_op(tx_id,seq,op,path,before_hash,after_hash,before_mode,after_mode) VALUES(?,?,?,?,?,?,?,?)', [t, 9002, 'write', SKILL_PATH, null, value, null, null], CHECK)
        rejects(raw, `dirty.before_hash ${value.length}/${value[0]}`, 'INSERT INTO dirty(path,before_hash,after_hash,op,mode,tx_id,created_at) VALUES(?,?,?,?,?,?,?)', ['skills/bad/SKILL.md', value, h, 'write', null, t, 1], CHECK)
        rejects(raw, `dirty.after_hash ${value.length}/${value[0]}`, 'INSERT INTO dirty(path,before_hash,after_hash,op,mode,tx_id,created_at) VALUES(?,?,?,?,?,?,?)', ['skills/bad/SKILL.md', null, value, 'write', null, t, 1], CHECK)
      }
      // path: content_hash (nullable FK) and materialized_hash (plain nullable column) both enforce the format.
      const pathSql = 'INSERT INTO path(path,kind,skill_id,content_hash,materialized_hash,disk_size,disk_mtime_ms,mode,deleted,updated_tx,updated_rev) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
      for (const value of bad) {
        rejects(raw, `path.content_hash ${value.length}/${value[0]}`, pathSql, ['skills/bad/SKILL.md', 'skill', 'bad', value, null, null, null, 420, 0, t, 1], CHECK)
        rejects(raw, `path.materialized_hash ${value.length}/${value[0]}`, pathSql, ['skills/bad/SKILL.md', 'skill', 'bad', h, value, null, null, 420, 0, t, 1], CHECK)
      }
      // Valid lowercase hex passes on every hash column (all-zero and a real sha256); rows are then removed.
      raw.prepare('INSERT INTO content(hash,kind,text,size,created_at) VALUES(?,?,?,?,?)').run('0'.repeat(64), 'skill', 'zero-hash', 9, 1)
      raw.prepare(pathSql).run('skills/valid/SKILL.md', 'skill', 'valid', '0'.repeat(64), '0'.repeat(64), 9, 1, 420, 0, t, 1)
      raw.prepare('DELETE FROM path WHERE path=?').run('skills/valid/SKILL.md')
      raw.prepare('DELETE FROM content WHERE hash=?').run('0'.repeat(64))
      // NULL is still valid on the nullable links (write create / delete quadrants rely on it).
      raw.prepare(pathSql).run('skills/null-link/SKILL.md', 'skill', 'nulllink', h, null, null, null, 420, 0, t, 1)
      raw.prepare('DELETE FROM path WHERE path=?').run('skills/null-link/SKILL.md')
      raw.exec('PRAGMA foreign_keys = ON')
      assert.deepEqual(foreignKeyCheck(raw), [])
      assert.deepEqual(quickCheck(raw), { ok: true, rows: ['ok'] })
    } finally {
      raw.close()
    }
    const opened = openHomeDb(f.paths.dbFile)
    try {
      assert.equal(opened.header.applicationId, APPLICATION_ID)
      assert.equal(opened.header.userVersion, SCHEMA_VERSION)
      assert.deepEqual(foreignKeyCheck(opened.db), [])
    } finally {
      opened.close()
    }
  } finally {
    cleanup(f.dir)
  }
})

test('R26-P2c: rev/count/size/pid range CHECKs reject negatives and running runs with pid 0; terminal legacy pid 0 stays valid', async () => {
  const f = await makeHome()
  try {
    await seed(f)
    const raw = new DatabaseSync(f.paths.dbFile)
    try {
      raw.exec('PRAGMA foreign_keys = ON')
      const h = f.hash, t = f.txId
      const txSql = 'INSERT INTO tx(tx_id,"class",kind,actor_type,at,base_rev,rev) VALUES(?,?,?,?,?,?,?)'
      rejects(raw, 'tx.rev -1', txSql, ['tx_neg_rev', 'B', 'probe', 'user', 1, 0, -1], CHECK)
      rejects(raw, 'tx.base_rev -1', txSql, ['tx_neg_base', 'B', 'probe', 'user', 1, -1, 9001], CHECK)
      rejects(raw, 'content.size -1', 'INSERT INTO content(hash,kind,text,size,created_at) VALUES(?,?,?,?,?)', ['c'.repeat(64), 'skill', 't', -1, 1], CHECK)
      const usageSql = 'INSERT INTO usage(key,window,count,meta_json,updated_tx,updated_rev) VALUES(?,?,?,?,?,?)'
      rejects(raw, 'usage.count -1', usageSql, ['u:neg-count', 'all', -1, null, null, null], CHECK)
      rejects(raw, 'usage.updated_rev -1', usageSql, ['u:neg-rev', 'all', 0, null, null, -1], CHECK)
      rejects(raw, 'path.updated_rev -1', 'INSERT INTO path(path,kind,skill_id,content_hash,materialized_hash,disk_size,disk_mtime_ms,mode,deleted,updated_tx,updated_rev) VALUES(?,?,?,?,?,?,?,?,?,?,?)', ['skills/neg/SKILL.md', 'skill', 'neg', h, null, null, null, 420, 0, t, -1], CHECK)
      rejects(raw, 'proposal.base_rev -1', 'INSERT INTO proposal(proposal_id,kind,plan_json,base_rev,applicable,status,created_by_type,created_at) VALUES(?,?,?,?,?,?,?,?)', ['prop_neg', 'test', '{}', -1, 1, 'pending', 'user', 1], CHECK)
      // run.owner_pid: negative/NULL rejected; a running row needs a real pid (>0); a terminal migrated legacy row
      // may carry 0 because old runs.json pid/owner are optional and import-state writes 0 in that case.
      const runSql = 'INSERT INTO run(run_id,kind,key,owner_instance,owner_pid,status,lease_expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)'
      rejects(raw, 'run.owner_pid -1', runSql, ['run_neg', 'maintain', 'k-neg', 'i', -1, 'succeeded', 1, 1, 1], CHECK)
      rejects(raw, 'run.owner_pid NULL', runSql, ['run_null', 'maintain', 'k-null', 'i', null, 'succeeded', 1, 1, 1], NN)
      rejects(raw, 'run running pid 0', runSql, ['run_run0', 'maintain', 'k-run0', 'i', 0, 'running', 1, 1, 1], CHECK)
      raw.prepare(runSql).run('run_legacy0', 'maintain', 'k-legacy0', 'legacy', 0, 'succeeded', 1, 1, 1)
      raw.prepare('DELETE FROM run WHERE run_id=?').run('run_legacy0')
      assert.deepEqual(foreignKeyCheck(raw), [])
    } finally {
      raw.close()
    }
  } finally {
    cleanup(f.dir)
  }
})

test('R26-P2d: normal public write paths pass the hardened schema; zero boundaries and foreign_key_check stay clean; open() still works', async () => {
  const f = await makeHome()
  try {
    // First tx: base_rev 0; empty artifact text: content.size 0; usage.count 0 is a valid boundary.
    const first = await f.home.apply(plan([writeOp(SKILL_PATH, 'skill', 'v1', null)]))
    const second = await f.home.apply(plan([writeOp('skills/demo/references/r.md', 'support', 'ref', null)]))
    assert.ok(first.rev >= 1 && second.rev > first.rev)
    await f.home.state({ kind: 'artifact.put', actor, artifacts: [{ id: 'art_zero', kind: 'report', content: { text: '' } }], usage: [{ key: 'skill:demo', count: 0 }], meta: [{ key: 'probe.meta', value: '1' }] })
    const owner = { instanceId: f.home.instanceId, pid: process.pid }
    const claim = await f.home.run.claim({ kind: 'maintain', key: 'k-valid', owner, ttlMs: 60_000 })
    assert.equal(claim.claimed, true)
    await f.home.run.finish(claim.runId!, owner, 'succeeded')
    const baseRev = f.home.revision()
    const proposal = await f.home.propose(plan([writeOp('skills/proposed/SKILL.md', 'skill', 'p1', null)], { baseRevision: baseRev }))
    await f.home.close()

    const raw = new DatabaseSync(f.paths.dbFile)
    try {
      raw.exec('PRAGMA foreign_keys = ON')
      const get = <T>(sql: string, ...params: Array<string | number>): T => raw.prepare(sql).get(...params) as T
      // The first apply A tx has base_rev 0 (its finalize B tx follows at rev 2 with base_rev 1).
      const firstTx = get<{ base_rev: number; rev: number }>('SELECT base_rev, rev FROM tx WHERE tx_id=?', first.txId)
      assert.equal(firstTx.base_rev, 0)
      assert.ok(firstTx.rev >= 1)
      assert.equal(get<{ size: number }>('SELECT size FROM content WHERE hash=?', sha256Hex('')).size, 0)
      assert.equal(get<{ count: number }>('SELECT count FROM usage WHERE key=? AND window=?', 'skill:demo', 'all').count, 0)
      assert.equal(get<{ materialized_hash: string | null }>('SELECT materialized_hash FROM path WHERE path=?', SKILL_PATH).materialized_hash, sha256Hex('v1'))
      assert.equal(get<{ owner_pid: number; status: string }>('SELECT owner_pid, status FROM run WHERE run_id=?', claim.runId!).owner_pid, process.pid)
      assert.equal(get<{ status: string }>('SELECT status FROM run WHERE run_id=?', claim.runId!).status, 'succeeded')
      const prop = get<{ status: string; base_rev: number }>('SELECT status, base_rev FROM proposal WHERE proposal_id=?', proposal.proposalId)
      assert.equal(prop.status, 'pending')
      assert.equal(prop.base_rev, baseRev)
      assert.deepEqual(foreignKeyCheck(raw), [])
      assert.deepEqual(quickCheck(raw), { ok: true, rows: ['ok'] })
      assert.equal(Number((raw.prepare('PRAGMA application_id').get() as { application_id: number }).application_id) >>> 0, APPLICATION_ID)
      assert.equal(Number((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), SCHEMA_VERSION)
    } finally {
      raw.close()
    }
    // The same file still classifies as ours and serves reads through a fresh kernel (open() unchanged).
    const reopened = new HomeKernel({ paths: f.paths, lock: createInMemoryLockPort(), now: () => T0 })
    reopened.registerPlanHandler({ kind: 'test', validate() {} })
    await reopened.open()
    try {
      assert.equal(reopened.read((r) => r.getPath(SKILL_PATH))?.contentHash, sha256Hex('v1'))
      assert.equal(reopened.read((r) => r.getContent(sha256Hex('')))?.size, 0)
      assert.equal(reopened.read((r) => r.getRun(claim.runId!))?.status, 'succeeded')
      assert.equal(reopened.read((r) => r.getProposal(proposal.proposalId))?.status, 'pending')
    } finally {
      await reopened.close()
    }
  } finally {
    cleanup(f.dir)
  }
})

test('R26-P2e: declaration audit — every TEXT PK is NOT NULL, 8 hash columns carry the lowercase-hex CHECK, open kind sets stay open', () => {
  // Version identity is pinned by 1.0 (unreleased): hardening must not silently bump it.
  assert.equal(SCHEMA_VERSION, 1)
  assert.equal(APPLICATION_ID, 0x45564f4c)
  assert.equal((SCHEMA_SQL.match(/CREATE TABLE /g) ?? []).length, TABLE_NAMES.length)
  // 8 TEXT PKs: meta.key content.hash run.run_id artifact.id tx.tx_id path.path proposal.proposal_id dirty.path.
  assert.equal((SCHEMA_SQL.match(/TEXT PRIMARY KEY NOT NULL/g) ?? []).length, 8)
  assert.deepEqual([...SCHEMA_SQL.matchAll(/TEXT PRIMARY KEY(?!\s+NOT NULL)/g)].map((m) => m[0]), [])
  // 8 hash columns: content.hash, artifact.content_hash, path.content_hash/materialized_hash,
  // tx_op.before_hash/after_hash, dirty.before_hash/after_hash. No non-hash column carries the hex CHECK.
  assert.equal((SCHEMA_SQL.match(/NOT GLOB '\*\[\^0-9a-f\]\*'/g) ?? []).length, 8)
  // Open kind sets (content/run/artifact/tx/proposal) stay unconstrained; only path.kind keeps its fixed enum.
  assert.equal((SCHEMA_SQL.match(/kind TEXT NOT NULL,/g) ?? []).length, 5)
  assert.equal((SCHEMA_SQL.match(/kind TEXT NOT NULL CHECK/g) ?? []).length, 1)
})
