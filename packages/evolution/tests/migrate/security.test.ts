import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { MigrationCrashError, migrateHome, resolveMigrateRoots, rollbackFromBackup, verifyBackup, verifyMigratedHome } from '../../src/migrate.ts'
import { HomeKernel } from '../../src/kernel/home.ts'
import { createInMemoryLockPort } from '../../src/kernel/lock.ts'
import { resolveHomePaths } from '../../src/shared/paths.ts'
import { OLD_ALPHA, makeOldHome, type Fixture } from './fixture.ts'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const reason = (r: { report: { error?: { params?: { reason?: string } } } }): string => String(r.report.error?.params?.reason ?? '')

async function openState(f: Fixture): Promise<{ ok: boolean; warnings?: unknown[] }> {
  const paths = resolveHomePaths({ dshHome: f.dshHome })
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort() })
  try { await home.open(); const w = home.warnings; await home.close(); return { ok: true, warnings: w } } catch { return { ok: false } }
}

test('tampered backup manifest cannot write outside the home: PLAN_INVALID, zero writes, victim untouched', async () => {
  const f = makeOldHome()
  try {
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(res.report.status, 'success')
    const roots = resolveMigrateRoots({ dshHome: f.dshHome }), backupDir = String(res.report.backup.dir)
    const victim = join(f.root, 'victim.txt') // sibling of dshHome: outside every allowed root
    writeFileSync(victim, 'SAFE')
    const manifestPath = join(backupDir, 'manifest.json'), markerPath = join(backupDir, 'BACKUP_COMPLETE')
    const clean = readFileSync(manifestPath, 'utf8')
    const rewrite = (mutate: (m: any) => void): void => {
      const m = JSON.parse(clean) as any
      mutate(m)
      const text = JSON.stringify(m, null, 2)
      writeFileSync(manifestPath, text)
      const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as { manifestSha256: string }
      marker.manifestSha256 = sha(text) // attacker recomputes the manifest hash so only path validation can catch it
      writeFileSync(markerPath, JSON.stringify(marker, null, 2))
    }
    const cases: Array<{ name: string; mutate: (m: any) => void; expect: string }> = [
      { name: 'extra outside-root target', mutate: (m) => { m.targets.push({ key: 'evil', original: victim, backup: 'evil', kind: 'file' }) }, expect: 'target: not allowed' },
      { name: 'existing target original replaced', mutate: (m) => { (m.targets as any[]).find((t) => t.key === 'evolution').original = victim }, expect: 'target: not allowed' },
      { name: 'target backup path escapes', mutate: (m) => { (m.targets as any[])[0].backup = '../../victim.txt' }, expect: 'target: not allowed' },
      { name: 'file path traversal', mutate: (m) => { m.files.push({ path: '../victim.txt', bytes: 4, sha256: sha('SAFE') }) }, expect: 'file: path escapes' },
    ]
    for (const c of cases) {
      rewrite(c.mutate)
      const v = verifyBackup(backupDir, roots)
      assert.equal(v.ok, false, `${c.name}: verify must fail`)
      assert.ok(v.errors.some((e) => e.includes(c.expect)), `${c.name}: ${v.errors.join(' | ')}`)
      assert.equal(v.code, 'PLAN_INVALID', c.name)
      const rb = rollbackFromBackup(roots, backupDir, Date.now())
      assert.equal(rb.ok, false, `${c.name}: rollback must refuse`)
      assert.equal(rb.errorCode, 'PLAN_INVALID', c.name)
      assert.ok((rb.error ?? '').includes('backup verification failed'), c.name)
      assert.equal(readFileSync(victim, 'utf8'), 'SAFE', `${c.name}: victim untouched`)
      assert.equal(existsSync(join(f.evolutionHome, 'home.db')), true, `${c.name}: zero writes (home.db intact)`)
      assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69')), true, `${c.name}: rollback did not start`)
      assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA, `${c.name}: materialized tree intact`)
      assert.equal(existsSync(join(f.evolutionHome, 'migration-report.json')), true, `${c.name}: home report intact`)
    }
    // clean manifest (rewritten back) still verifies and restores
    rewrite(() => {})
    assert.equal(verifyBackup(backupDir, roots).ok, true)
    const rb = rollbackFromBackup(roots, backupDir, Date.now())
    assert.equal(rb.ok, true, rb.error)
    assert.equal(readFileSync(victim, 'utf8'), 'SAFE')
    assert.equal(existsSync(join(f.evolutionHome, 'home.db')), false)
    assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA)
  } finally {
    f.cleanup()
  }
})

