import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { MigrationCrashError, migrateHome, resolveMigrateRoots, rollbackFromBackup, rollbackPreActive, verifyBackup, verifyMigratedHome, type MigrateCrashPoint } from '../../src/migrate.ts'
import { HomeKernel } from '../../src/kernel/home.ts'
import { createInMemoryLockPort } from '../../src/kernel/lock.ts'
import { resolveHomePaths } from '../../src/shared/paths.ts'
import { OLD_ALPHA, OLD_MEMORY, makeOldHome, type Fixture } from './fixture.ts'

async function openState(f: Fixture): Promise<{ ok: boolean; code?: string; warnings?: unknown[] }> {
  const paths = resolveHomePaths({ dshHome: f.dshHome })
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort() })
  try {
    await home.open()
    const warnings = home.warnings
    await home.close()
    return { ok: true, warnings }
  } catch (e) {
    return { ok: false, code: (e as { code?: string }).code }
  }
}

async function crashAt(f: Fixture, point: MigrateCrashPoint): Promise<void> {
  let caught: unknown = null
  try {
    await migrateHome({ dshHome: f.dshHome, mode: 'commit', crashAt: point })
  } catch (e) {
    caught = e
  }
  assert.ok(caught instanceof MigrationCrashError, `expected crash at ${point}, got ${String(caught)}`)
  assert.equal((caught as MigrationCrashError).point, point)
}

test('ACTIVATE crash matrix: open() rejects every half-done state, resume finishes idempotently', async () => {
  const expectations: Array<{ point: MigrateCrashPoint; open: string; backupOnly?: boolean }> = [
    { point: 'after-backup', open: 'HOME_NOT_MIGRATED' },
    { point: 'before-activate', open: 'MIGRATION_STAGING_INVALID' },
    { point: 'after-activate', open: 'MIGRATION_REQUIRED' },
    { point: 'mid-legacy-move', open: 'MIGRATION_REQUIRED' },
    { point: 'after-legacy-move', open: 'MIGRATION_REQUIRED' },
    { point: 'after-rename', open: 'MIGRATION_REQUIRED' },
    { point: 'mid-rebuild', open: 'MIGRATION_REQUIRED' },
    { point: 'before-active', open: 'MIGRATION_REQUIRED' },
    { point: 'after-active', open: 'ok' },
  ]
  for (const exp of expectations) {
    const f = makeOldHome()
    try {
      await crashAt(f, exp.point)
      // old home stays recoverable until active; backup + staging carry the work
      assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69')), exp.point === 'after-backup' || exp.point === 'before-activate' || exp.point === 'after-activate' ? false : true, `${exp.point}: legacy presence`)
      if (exp.point === 'after-backup') assert.equal(existsSync(join(f.evolutionHome, 'migration')), false)
      if (['before-activate', 'after-activate', 'mid-legacy-move', 'after-legacy-move', 'after-rename', 'mid-rebuild', 'before-active'].includes(exp.point)) assert.equal(existsSync(join(f.dshHome, 'evolution-migration-backup')), true)
      const st = await openState(f)
      assert.equal(st.ok, exp.open === 'ok', `${exp.point}: open=${JSON.stringify(st)}`)
      if (exp.open !== 'ok') assert.equal(st.code, exp.open, `${exp.point}: open code`)
      if (exp.point === 'after-active') assert.ok((st.warnings as Array<{ code: string }>).some((w) => w.code === 'MIGRATION_RESIDUE'), 'after-active residue warning')
      const res = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
      const wantStatus = exp.point === 'after-active' ? 'already-migrated' : 'success'
      assert.equal(res.report.status, wantStatus, `${exp.point}: resume status ${JSON.stringify(res.report.error ?? res.report.warnings)}`)
      assert.equal(res.exitCode, 0)
      assert.equal(res.report.verification.ok, true, `${exp.point}: verification`)
      const after = await openState(f)
      assert.equal(after.ok, true)
      assert.deepEqual(after.warnings, [], `${exp.point}: residue must be cleaned`)
      assert.equal(existsSync(join(f.evolutionHome, 'migration')), false)
      assert.equal(existsSync(join(f.evolutionHome, 'migration-report.json')), true)
      assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA)
      assert.equal(readFileSync(join(f.memoryRoot, 'MEMORY.md'), 'utf8'), '# Memory\n\nfact one\n§\nfact two\n')
      assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69', 'evolution', 'events.json')), true)
      // second resume is already-active and makes no changes
      const again = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
      assert.equal(again.report.status, 'already-migrated')
    } finally {
      f.cleanup()
    }
  }
})

