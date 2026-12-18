import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runE2Migrate } from '../../src/migrate/e2-cli.ts'

const hash = (text: string): string => createHash('sha256').update(text).digest('hex')

async function oldHome(): Promise<string> {
  const base = await mkdtemp(join(tmpdir(), 'evo-cli-mig-'))
  const sourceHome = join(base, 'evolution')
  await mkdir(sourceHome, { recursive: true })
  const db = new DatabaseSync(join(sourceHome, 'home.db'))
  db.exec('CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB); CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, deleted INTEGER); PRAGMA application_id = 0x45564f4c; PRAGMA user_version = 1;')
  const skill = '---\nname: cli\ndescription: CLI migrated skill\n---\n\n# cli\n\nbody\n'
  db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(hash(skill), skill)
  db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, deleted) VALUES(?, ?, ?, ?, 0)').run('skills/cli/SKILL.md', 'skill', 'cli', hash(skill))
  db.close()
  return base
}

function io(): { stdout: string[]; stderr: string[]; target: { stdout: (text: string) => void; stderr: (text: string) => void } } {
  const stdout: string[] = []
  const stderr: string[] = []
  return { stdout, stderr, target: { stdout: (text) => stdout.push(text), stderr: (text) => stderr.push(text) } }
}

test('E2 migration CLI runs plan -> stage -> verify -> switch -> rollback on an isolated home', async () => {
  const base = await oldHome()
  const source = join(base, 'evolution')
  const staging = join(base, 'evolution-migration', '1')
  const backup = join(base, 'evolution-backups', '1')
  const legacy = join(base, 'evolution-v1-legacy')
  const receipt = join(base, 'receipt.json')
  const out = io()
  const planned = await runE2Migrate(['plan', '--source', source], out.target)
  assert.equal(planned.code, 0)
  assert.equal((planned.value as { itemCount: number }).itemCount, 1)
  const staged = await runE2Migrate(['stage', '--source', source, '--staging-root', staging, '--backup-root', backup], out.target)
  assert.equal(staged.code, 0)
  assert.equal((staged.value as { headSeq: number }).headSeq, 1)
  const verified = await runE2Migrate(['verify', '--root', staging], out.target)
  assert.equal(verified.code, 0)
  assert.equal((verified.value as { entries: number }).entries, 1)
  const switched = await runE2Migrate(['switch', '--source', source, '--staging-root', staging, '--backup-root', backup, '--legacy-root', legacy, '--receipt', receipt], out.target)
  assert.equal(switched.code, 0)
  assert.equal(await stat(join(source, 'state.db')).then(() => true, () => false), true)
  assert.equal(JSON.parse(await readFile(receipt, 'utf8')).headSeq, 1)
  const rolled = await runE2Migrate(['rollback', '--receipt', receipt], out.target)
  assert.equal(rolled.code, 0)
  assert.equal(await stat(join(source, 'home.db')).then(() => true, () => false), true)
  assert.equal(out.stderr.length, 0)
})

test('E2 migration CLI reports typed errors as JSON on stderr with exit code 1', async () => {
  const out = io()
  const result = await runE2Migrate(['unknown'], out.target)
  assert.equal(result.code, 1)
  assert.equal(result.error?.code, 'INVALID_INPUT')
  assert.equal(JSON.parse(out.stderr[0]!).ok, false)
  const missing = await runE2Migrate(['plan', '--source', join(tmpdir(), 'definitely-missing-evo-home')], out.target)
  assert.equal(missing.code, 1)
  assert.equal(missing.error?.code, 'MIGRATION_SOURCE_INVALID')
})

test('migrate entry executes when invoked through an installed-bin symlink', async () => {
  const base = await mkdtemp(join(tmpdir(), 'evo-cli-bin-'))
  const link = join(base, 'evolve-migrate')
  const entry = fileURLToPath(new URL('../../src/migrate.ts', import.meta.url))
  await symlink(entry, link, 'file')
  const result = spawnSync(process.execPath, [link, 'plan', '--source', join(base, 'missing')], { encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.equal(result.stdout.trim(), '')
  assert.equal(JSON.parse(result.stderr.trim()).ok, false)
})
