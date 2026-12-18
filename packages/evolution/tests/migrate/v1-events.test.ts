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

test('V1 migration converts old event log to canonical kinds while old projections keep feedback/history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-events-'))
  const old = join(dir, 'old-evolution')
  await mkdir(old, { recursive: true })
  const db = new DatabaseSync(join(old, 'home.db'))
  try {
    db.exec(`
      CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB);
      CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER);
      CREATE TABLE event(seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, actor_type TEXT, actor_id TEXT, at INTEGER, payload_json TEXT);
      PRAGMA application_id = 0x45564f4c;
      PRAGMA user_version = 1;
    `)
    const mem = 'memory\n'
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(mem), mem)
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('memory/MEMORY.md', 'memory', null, sha(mem))
    const insert = db.prepare('INSERT INTO event(type, actor_type, actor_id, at, payload_json) VALUES(?, ?, ?, ?, ?)')
    insert.run('feedback.recorded', 'user', 'u1', 111, JSON.stringify({ skillId: 'alpha', problem: 'wrong', at: 111, feedbackId: 'f1', note: 'bad' }))
    insert.run('skill.changed', 'session', 's1', 222, JSON.stringify({ skillId: 'alpha', path: 'skills/alpha/SKILL.md', hash: 'a'.repeat(64) }))
    insert.run('review.completed', 'system', null, 333, JSON.stringify({ reportId: 'r1', kind: 'skill' }))
    insert.run('legacy.record', 'system', null, 444, JSON.stringify({ legacyType: 'hard-cap', kind: 'skill', target: 'alpha', count: 2, at: 444 }))
    insert.run('legacy.record', 'system', null, 555, JSON.stringify({ legacyType: 'feedback', kind: 'skill', target: 'alpha', rating: 'positive', note: 'good', at: 555 }))
  } finally {
    db.close()
  }
  const { vault } = await freshVault()
  try {
    const result = await importV1Home(vault, old)
    assert.deepEqual(result.report.events, { events: 5, skipped: 0 })
    assert.equal(vault.listEvents({ kinds: ['feedback'] }).length, 2)
    assert.deepEqual(vault.listEvents({ kinds: ['feedback'] }).map((event) => event.at), [111, 555])
    assert.equal(vault.listEvents({ kinds: ['skill.write'] }).length, 1)
    assert.equal(vault.listEvents({ kinds: ['run.completed'] }).length, 1)
    assert.equal(vault.listEvents({ kinds: ['migration.record'] }).length, 1)
    const home = new VaultMemoryHome(vault)
    const projected = home.read((reader: any) => reader.listEvents())
    assert.deepEqual(projected.map((event: { type: string }) => event.type), ['legacy.record', 'skill.changed', 'review.completed', 'legacy.record', 'legacy.record'])
    assert.equal(projected[3].payload.legacyType, 'hard-cap')
    assert.equal(projected[3].payload.count, 2)
    const feedback = new FeedbackService(home as any)
    const aggregate = feedback.aggregate('alpha')[0]
    assert.equal(aggregate?.positive, 1)
    assert.equal(aggregate?.negative, 1)
    assert.deepEqual(aggregate?.notes.map((note) => note.note), ['bad', 'good'])
    assert.equal(feedback.quality('alpha').score, 0)
  } finally {
    vault.close()
  }
})