test('resume can crash again mid-way and still finish; resume without staging runs a full migration', async () => {
  const f = makeOldHome()
  try {
    await crashAt(f, 'after-activate')
    let caught: unknown = null
    try { await migrateHome({ dshHome: f.dshHome, mode: 'resume', crashAt: 'mid-rebuild' }) } catch (e) { caught = e }
    assert.ok(caught instanceof MigrationCrashError)
    assert.equal((await openState(f)).code, 'MIGRATION_REQUIRED')
    const final = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(final.report.status, 'success')
    assert.equal(verifyMigratedHome(resolveMigrateRoots({ dshHome: f.dshHome }).paths).ok, true)
    assert.equal((await openState(f)).ok, true)
    assert.equal((await migrateHome({ dshHome: f.dshHome, mode: 'resume' })).report.status, 'already-migrated')
  } finally {
    f.cleanup()
  }
  const g = makeOldHome()
  try {
    const res = await migrateHome({ dshHome: g.dshHome, mode: 'resume' })
    assert.equal(res.report.status, 'success')
    assert.equal(res.report.resume, true)
    assert.equal(existsSync(join(g.evolutionHome, 'home.db')), true)
  } finally {
    g.cleanup()
  }
})

test('--commit refuses staging residue; old home untouched; --resume then completes', async () => {
  const f = makeOldHome()
  try {
    await crashAt(f, 'before-activate')
    const before = readFileSync(join(f.evolutionHome, 'events.json'), 'utf8')
    const refused = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(refused.exitCode, 1)
    assert.equal(refused.report.status, 'failed')
    assert.equal(refused.report.error.code, 'MIGRATION_STAGING_INVALID')
    assert.equal(readFileSync(join(f.evolutionHome, 'events.json'), 'utf8'), before)
    assert.equal(existsSync(join(f.evolutionHome, 'home.db')), false)
    const ok = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(ok.report.status, 'success')
    assert.equal(ok.report.resume, true)
  } finally {
    f.cleanup()
  }
})

test('backup-only crash: resume reuses the complete backup instead of creating another', async () => {
  const f = makeOldHome()
  try {
    await crashAt(f, 'after-backup')
    const backupRoot = join(f.dshHome, 'evolution-migration-backup')
    assert.equal(readdirSync(backupRoot).length, 1)
    const first = readFileSync(join(backupRoot, readdirSync(backupRoot)[0]!, 'BACKUP_COMPLETE'), 'utf8')
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(res.report.status, 'success')
    assert.equal(readdirSync(backupRoot).length, 1)
    assert.equal(readFileSync(join(backupRoot, readdirSync(backupRoot)[0]!, 'BACKUP_COMPLETE'), 'utf8'), first)
    assert.equal(verifyBackup(join(backupRoot, readdirSync(backupRoot)[0]!), resolveMigrateRoots({ dshHome: f.dshHome })).ok, true)
  } finally {
    f.cleanup()
  }
})

test('pre-active rollback restores the old trees from legacy and keeps staging for a later resume', async () => {
  for (const point of ['after-legacy-move', 'mid-rebuild'] as const) {
    const f = makeOldHome()
    try {
      await crashAt(f, point)
      const roots = resolveMigrateRoots({ dshHome: f.dshHome })
      const rb = rollbackPreActive(roots.paths)
      assert.equal(rb.ok, true, JSON.stringify(rb))
      assert.ok(rb.actions.includes('delete-ACTIVATE'))
      assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69')), false, `${point}: legacy emptied after restore`)
      assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA, `${point}: old alpha restored`)
      assert.equal(readFileSync(join(f.memoryRoot, 'MEMORY.md'), 'utf8'), OLD_MEMORY, `${point}: old memory restored`)
      assert.equal(existsSync(join(f.dshHome, 'skills', 'pre067-skill', 'SKILL.md')), true, `${point}: old root restored`)
      assert.equal(existsSync(join(f.evolutionHome, 'state', 'store.json')), true, `${point}: old state restored`)
      assert.equal(existsSync(join(f.evolutionHome, 'home.db')), false, `${point}: no active home.db after rollback`)
      assert.equal((await openState(f)).code, 'MIGRATION_STAGING_INVALID', `${point}: open refuses staging without ACTIVATE`)
      const res = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
      assert.equal(res.report.status, 'success', `${point}: resume after rollback ${JSON.stringify(res.report.error ?? res.report.warnings)}`)
      assert.equal(verifyMigratedHome(roots.paths).ok, true)
    } finally {
      f.cleanup()
    }
  }
  // after active, pre-active rollback refuses (use backup + old profile instead)
  const g = makeOldHome()
  try {
    await migrateHome({ dshHome: g.dshHome, mode: 'commit' })
    const rb = rollbackPreActive(resolveMigrateRoots({ dshHome: g.dshHome }).paths)
    assert.equal(rb.ok, false)
    assert.equal(rb.reason, 'already-active')
  } finally {
    g.cleanup()
  }
})

