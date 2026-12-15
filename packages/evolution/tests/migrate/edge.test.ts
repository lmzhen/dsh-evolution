import assert from 'node:assert/strict'
import { existsSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { migrateHome, resolveMigrateRoots, runMigrateCli, verifyMigratedHome } from '../../src/migrate.ts'
import { HomeKernel } from '../../src/kernel/home.ts'
import { createInMemoryLockPort } from '../../src/kernel/lock.ts'
import { resolveHomePaths } from '../../src/shared/paths.ts'
import { makeOldHome, OLD_MEMORY } from './fixture.ts'

test('store-v2 unreadable → falls back to the store-v1 medium and reports the stale generation', async () => {
  const f = makeOldHome()
  try {
    rmSync(join(f.evolutionHome, 'store-v2', 'head.json'))
    const dry = await migrateHome({ dshHome: f.dshHome, mode: 'dry-run' })
    assert.equal(dry.report.source.generation, 'store-v1')
    assert.equal(dry.report.counts.stateSource, 'state/store.json')
    const codes = (dry.report.migrationNotes as Array<{ code: string }>).map((n) => n.code)
    assert.ok(codes.includes('corrupt-legacy-file'))
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(res.report.status, 'success', JSON.stringify(res.report.error ?? res.report.warnings))
    const paths = resolveHomePaths({ dshHome: f.dshHome })
    const home = new HomeKernel({ paths, lock: createInMemoryLockPort() })
    await home.open()
    try {
      // store-v2 domain (fact one/fact two) is unavailable → disk MEMORY.md is imported verbatim
      const row = home.read((r) => r.getPath('memory/MEMORY.md'))!
      assert.equal(home.read((r) => r.getContent(row.contentHash)?.text), OLD_MEMORY)
      // usage comes from .usage.json only (store-v2 usage domain unavailable) → all records legacy window
      const usage = home.read((r) => r.getUsage())
      assert.equal(usage.some((u) => u.window === 'all'), false)
      assert.equal(usage.find((u) => u.key === 'skill:alpha')?.window, 'legacy')
      assert.equal(home.read((r) => r.getMeta('review_state:s1')) !== null, true)
      // store-v1 store.json has no pending/curator → no proposals from state docs
      assert.equal(home.read((r) => r.listProposals({ limit: 100 })).some((p) => p.proposalId.startsWith('migrated:approval:')), false)
    } finally {
      await home.close()
    }
  } finally {
    f.cleanup()
  }
})

test('custom roots from old profile config: effective roots, move/copy legacy, materialization and open', async () => {
  const f = makeOldHome()
  try {
    for (const name of ['skills', 'memories']) rmSync(join(name === 'skills' ? f.evolutionHome : f.dshHome, name), { recursive: true, force: true })
    const customSkills = join(f.dshHome, 'custom', 'skills'), customMemory = join(f.dshHome, 'custom', 'memory')
    f.write('custom/skills/custom-skill/SKILL.md', '---\nname: custom-skill\ndescription: Custom root skill\n---\n# Custom\n\ncustom body\n')
    f.write('custom/skills/custom-skill/.hermes-managed', '')
    f.write('custom/memory/MEMORY.md', '# Custom memory\n\n§\ncustom fact\n')
    f.write('profiles/desktop/cordis.patch.yml', ['- id: skill-usage', '  config:', `    root: ${JSON.stringify(customSkills)}`, '- id: memory-files', '  config:', `    root: ${JSON.stringify(customMemory)}`, '- id: evolution-curator', '  config:', '    manageUnmanaged: true', ''].join('\n'))
    const roots = resolveMigrateRoots({ dshHome: f.dshHome })
    const canonicalSkills = realpathSync.native(customSkills), canonicalMemory = realpathSync.native(customMemory)
    assert.equal(roots.skillsRoot, canonicalSkills)
    assert.equal(roots.memoryRoot, canonicalMemory)
    assert.equal(roots.origin.skillsRoot, 'profile')
    const dry = await migrateHome({ dshHome: f.dshHome, mode: 'dry-run' })
    assert.equal(dry.report.source.skillsRoot, canonicalSkills)
    assert.equal(dry.report.source.rootsOrigin.memoryRoot, 'profile')
    assert.equal(dry.report.counts.skills, 2) // custom-skill + pre-0.67 family entry
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(res.report.status, 'success', JSON.stringify(res.report.error ?? res.report.warnings))
    assert.equal(readFileSync(join(customSkills, 'custom-skill', 'SKILL.md'), 'utf8').includes('custom body'), true)
    // store-v2 memoryFile domain still wins over the custom-root disk copy; the old custom file is archived
    assert.equal(readFileSync(join(customMemory, 'MEMORY.md'), 'utf8'), '# Memory\n\nfact one\n§\nfact two\n')
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69', 'skills', 'custom-skill', 'SKILL.md')), true)
    assert.equal(readFileSync(join(f.evolutionHome, 'legacy-0.69', 'memories', 'MEMORY.md'), 'utf8'), '# Custom memory\n\n§\ncustom fact\n')
    const paths = resolveHomePaths({ dshHome: f.dshHome, skillsRoot: customSkills, memoryRoot: customMemory })
    const home = new HomeKernel({ paths, lock: createInMemoryLockPort() })
    await home.open()
    try {
      assert.equal(home.read((r) => r.listPaths({ kind: 'skill' })).map((p) => p.path).join(','), 'skills/custom-skill/SKILL.md,skills/pre067-skill/SKILL.md')
      assert.equal(verifyMigratedHome(roots.paths).ok, true)
    } finally {
      await home.close()
    }
  } finally {
    f.cleanup()
  }
})

test('legacy doc corruption is reported (not fatal) and unpinned usage mismatch is a conflict', async () => {
  const f = makeOldHome()
  try {
    f.write('evolution/merge/reconcile.json', '{not json')
    f.write('evolution/activity.json', 'not json at all')
    rmSync(join(f.skillsRoot, 'alpha', '.pinned'))
    const dry = await migrateHome({ dshHome: f.dshHome, mode: 'dry-run' })
    assert.equal(dry.report.status, 'dry-run')
    assert.ok(dry.report.migrationNotes.some((n: { code: string }) => n.code === 'corrupt-legacy-file'))
    assert.ok(dry.report.conflicts.some((c: { reason: string }) => c.reason === 'usage-pinned-mismatch'))
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(res.report.status, 'success')
    assert.equal(verifyMigratedHome(resolveMigrateRoots({ dshHome: f.dshHome }).paths).ok, true)
  } finally {
    f.cleanup()
  }
})

test('CLI: dry-run --json, verify text/json, rollback usage error and unknown command', async () => {
  const f = makeOldHome()
  try {
    const out: string[] = [], err: string[] = []
    const io = { stdout: (t: string) => { out.push(t) }, stderr: (t: string) => { err.push(t) } }
    assert.equal(await runMigrateCli(['home', '--dsh-home', f.dshHome, '--dry-run', '--json'], io), 0)
    const parsed = JSON.parse(out.join('\n')) as { status: string; counts: { skills: number } }
    assert.equal(parsed.status, 'dry-run')
    assert.equal(parsed.counts.skills, 4)
    out.length = 0
    assert.equal(await runMigrateCli(['home', '--dsh-home', f.dshHome, '--commit'], io), 0)
    assert.ok(out.join('\n').includes('migration: success'))
    out.length = 0
    assert.equal(await runMigrateCli(['verify', '--dsh-home', f.dshHome], io), 0)
    assert.ok(out.join('\n').includes('verify: OK'))
    out.length = 0
    assert.equal(await runMigrateCli(['verify', '--dsh-home', f.dshHome, '--json'], io), 0)
    assert.equal((JSON.parse(out.join('\n')) as { status: string }).status, 'success')
    out.length = 0
    assert.equal(await runMigrateCli(['purge-legacy', '--dsh-home', f.dshHome], io), 0)
    assert.ok(out.join('\n').includes('purge-legacy: removed'))
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69')), false)
    assert.equal(await runMigrateCli(['rollback'], io), 2)
    assert.equal(await runMigrateCli(['bogus'], io), 2)
    assert.equal(await runMigrateCli(['--help'], io), 0)
    void err
  } finally {
    f.cleanup()
  }
})
