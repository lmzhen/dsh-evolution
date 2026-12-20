import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, stat, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { openVault } from '../../src/vault/vault.ts'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { probeV1Migration, rollbackV1Switch, stageV1Migration, switchV1Migration, verifyV1Vault } from '../../src/migrate/v1-migration.ts'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'

const hash = (text: string): string => createHash('sha256').update(text).digest('hex')

async function oldHome(): Promise<string> {
  const base = await mkdtemp(join(tmpdir(), 'evo-v1-mig-'))
  const sourceHome = join(base, 'evolution')
  await mkdir(sourceHome, { recursive: true })
  const db = new DatabaseSync(join(sourceHome, 'home.db'))
  db.exec(`
    CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB);
    CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER);
    PRAGMA application_id = 0x45564f4c;
    PRAGMA user_version = 1;
  `)
  const skill = '---\nname: migrated\ndescription: Migrated skill\n---\n\n# migrated\n\nold body\n'
  const memory = '## 2026-01-01\ndurable fact\n'
  db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(hash(skill), skill)
  db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(hash(memory), memory)
  db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(hash(''), '')
  db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('skills/migrated/SKILL.md', 'skill', 'migrated', hash(skill))
  db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('memory/MEMORY.md', 'memory', null, hash(memory))
  db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('markers/migrated/.pinned', 'marker', 'migrated', hash(''))
  db.close()
  return base
}

test('probeV1Migration is read-only and stageV1Migration backs up, imports and verifies a staging vault', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const before = await readFile(join(sourceHome, 'home.db'))
  const probe = await probeV1Migration(sourceHome)
  assert.equal(probe.itemCount, 2)
  assert.equal(probe.attributes.migrated?.pinned, true)
  assert.equal(await stat(join(base, 'evolution-migration')).then(() => true, () => false), false)
  const stagingRoot = join(base, 'evolution-migration', '1')
  const backupRoot = join(base, 'evolution-backups', '1')
  const result = await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  assert.equal(result.headSeq, 1)
  assert.equal(result.imported, 2)
  assert.equal(result.importResult.committed, true)
  const copied = await readFile(join(backupRoot, 'evolution', 'home.db'))
  assert.deepEqual(new Uint8Array(copied), new Uint8Array(before))
  assert.equal((await readFile(join(stagingRoot, 'skills/migrated/SKILL.md'), 'utf8')).includes('old body'), true)
  assert.equal((await readFile(join(stagingRoot, 'memory/MEMORY.md'), 'utf8')).includes('durable fact'), true)
  const vault = await openVault({ root: stagingRoot, heldRoot: `${stagingRoot}-held`, io: createNodeVaultIo() })
  assert.equal(vault.headSeq(), 1)
  const entry = vault.headCommit()!.manifest.entries.find((item) => item.path === 'skills/migrated/SKILL.md')
  assert.equal(entry?.attrs?.pinned, true)
  vault.close()
  // A second stage cannot overwrite the existing staging/backup paths.
  await assert.rejects(() => stageV1Migration({ sourceHome, stagingRoot, backupRoot }), (error: { code?: string }) => error.code === 'INVALID_INPUT')
  // Source home was not modified by probe or stage.
  assert.deepEqual(new Uint8Array(await readFile(join(sourceHome, 'home.db'))), new Uint8Array(before))
})

test('invalid/empty migration sources fail before creating staging or backup directories', async () => {
  const base = await mkdtemp(join(tmpdir(), 'evo-v1-bad-'))
  const empty = join(base, 'evolution')
  await mkdir(empty, { recursive: true })
  await writeFile(join(empty, 'home.db'), '')
  await assert.rejects(() => probeV1Migration(empty), (error: { code?: string }) => error.code === 'MIGRATION_SOURCE_INVALID')
  await assert.rejects(
    () => stageV1Migration({ sourceHome: empty, stagingRoot: join(base, 'stage'), backupRoot: join(base, 'backup') }),
    (error: { code?: string }) => error.code === 'MIGRATION_SOURCE_INVALID',
  )
  assert.equal(await stat(join(base, 'stage')).then(() => true, () => false), false)
  assert.equal(await stat(join(base, 'backup')).then(() => true, () => false), false)
  await rm(base, { recursive: true, force: true })
})