test('rollback from backup restores the old home; tampered backup is refused', async () => {
  const f = makeOldHome()
  try {
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(res.report.status, 'success')
    const backupDir = String(res.report.backup.dir)
    const roots = resolveMigrateRoots({ dshHome: f.dshHome })
    assert.equal(verifyBackup(backupDir, roots).ok, true)
    const rb = rollbackFromBackup(roots, backupDir, Date.now())
    assert.equal(rb.ok, true, rb.error)
    assert.ok(rb.reportPath !== null && existsSync(rb.reportPath))
    assert.equal(existsSync(join(f.evolutionHome, 'home.db')), false)
    assert.equal(existsSync(join(f.evolutionHome, 'migration')), false)
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69')), false)
    assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA)
    assert.equal(readFileSync(join(f.memoryRoot, 'MEMORY.md'), 'utf8'), OLD_MEMORY)
    assert.equal(readFileSync(join(f.evolutionHome, 'events.json'), 'utf8'), readFileSync(join(backupDir, 'evolution', 'events.json'), 'utf8'))
    assert.equal(existsSync(join(f.evolutionHome, 'state', 'store.json')), true)
    assert.equal(existsSync(join(f.dshHome, 'skills', 'pre067-skill', 'SKILL.md')), true)
    assert.equal(existsSync(join(f.memoryRoot, 'MEMORY.md.bak')), true)
    const st = await openState(f)
    assert.equal(st.ok, false)
    assert.equal(st.code, 'HOME_NOT_MIGRATED')
    // tamper a backup file → verification refuses and rollback leaves the home alone
    writeFileSync(join(backupDir, 'evolution', 'events.json'), '{"tampered":true}')
    assert.equal(verifyBackup(backupDir, roots).ok, false)
    const refused = rollbackFromBackup(roots, backupDir, Date.now())
    assert.equal(refused.ok, false)
    assert.ok((refused.error ?? '').includes('backup verification failed'))
  } finally {
    f.cleanup()
  }
})

test('verify detects a tampered materialized file; corrupt staging on resume falls back to a fresh build', async () => {
  const f = makeOldHome()
  try {
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(res.report.status, 'success')
    writeFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'tampered\n')
    const v = verifyMigratedHome(resolveMigrateRoots({ dshHome: f.dshHome }).paths)
    assert.equal(v.ok, false)
    const checks = new Map(v.checks.map((c) => [c.name, c.ok]))
    assert.equal(checks.get('materialized.hashes'), false)
    assert.equal(checks.get('materialized.files'), true)
  } finally {
    f.cleanup()
  }
  const g = makeOldHome()
  try {
    await crashAt(g, 'before-activate')
    writeFileSync(join(g.evolutionHome, 'migration', 'home.db'), 'not a sqlite database')
    const res = await migrateHome({ dshHome: g.dshHome, mode: 'resume' })
    assert.equal(res.report.status, 'success', JSON.stringify(res.report.error ?? res.report.warnings))
    assert.equal(verifyMigratedHome(resolveMigrateRoots({ dshHome: g.dshHome }).paths).ok, true)
    assert.equal(readFileSync(join(g.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA)
    // old home backup still intact (one backup exists; second may be created only if fingerprint changed)
    assert.ok(readdirSync(join(g.dshHome, 'evolution-migration-backup')).length >= 1)
  } finally {
    g.cleanup()
  }
})

void rmSync
