/**
 * R26-1 open/ACTIVATE boot-state matrix (32 §⑨ / task-40) through the real platform LockPort.
 * Covers: fresh, staging home.db + ACTIVATE -> MIGRATION_REQUIRED, incomplete staging ->
 * MIGRATION_STAGING_INVALID, meta.migration.state ready/unknown, active residue -> MIGRATION_RESIDUE
 * warning, non-empty legacyRoot -> HOME_NOT_MIGRATED (actual source; see note), legacyRoot + valid DB.
 * Foreign/newer/corrupt DB classification is already covered by kernel.test.ts 'foreign platform-like DB'.
 * Only OS temp dirs; no real home; no network; source is not modified.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { HomeKernel } from '../../src/kernel/home.ts'
import { SCHEMA_VERSION, TABLE_NAMES } from '../../src/kernel/schema.ts'
import { createPlatformLockPort, lockPathFor } from '../../src/platform/lock.ts'
import { resolveHomePaths, type HomePaths } from '../../src/shared/paths.ts'

const T0 = 1_700_000_000_000
const ROOT = join(tmpdir(), 'evolution-r26-open')

function tempDir(prefix: string): string {
  mkdirSync(ROOT, { recursive: true })
  return mkdtempSync(join(ROOT, `${prefix}-`))
}
function cleanup(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  } catch {
    // Windows may briefly hold a directory handle; best effort
  }
}
function freshPaths(prefix: string): { dir: string; paths: HomePaths } {
  const dir = tempDir(prefix)
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  return { dir, paths: resolveHomePaths({ dshHome }) }
}
function newKernel(paths: HomePaths): HomeKernel {
  return new HomeKernel({ paths, lock: createPlatformLockPort(), now: () => T0 })
}
function noLockResidue(paths: HomePaths): void {
  assert.equal(existsSync(lockPathFor(paths.lockAnchor)), false, 'lock file must be released after open/close or failed open')
}
function assertOpenError(e: { code?: string; params?: Record<string, unknown> }, code: string, params: Record<string, unknown>): void {
  assert.equal(e.code, code)
  assert.deepEqual(e.params, params)
}

async function seedDbWithState(prefix: string, state?: string): Promise<{ dir: string; paths: HomePaths }> {
  const { dir, paths } = freshPaths(prefix)
  const home = newKernel(paths)
  await home.open()
  await home.close()
  if (state !== undefined) {
    const raw = new DatabaseSync(paths.dbFile)
    raw.prepare("INSERT INTO meta(key,value) VALUES('migration.state',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(state)
    raw.close()
  }
  return { dir, paths }
}

test('R26-1 open/ACTIVATE matrix: fresh, staging+ACTIVATE, incomplete staging, ready/unknown state, active residue warning, legacyRoot', async () => {
  // fresh: empty home opens, creates home.db, no warnings, lock released on close.
  {
    const { dir, paths } = freshPaths('open-fresh')
    const home = newKernel(paths)
    try {
      await home.open()
      assert.equal(home.isOpen, true)
      assert.deepEqual(home.warnings, [])
      assert.equal(existsSync(paths.dbFile), true)
      assert.equal(home.revision(), 0)
      assert.deepEqual(home.read((r) => r.quickStats()), {
        revision: 0, skills: 0, paths: 0, deletedPaths: 0, pendingProposals: 0, runningRuns: 0, dirty: 0, events: 0,
      })
      await home.close()
      noLockResidue(paths)
    } finally {
      await home.close().catch(() => {})
      cleanup(dir)
    }
  }
  // staging home.db + ACTIVATE, no home.db -> MIGRATION_REQUIRED (never auto-activates, staging untouched).
  {
    const { dir, paths } = freshPaths('open-staging-both')
    mkdirSync(paths.migrationRoot, { recursive: true })
    const stagingDb = join(paths.migrationRoot, 'home.db')
    const activate = join(paths.migrationRoot, 'ACTIVATE')
    writeFileSync(stagingDb, 'staging-db')
    writeFileSync(activate, '{"phase":"ready"}')
    const home = newKernel(paths)
    try {
      await assert.rejects(() => home.open(), (e: { code?: string; params?: Record<string, unknown> }) => {
        assertOpenError(e, 'MIGRATION_REQUIRED', { reason: 'staging-activate-present', staging: stagingDb })
        return true
      })
      assert.equal(home.isOpen, false)
      assert.equal(existsSync(paths.dbFile), false)
      assert.equal(readFileSync(stagingDb, 'utf8'), 'staging-db')
      assert.equal(readFileSync(activate, 'utf8'), '{"phase":"ready"}')
      assert.throws(() => home.read((r) => r.revision()), (e: { code?: string }) => e.code === 'HOME_CLOSED')
      noLockResidue(paths)
    } finally {
      cleanup(dir)
    }
  }
  // only staging home.db or only ACTIVATE -> MIGRATION_STAGING_INVALID (staging-incomplete).
  for (const which of ['staging', 'activate'] as const) {
    const { dir, paths } = freshPaths(`open-incomplete-${which}`)
    mkdirSync(paths.migrationRoot, { recursive: true })
    if (which === 'staging') writeFileSync(join(paths.migrationRoot, 'home.db'), 'staging-db')
    else writeFileSync(join(paths.migrationRoot, 'ACTIVATE'), '{}')
    const home = newKernel(paths)
    try {
      await assert.rejects(() => home.open(), (e: { code?: string; params?: Record<string, unknown> }) => {
        assertOpenError(e, 'MIGRATION_STAGING_INVALID', { reason: 'staging-incomplete' })
        return true
      })
      assert.equal(home.isOpen, false)
      assert.equal(existsSync(paths.dbFile), false)
      noLockResidue(paths)
    } finally {
      cleanup(dir)
    }
  }
  // ready / unknown migration.state -> fail closed; DB is not rewritten.
  {
    const { dir, paths } = await seedDbWithState('open-ready', 'ready')
    const home = newKernel(paths)
    try {
      await assert.rejects(() => home.open(), (e: { code?: string; params?: Record<string, unknown> }) => {
        assertOpenError(e, 'MIGRATION_REQUIRED', { reason: 'migration-ready', hint: 'migrate home --resume' })
        return true
      })
      assert.equal(home.isOpen, false)
      assert.throws(() => home.read((r) => r.revision()), (e: { code?: string }) => e.code === 'HOME_CLOSED')
      const raw = new DatabaseSync(paths.dbFile)
      const row = raw.prepare("SELECT value FROM meta WHERE key='migration.state'").get() as { value?: string } | undefined
      raw.close()
      assert.equal(row?.value, 'ready')
      noLockResidue(paths)
    } finally {
      cleanup(dir)
    }
  }
  {
    const { dir, paths } = await seedDbWithState('open-unknown', 'paused')
    const home = newKernel(paths)
    try {
      await assert.rejects(() => home.open(), (e: { code?: string; params?: Record<string, unknown> }) => {
        assertOpenError(e, 'MIGRATION_STAGING_INVALID', { reason: 'unknown-migration-state', state: 'paused' })
        return true
      })
      assert.equal(home.isOpen, false)
      noLockResidue(paths)
    } finally {
      cleanup(dir)
    }
  }
  // active + staging/ACTIVATE residue -> open succeeds with MIGRATION_RESIDUE; no residue -> no warning.
  // Known P3 (32 §9.3 R31): residue with migration.state absent emits no warning; not asserted as pass.
  for (const residue of ['staging', 'activate', 'both', null] as const) {
    const { dir, paths } = await seedDbWithState(`open-active-${residue ?? 'clean'}`, 'active')
    if (residue !== null) {
      mkdirSync(paths.migrationRoot, { recursive: true })
      if (residue !== 'activate') writeFileSync(join(paths.migrationRoot, 'home.db'), 'staging-db')
      if (residue !== 'staging') writeFileSync(join(paths.migrationRoot, 'ACTIVATE'), '{}')
    }
    const home = newKernel(paths)
    try {
      await home.open()
      assert.equal(home.isOpen, true)
      const residues = home.warnings.filter((w) => w.code === 'MIGRATION_RESIDUE')
      if (residue === null) assert.deepEqual(residues, [])
      else assert.deepEqual(residues, [{ code: 'MIGRATION_RESIDUE', params: { reason: 'active-with-staging-or-activate' } }])
      assert.equal(home.read((r) => r.revision()), 0)
      await home.close()
      noLockResidue(paths)
    } finally {
      await home.close().catch(() => {})
      cleanup(dir)
    }
  }
  // Non-empty legacyRoot with no home.db: task brief said MIGRATION_REQUIRED, but actual source
  // (home.ts #guardHomeBeforeOpen/#hasLegacyData) and design 22 §9 return HOME_NOT_MIGRATED. Asserted actual.
  {
    const { dir, paths } = freshPaths('open-legacy')
    mkdirSync(paths.legacyRoot, { recursive: true })
    writeFileSync(join(paths.legacyRoot, 'old-skill.md'), 'old')
    const home = newKernel(paths)
    try {
      await assert.rejects(() => home.open(), (e: { code?: string; params?: Record<string, unknown> }) => {
        assertOpenError(e, 'HOME_NOT_MIGRATED', { homeDir: paths.homeDir, hint: 'run migrate home' })
        return true
      })
      assert.equal(home.isOpen, false)
      assert.equal(existsSync(paths.dbFile), false)
      noLockResidue(paths)
    } finally {
      cleanup(dir)
    }
  }
  // legacyRoot leftover with a valid home.db: the legacy guard only applies when home.db is missing; opens cleanly.
  {
    const { dir, paths } = await seedDbWithState('open-legacy-with-db')
    mkdirSync(paths.legacyRoot, { recursive: true })
    writeFileSync(join(paths.legacyRoot, 'old-skill.md'), 'old')
    const home = newKernel(paths)
    try {
      await home.open()
      assert.equal(home.isOpen, true)
      assert.deepEqual(home.warnings, [])
      assert.equal(home.revision(), 0)
      await home.close()
      noLockResidue(paths)
    } finally {
      await home.close().catch(() => {})
      cleanup(dir)
    }
  }
  // corrupt (missing table) / newer user_version: classifyDb fail-closed; DB is not rewritten.
  // (foreign platform-like DB is already covered by kernel.test.ts 'foreign platform-like DB...' and R21; not duplicated.)
  {
    const { dir, paths } = await seedDbWithState('open-corrupt')
    const raw = new DatabaseSync(paths.dbFile)
    raw.exec('DROP TABLE usage')
    raw.close()
    const home = newKernel(paths)
    const tables = [...TABLE_NAMES].filter((t) => t !== 'usage').sort()
    try {
      await assert.rejects(() => home.open(), (e: { code?: string; params?: Record<string, unknown> }) => {
        assertOpenError(e, 'HOME_DB_CORRUPT', { file: paths.dbFile, schema: SCHEMA_VERSION, tables })
        return true
      })
      assert.equal(home.isOpen, false)
      noLockResidue(paths)
    } finally {
      cleanup(dir)
    }
  }
  {
    const { dir, paths } = await seedDbWithState('open-newer')
    const raw = new DatabaseSync(paths.dbFile)
    raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`)
    raw.close()
    const home = newKernel(paths)
    try {
      await assert.rejects(() => home.open(), (e: { code?: string; params?: Record<string, unknown> }) => {
        assertOpenError(e, 'HOME_SCHEMA_NEWER', { file: paths.dbFile, schema: SCHEMA_VERSION + 1, supported: SCHEMA_VERSION })
        return true
      })
      assert.equal(home.isOpen, false)
      noLockResidue(paths)
    } finally {
      cleanup(dir)
    }
  }
})