test('switchV1Migration swaps in the staged vault with backup/legacy retention and rollback restores the old home', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const stagingRoot = join(base, 'evolution-migration', '1')
  const backupRoot = join(base, 'evolution-backups', '1')
  const legacyRoot = join(base, 'evolution-v1-legacy')
  const memoryRoot = join(base, 'memories')
  await mkdir(memoryRoot, { recursive: true })
  await writeFile(join(memoryRoot, 'MEMORY.md'), '## 2026-01-01\ndurable fact\n')
  await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  const receipt = await switchV1Migration({ sourceHome, stagingRoot, backupRoot, legacyRoot, memoryRoot })
  assert.equal(receipt.headSeq, 1)
  assert.equal(receipt.imported, 2)
  assert.equal(await stat(join(sourceHome, 'state.db')).then(() => true, () => false), true)
  assert.equal(await stat(join(sourceHome, 'home.db')).then(() => true, () => false), false)
  assert.equal(await stat(join(legacyRoot, 'home.db')).then(() => true, () => false), true)
  assert.equal((await readFile(join(memoryRoot, 'MEMORY.md'), 'utf8')).includes('durable fact'), true)
  assert.equal(await stat(join(backupRoot, 'memories', 'MEMORY.md')).then(() => true, () => false), true)
  const switched = await openVault({ root: sourceHome, heldRoot: join(base, 'evolution-held'), io: createNodeVaultIo(), memoryRoot })
  assert.equal(switched.headSeq(), 1)
  switched.close()
  await writeFile(join(memoryRoot, 'MEMORY.md'), 'changed after switch\n')
  await rollbackV1Switch({ receipt })
  assert.equal(await stat(join(sourceHome, 'home.db')).then(() => true, () => false), true)
  assert.equal(await stat(join(stagingRoot, 'state.db')).then(() => true, () => false), true)
  assert.equal(await stat(legacyRoot).then(() => true, () => false), false)
  assert.equal((await readFile(join(memoryRoot, 'MEMORY.md'), 'utf8')).includes('durable fact'), true)
})

test('a switch verification failure restores the old live root and legacy backups stay intact', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const stagingRoot = join(base, 'empty-staging')
  const backupRoot = join(base, 'evolution-backups', '2')
  const legacyRoot = join(base, 'evolution-v1-legacy')
  await stageV1Migration({ sourceHome, stagingRoot: join(base, 'valid-staging'), backupRoot })
  const empty = await openVault({ root: stagingRoot, heldRoot: join(base, 'empty-held'), io: createNodeVaultIo() })
  empty.close()
  const before = await readFile(join(sourceHome, 'home.db'))
  await assert.rejects(
    () => switchV1Migration({ sourceHome, stagingRoot, backupRoot, legacyRoot }),
    (error: { code?: string }) => error.code === 'VAULT_CORRUPT',
  )
  assert.deepEqual(new Uint8Array(await readFile(join(sourceHome, 'home.db'))), new Uint8Array(before))
  assert.equal(await stat(legacyRoot).then(() => true, () => false), false)
  assert.equal(await stat(stagingRoot).then(() => true, () => false), true)
})

test('live old runtime blocks stage; tampered backup and receipt fail without moving roots', async () => {
  const liveBase = await oldHome()
  const liveSource = join(liveBase, 'evolution')
  await mkdir(join(liveSource, 'merge', 'run-owners'), { recursive: true })
  await writeFile(join(liveSource, 'merge', 'run-owners', 'inst-live.json'), JSON.stringify({ heartbeatAt: Date.now() }))
  await assert.rejects(
    () => stageV1Migration({ sourceHome: liveSource, stagingRoot: join(liveBase, 'stage'), backupRoot: join(liveBase, 'backup') }),
    (error: { code?: string }) => error.code === 'HOME_BUSY',
  )
  assert.equal(await stat(join(liveBase, 'stage')).then(() => true, () => false), false)
  const lockBase = await oldHome()
  const lockSource = join(lockBase, 'evolution')
  await writeFile(join(lockSource, 'home.lock'), `${process.ppid}\n`)
  await assert.rejects(
    () => stageV1Migration({ sourceHome: lockSource, stagingRoot: join(lockBase, 'stage'), backupRoot: join(lockBase, 'backup') }),
    (error: { code?: string }) => error.code === 'HOME_BUSY',
  )

  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const stagingRoot = join(base, 'stage')
  const backupRoot = join(base, 'backup')
  const legacyRoot = join(base, 'legacy')
  await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  await writeFile(join(backupRoot, 'evolution', 'home.db'), 'tampered')
  await assert.rejects(
    () => switchV1Migration({ sourceHome, stagingRoot, backupRoot, legacyRoot }),
    (error: { code?: string }) => error.code === 'INVALID_INPUT',
  )
  assert.equal(await stat(join(sourceHome, 'home.db')).then(() => true, () => false), true)
  assert.equal(await stat(stagingRoot).then(() => true, () => false), true)

  const cleanBase = await oldHome()
  const cleanSource = join(cleanBase, 'evolution')
  const cleanStaging = join(cleanBase, 'stage')
  const cleanBackup = join(cleanBase, 'backup')
  const cleanLegacy = join(cleanBase, 'legacy')
  await stageV1Migration({ sourceHome: cleanSource, stagingRoot: cleanStaging, backupRoot: cleanBackup })
  const receipt = await switchV1Migration({ sourceHome: cleanSource, stagingRoot: cleanStaging, backupRoot: cleanBackup, legacyRoot: cleanLegacy })
  const victim = join(cleanBase, 'victim')
  await mkdir(victim)
  await assert.rejects(
    () => rollbackV1Switch({ receipt: { ...receipt, legacyRoot: victim } }),
    (error: { code?: string }) => error.code === 'INVALID_INPUT',
  )
  assert.equal(await stat(victim).then(() => true, () => false), true)
  assert.equal(await stat(join(cleanSource, 'state.db')).then(() => true, () => false), true)
})

