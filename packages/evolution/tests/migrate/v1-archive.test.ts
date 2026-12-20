import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { ArchiveService } from '../../src/domain/skills/archive-service.ts'
import { importV1Home } from '../../src/migrate/v1-source.ts'
import { freshVault } from '../vault/helpers.ts'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

test('V1 migration picks the newest archive group and converts legacy .archive-* files to attrs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-archive-meta-'))
  const old = join(dir, 'old-evolution')
  await mkdir(old, { recursive: true })
  const db = new DatabaseSync(join(old, 'home.db'))
  try {
    db.exec('CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB); CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER); PRAGMA application_id = 0x45564f4c; PRAGMA user_version = 1;')
    const olderDoc = '---\nname: demo\ndescription: Old archive\n---\n\n# demo\n\nold\n'
    const newerDoc = '---\nname: demo\ndescription: New archive\n---\n\n# demo\n\nnew\n'
    const insertContent = db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)')
    const insertPath = db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)')
    const put = (path: string, kind: string, skillId: string | null, text: string): void => { insertContent.run(sha(text), text); insertPath.run(path, kind, skillId, sha(text)) }
    put('archive/demo-20250101/SKILL.md', 'archive', 'demo', olderDoc)
    put('archive/demo-20250101/.archive-reason', 'archive', 'demo', '2025-01-01T00:00:00.000Z: older reason\n')
    put('archive/demo-20260101/SKILL.md', 'archive', 'demo', newerDoc)
    put('archive/demo-20260101/.archive-name', 'archive', 'demo', 'demo\n')
    put('archive/demo-20260101/.archive-reason', 'archive', 'demo', '2026-01-01T00:00:00.000Z: newer reason\n')
    put('archive/demo-20260101/.archive-markers', 'archive', 'demo', '.pinned\n.bundled\n')
  } finally {
    db.close()
  }
  const { vault } = await freshVault()
  try {
    const result = await importV1Home(vault, old)
    assert.equal(result.report.counts.archive, 1)
    const entries = vault.headCommit()!.manifest.entries
    assert.equal(entries.some((entry) => entry.path.includes('.archive-')), false)
    const doc = entries.find((entry) => entry.path === 'archive/demo-20260101/SKILL.md')
    assert.ok(doc)
    assert.equal(doc.attrs?.archiveName, 'demo')
    assert.equal(doc.attrs?.archivedAt, Date.parse('2026-01-01T00:00:00.000Z'))
    assert.equal(doc.attrs?.archiveReason, 'newer reason')
    assert.equal(doc.attrs?.pinned, true)
    assert.equal(doc.attrs?.bundled, true)
    assert.match(vault.readBlob(doc.blob) ? Buffer.from(vault.readBlob(doc.blob)!).toString('utf8') : '', /New archive/)
    const home = new VaultMemoryHome(vault)
    const service = new ArchiveService({ home: { read: (fn: (reader: unknown) => unknown) => home.read(fn) } } as never)
    const archived = service.listArchived()
    assert.equal(archived.length, 1)
    assert.equal(archived[0]?.archivedAt, Date.parse('2026-01-01T00:00:00.000Z'))
    assert.equal(archived[0]?.reason, '2026-01-01T00:00:00.000Z: newer reason')
    assert.deepEqual(archived[0]?.markers, ['.bundled', '.pinned'])
  } finally {
    vault.close()
  }
})
