import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { importV1Home } from '../../src/migrate/v1-source.ts'
import { freshVault } from '../vault/helpers.ts'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

test('V1 migration imports runs and artifacts into E2 runs/objects with artifact reader projection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-runtime-'))
  const old = join(dir, 'old-evolution')
  await mkdir(old, { recursive: true })
  const mem = 'memory\n'
  const report = '{"verdict":"ok"}\n'
  const db = new DatabaseSync(join(old, 'home.db'))
  try {
    db.exec(`
      CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB);
      CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER);
      CREATE TABLE run(run_id TEXT PRIMARY KEY, kind TEXT, key TEXT, owner_instance TEXT, owner_pid INTEGER, status TEXT, lease_expires_at INTEGER, stage_dir TEXT, result_json TEXT, created_at INTEGER, updated_at INTEGER);
      CREATE TABLE artifact(id TEXT PRIMARY KEY, kind TEXT, content_hash TEXT, created_at INTEGER, meta_json TEXT);
      PRAGMA application_id = 0x45564f4c;
      PRAGMA user_version = 1;
    `)
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(mem), mem)
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(report), report)
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('memory/MEMORY.md', 'memory', null, sha(mem))
    const insertRun = db.prepare('INSERT INTO run(run_id, kind, key, owner_instance, owner_pid, status, lease_expires_at, stage_dir, result_json, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    insertRun.run('run_success', 'review', 's1:skill', 'inst', 123, 'succeeded', 5000, null, JSON.stringify({ reportId: 'art1' }), 100, 200)
    insertRun.run('run_running', 'maintain', 'maintain', 'inst', 123, 'running', 9999, null, null, 150, 160)
    db.prepare('INSERT INTO artifact(id, kind, content_hash, created_at, meta_json) VALUES(?, ?, ?, ?, ?)').run('art1', 'review.report', sha(report), 200, JSON.stringify({ x: 1 }))
  } finally {
    db.close()
  }
  const { vault } = await freshVault()
  try {
    const result = await importV1Home(vault, old)
    assert.deepEqual(result.report.runtime, { runs: 2, interrupted: 1, artifacts: 1, skipped: 0 })
    const success = vault.db.getRun('run_success')
    assert.equal(success?.status, 'succeeded')
    assert.deepEqual(success?.result, { reportId: 'art1' })
    assert.deepEqual(success?.input, { runKey: 's1:skill' })
    assert.equal(success?.finishedAt, 200)
    const running = vault.db.getRun('run_running')
    assert.equal(running?.status, 'interrupted')
    assert.deepEqual(running?.error, { reason: 'legacy-running' })
    const interrupted = vault.listEvents({ kinds: ['run.finished'] })
    assert.equal(interrupted.length, 1)
    assert.equal(interrupted[0]?.at, 160)
    assert.equal(interrupted[0]?.payload.reason, 'legacy-running')
    const artifactEvent = vault.listEvents({ kinds: ['artifact.recorded'] })
    assert.equal(artifactEvent.length, 1)
    assert.equal(artifactEvent[0]?.at, 200)
    assert.equal(artifactEvent[0]?.payload.contentHash, sha(report))
    const home = new VaultMemoryHome(vault)
    const read = home.read((reader: any) => ({
      artifact: reader.getArtifact('art1'),
      listed: reader.listArtifacts({ kind: 'review.report' }),
      content: reader.getContent(sha(report)),
    }))
    assert.equal(read.artifact?.kind, 'review.report')
    assert.equal(read.artifact?.contentHash, sha(report))
    assert.deepEqual(read.artifact?.meta, { x: 1 })
    assert.equal(read.listed.length, 1)
    assert.equal(read.listed[0]?.id, 'art1')
    assert.equal(read.content?.text, report)
  } finally {
    vault.close()
  }
})
