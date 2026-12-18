import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { FeedbackService } from '../../src/domain/skills/feedback-service.ts'
import { importV1Home } from '../../src/migrate/v1-source.ts'
import { freshVault } from '../vault/helpers.ts'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

test('V1 migration imports business meta and usage as projection events readable by old services', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-state-'))
  const old = join(dir, 'old-evolution')
  await mkdir(old, { recursive: true })
  const db = new DatabaseSync(join(old, 'home.db'))
  try {
    db.exec(`
      CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB);
      CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER);
      CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE usage(key TEXT NOT NULL, window TEXT NOT NULL, count INTEGER NOT NULL, meta_json TEXT, updated_tx TEXT, updated_rev INTEGER);
      PRAGMA application_id = 0x45564f4c;
      PRAGMA user_version = 1;
    `)
    const mem = 'memory\n'
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(mem), mem)
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('memory/MEMORY.md', 'memory', null, sha(mem))
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run('revision', '1')
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run('curator.suppressed', '["alpha"]')
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run('review.state:alpha', '{"round":2}')
    db.prepare('INSERT INTO usage(key, window, count, meta_json, updated_tx, updated_rev) VALUES(?, ?, ?, ?, ?, ?)').run(
      'skill:alpha', 'all', 5, JSON.stringify({ view_count: 5, feedback_warn: true, feedback_score: 0.8, feedback_count: 2, feedback_last_note: 'ok', state: 'active' }), null, 3,
    )
  } finally {
    db.close()
  }
  const { vault } = await freshVault()
  try {
    const result = await importV1Home(vault, old)
    assert.deepEqual(result.report.state, { usage: 1, meta: 2 })
    const home = new VaultMemoryHome(vault)
    const read = home.read((reader: any) => ({
      usage: reader.getUsage({ prefix: 'skill:' }),
      meta: reader.getMeta('curator.suppressed'),
      reserved: reader.getMeta('revision'),
      allMeta: reader.listMeta(),
    }))
    assert.equal(read.usage.length, 1)
    assert.equal(read.usage[0]?.count, 5)
    assert.equal(read.usage[0]?.meta.view_count, 5)
    assert.equal(read.meta, '["alpha"]')
    assert.equal(read.reserved, null)
    assert.deepEqual(Object.keys(read.allMeta), ['curator.suppressed', 'review.state:alpha'])
    assert.equal(vault.listEvents({ kinds: ['usage.recorded'] }).length, 1)
    assert.equal(vault.listEvents({ kinds: ['meta.recorded'] }).length, 2)
    const feedback = new FeedbackService(home as any)
    const quality = feedback.quality('alpha')
    assert.equal(quality.warn, true)
    assert.equal(quality.score, 0.8)
    assert.equal(quality.negative, 2)
    assert.equal(quality.lastNote, 'ok')
  } finally {
    vault.close()
  }
})