test('verifyV1Vault is strictly read-only and rejects a missing database without creating files', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const stagingRoot = join(base, 'stage')
  const backupRoot = join(base, 'backup')
  await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  const db = join(stagingRoot, 'state.db')
  const before = await readFile(db)
  await verifyV1Vault(stagingRoot)
  assert.deepEqual(new Uint8Array(await readFile(db)), new Uint8Array(before))
  const emptyRoot = join(base, 'empty-verify')
  await mkdir(emptyRoot)
  await assert.rejects(() => verifyV1Vault(emptyRoot), (error: { code?: string }) => error.code === 'VAULT_CORRUPT')
  assert.equal(await stat(join(emptyRoot, 'state.db')).then(() => true, () => false), false)
})

test('rollback fails closed when memory backup is tampered or missing', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const stagingRoot = join(base, 'stage')
  const backupRoot = join(base, 'backup')
  const legacyRoot = join(base, 'legacy')
  const memoryRoot = join(base, 'memories')
  await mkdir(memoryRoot, { recursive: true })
  await writeFile(join(memoryRoot, 'MEMORY.md'), 'original memory\n')
  await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  const receipt = await switchV1Migration({ sourceHome, stagingRoot, backupRoot, legacyRoot, memoryRoot })
  await writeFile(join(memoryRoot, 'MEMORY.md'), 'current memory\n')
  await writeFile(join(backupRoot, 'memories', 'MEMORY.md'), 'tampered memory\n')
  await assert.rejects(() => rollbackV1Switch({ receipt }), (error: { code?: string }) => error.code === 'INVALID_INPUT')
  assert.equal((await readFile(join(memoryRoot, 'MEMORY.md'), 'utf8')), 'current memory\n')
  assert.equal(await stat(join(sourceHome, 'state.db')).then(() => true, () => false), true)
  await rm(join(backupRoot, 'memories'), { recursive: true, force: true })
  await assert.rejects(() => rollbackV1Switch({ receipt }), (error: { code?: string }) => error.code === 'NOT_FOUND')
  assert.equal((await readFile(join(memoryRoot, 'MEMORY.md'), 'utf8')), 'current memory\n')
  assert.equal(await stat(join(sourceHome, 'state.db')).then(() => true, () => false), true)
})

