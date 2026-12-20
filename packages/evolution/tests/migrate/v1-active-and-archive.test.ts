import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { importV1Home } from '../../src/migrate/v1-source.ts'
import { freshVault } from '../vault/helpers.ts'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

test('WP4 migration keeps archive directory as archiveId when an active skill with the same name exists', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-active-archive-'))
  const old = join(dir, 'old-evolution')
  await mkdir(old, { recursive: true })
  const db = new DatabaseSync(join(old, 'home.db'))
  try {
    db.exec('CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB); CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER); PRAGMA application_id = 0x45564f4c; PRAGMA user_version = 1;')
    const active = '---\nname: demo\ndescription: Active skill\n---\n\n# Active\n'
    const archived = '---\nname: demo\ndescription: Archived skill\n---\n\n# Archived\n'
    const insertContent = db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)')
    const insertPath = db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)')
    const put = (path: string, kind: string, skillId: string | null, text: string): void => { insertContent.run(sha(text), text); insertPath.run(path, kind, skillId, sha(text)) }
    put('skills/demo/SKILL.md', 'skill', 'demo', active)
    put('archive/demo-20250101/SKILL.md', 'archive', 'demo', archived)
    put('archive/demo-20250101/.archive-name', 'archive', 'demo', 'demo\n')
    put('archive/demo-20250101/.archive-reason', 'archive', 'demo', '2025-01-01T00:00:00.000Z: same-name archive\n')
  } finally { db.close() }
  const { vault } = await freshVault()
  try {
    const result = await importV1Home(vault, old)
    assert.equal(result.committed, true)
    const entries = vault.headCommit()!.manifest.entries
    const activeEntry = entries.find((entry) => entry.path === 'skills/demo/SKILL.md')
    const archiveEntry = entries.find((entry) => entry.path === 'archive/demo-20250101/SKILL.md')
    assert.ok(activeEntry, 'active skill remains')
    assert.ok(archiveEntry, 'archive keeps its original directory as archiveId')
    assert.equal(archiveEntry.attrs?.archiveName, 'demo')
    assert.equal(archiveEntry.attrs?.archivedAt, Date.parse('2025-01-01T00:00:00.000Z'))
    assert.equal(entries.some((entry) => entry.path === 'archive/demo/SKILL.md'), false)
    assert.match(Buffer.from(vault.readBlob(archiveEntry.blob)!).toString('utf8'), /Archived skill/)
    assert.match(Buffer.from(vault.readBlob(activeEntry.blob)!).toString('utf8'), /Active skill/)
  } finally {
    vault.close()
    await rm(dir, { recursive: true, force: true })
  }
})