test('platform-native session-query.db stays in place: not in legacy, not in backup, kept through crash/resume/rollback', async () => {
  const f = makeOldHome()
  try {
    const dbPath = join(f.evolutionHome, 'session-query.db')
    const dry = await migrateHome({ dshHome: f.dshHome, mode: 'dry-run' })
    assert.equal(dry.report.counts.platformForeignKept, 1)
    const kept = (dry.report.mappings.data as Array<{ legacyPath: string; target: string; action: string }>).filter((d) => d.legacyPath.endsWith('session-query.db'))
    assert.equal(kept.length, 1)
    assert.equal(kept[0]?.target, 'kept(platform-native)')
    assert.equal(kept[0]?.action, 'kept')
    assert.equal((dry.report.mappings.data as Array<{ legacyPath: string; target: string }>).some((d) => d.legacyPath.includes('session-query.db') && d.target.includes('legacy')), false)
    assert.ok((dry.report.migrationNotes as Array<{ code: string }>).some((n) => n.code === 'platform-foreign-skipped'))
    assert.equal((dry.report.legacy.plan as Array<{ from: string; to: string }>).some((m) => m.from.includes('session-query.db') || m.to.includes('session-query.db')), false)
    // crash after legacy move: file never moved; resume validates the manifest against the current plan and finishes
    let crashed: unknown = null
    try { await migrateHome({ dshHome: f.dshHome, mode: 'commit', crashAt: 'after-legacy-move' }) } catch (e) { crashed = e }
    assert.ok(crashed instanceof MigrationCrashError)
    assert.equal(readFileSync(dbPath, 'utf8'), 'not-evolution')
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69', 'evolution', 'session-query.db')), false)
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(res.report.status, 'success', JSON.stringify(res.report.error ?? res.report.warnings))
    assert.equal(readFileSync(dbPath, 'utf8'), 'not-evolution')
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69', 'evolution', 'session-query.db')), false)
    const backupDir = String(res.report.backup.dir)
    assert.equal(existsSync(join(backupDir, 'evolution', 'session-query.db')), false)
    assert.equal((await openState(f)).ok, true)
    const roots = resolveMigrateRoots({ dshHome: f.dshHome })
    const rb = rollbackFromBackup(roots, backupDir, Date.now())
    assert.equal(rb.ok, true, rb.error)
    assert.equal(readFileSync(dbPath, 'utf8'), 'not-evolution')
    assert.equal(verifyMigratedHome(roots.paths).ok, false) // no home.db after rollback
  } finally {
    f.cleanup()
  }
})

test('tampered ACTIVATE manifest is rejected fail-closed: no outside move, no legacy/home.db; restored marker resumes', async () => {
  const f = makeOldHome()
  try {
    let crashed: unknown = null
    try { await migrateHome({ dshHome: f.dshHome, mode: 'commit', crashAt: 'after-activate' }) } catch (e) { crashed = e }
    assert.ok(crashed instanceof MigrationCrashError)
    const roots = resolveMigrateRoots({ dshHome: f.dshHome })
    const activatePath = join(f.evolutionHome, 'migration', 'ACTIVATE'), clean = readFileSync(activatePath, 'utf8')
    const marker = JSON.parse(clean) as { manifest: Array<{ kind: string; from: string; to: string; mode: string; reason: string }> }
    assert.ok(marker.manifest.length >= 3)
    const victim = join(f.root, 'outside-victim.txt')
    writeFileSync(victim, 'OUTSIDE')
    const writeMarker = (manifest: typeof marker.manifest): void => { writeFileSync(activatePath, JSON.stringify({ ...marker, manifest }, null, 2)) }
    // (a) append a root-outside move entry
    writeMarker([...marker.manifest, { kind: 'evil', from: victim, to: join(f.evolutionHome, 'legacy-0.69', 'evil.txt'), mode: 'move', reason: 'x' }])
    const r1 = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(r1.exitCode, 1); assert.equal(r1.report.status, 'failed')
    assert.equal(r1.report.error.code, 'MIGRATION_STAGING_INVALID')
    assert.ok(reason(r1).includes('activate-manifest-illegal'), reason(r1))
    assert.equal(readFileSync(victim, 'utf8'), 'OUTSIDE')
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69')), false)
    assert.equal(existsSync(join(f.evolutionHome, 'home.db')), false)
    // (b) redirect a pending move's target outside the legacy root
    writeMarker(marker.manifest.map((m, i) => (i === 0 ? { ...m, to: join(f.root, 'escaped-target') } : m)))
    const r2 = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(r2.report.status, 'failed'); assert.ok(reason(r2).includes('activate-manifest-illegal'), reason(r2))
    assert.equal(existsSync(join(f.root, 'escaped-target')), false)
    assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA) // nothing moved
    // (c) drop a pending move → missing pending entry rejected
    writeMarker(marker.manifest.slice(1))
    const r3 = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(r3.report.status, 'failed'); assert.ok(reason(r3).includes('activate-manifest-missing'), reason(r3))
    assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA)
    // (d) path traversal in from/to (not normalized) rejected
    writeMarker(marker.manifest.map((m, i) => (i === 0 ? { ...m, from: join(f.evolutionHome, '..', 'outside-victim.txt') } : m)))
    const r4 = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(r4.report.status, 'failed'); assert.ok(reason(r4).includes('activate-manifest-illegal'), reason(r4))
    assert.equal(readFileSync(victim, 'utf8'), 'OUTSIDE')
    // restore the genuine marker → resume succeeds; victim still untouched; open clean
    writeFileSync(activatePath, clean)
    const ok = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(ok.report.status, 'success', JSON.stringify(ok.report.error ?? ok.report.warnings))
    assert.equal(readFileSync(victim, 'utf8'), 'OUTSIDE')
    assert.equal(verifyMigratedHome(roots.paths).ok, true)
    assert.deepEqual((await openState(f)).warnings, [])
  } finally {
    f.cleanup()
  }
})