test('pending memory proposal survives stage and applies after operator approval', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const db = new DatabaseSync(join(sourceHome, 'home.db'))
  db.exec('CREATE TABLE proposal(proposal_id TEXT PRIMARY KEY, kind TEXT, plan_json TEXT, status TEXT, created_by_type TEXT, created_by_id TEXT, created_at INTEGER)')
  const oldMemory = '## 2026-01-01\ndurable fact\n'
  const nextMemory = `${oldMemory}§\n## 2026-01-02\npending fact\n`
  const plan = {
    kind: 'memory.write', actor: { type: 'session', id: 's1' }, baseRevision: 0, title: 'pending', rationale: 'pending fact', summary: 'pending fact',
    ops: [{ op: 'write', path: 'memory/MEMORY.md', pathKind: 'memory', content: { hash: hash(nextMemory), kind: 'memory', text: nextMemory }, expectedBefore: hash(oldMemory) }],
    events: [], preview: { files: [] }, policy: { requiresApproval: true, pendingOnly: false, reasons: [] },
    meta: { origin: 'foreground', target: 'memory', operations: [{ action: 'add', facts: 'pending fact' }] },
  }
  db.prepare('INSERT INTO proposal(proposal_id, kind, plan_json, status, created_by_type, created_by_id, created_at) VALUES(?,?,?,?,?,?,?)')
    .run('prop_pending', 'memory.write', JSON.stringify(plan), 'pending', 'session', 's1', Date.now())
  db.close()
  const stagingRoot = join(base, 'stage')
  const backupRoot = join(base, 'backup')
  await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  const vault = await openVault({ root: stagingRoot, heldRoot: `${stagingRoot}-held`, io: createNodeVaultIo() })
  const home = new VaultMemoryHome(vault)
  try {
    const pending = home.read((r) => r.listProposals({ status: 'pending' }))
    assert.equal(pending.length, 1)
    const decided = await home.decide(pending[0]!.proposalId, 'approve', { type: 'user', id: 'u1' })
    assert.equal(decided.status, 'applied')
    const text = home.read((r) => {
      const row = r.getPath('memory/MEMORY.md')
      return row === null || row.contentHash === null ? null : r.getContent(row.contentHash)?.text ?? null
    })
    assert.equal(text, nextMemory)
  } finally {
    home.close()
  }
})

test('WP4 switch rejects a source changed after stage and leaves roots untouched', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const stagingRoot = join(base, 'stage')
  const backupRoot = join(base, 'backup')
  const legacyRoot = join(base, 'legacy')
  await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  const db = new DatabaseSync(join(sourceHome, 'home.db'))
  try {
    const skill = '---\nname: two\ndescription: Added after stage\n---\n\n# two\n'
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(hash(skill), skill)
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('skills/two/SKILL.md', 'skill', 'two', hash(skill))
  } finally { db.close() }
  await assert.rejects(
    () => switchV1Migration({ sourceHome, stagingRoot, backupRoot, legacyRoot }),
    (error: { code?: string; params?: { reason?: string } }) => error.code === 'STALE' && error.params?.reason === 'migration-source-changed',
  )
  assert.equal(await stat(join(sourceHome, 'home.db')).then(() => true, () => false), true)
  assert.equal(await stat(join(stagingRoot, 'state.db')).then(() => true, () => false), true)
  assert.equal(await stat(legacyRoot).then(() => true, () => false), false)
})

test('WP4 switch ignores volatile lock files when comparing source to stage backup', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const stagingRoot = join(base, 'stage')
  const backupRoot = join(base, 'backup')
  const legacyRoot = join(base, 'legacy')
  await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  await writeFile(join(sourceHome, 'home.lock'), '')
  const receipt = await switchV1Migration({ sourceHome, stagingRoot, backupRoot, legacyRoot })
  assert.ok(receipt.headSeq >= 1)
  assert.equal(await stat(join(legacyRoot, 'home.db')).then(() => true, () => false), true)
})

test('WP4 switch failure while preparing memory overlay leaves live memory and roots untouched', async () => {
  const base = await oldHome()
  const sourceHome = join(base, 'evolution')
  const stagingRoot = join(base, 'stage')
  const backupRoot = join(base, 'backup')
  const legacyRoot = join(base, 'legacy')
  const memoryRoot = join(base, 'memories')
  await mkdir(memoryRoot, { recursive: true })
  await writeFile(join(memoryRoot, 'MEMORY.md'), 'old user memory\n')
  await stageV1Migration({ sourceHome, stagingRoot, backupRoot })
  // Live has a directory at zzz.txt while staging has a file with that name: overlay into temp must fail before live is touched.
  await mkdir(join(memoryRoot, 'zzz.txt'), { recursive: true })
  await writeFile(join(memoryRoot, 'zzz.txt', 'child'), 'keep\n')
  await writeFile(join(stagingRoot, 'memory', 'zzz.txt'), 'staging file\n')
  await assert.rejects(() => switchV1Migration({ sourceHome, stagingRoot, backupRoot, legacyRoot, memoryRoot }))
  assert.equal(await readFile(join(memoryRoot, 'MEMORY.md'), 'utf8'), 'old user memory\n')
  assert.equal(await readFile(join(memoryRoot, 'zzz.txt', 'child'), 'utf8'), 'keep\n')
  assert.equal(await stat(join(sourceHome, 'home.db')).then(() => true, () => false), true)
  assert.equal(await stat(join(stagingRoot, 'state.db')).then(() => true, () => false), true)
  assert.equal(await stat(legacyRoot).then(() => true, () => false), false)
})
