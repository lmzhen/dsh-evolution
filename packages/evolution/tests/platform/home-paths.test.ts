import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { resolveHomeRoots } from '../../src/platform/home-paths.ts'

const ROOT = join(tmpdir(), 'evolution-platform-tests')

function tmp(prefix: string): string {
  mkdirSync(ROOT, { recursive: true })
  return mkdtempSync(join(ROOT, `${prefix}-`))
}

function rows(skillsRoot?: unknown, memoryRoot?: unknown, extra: { skills?: Record<string, unknown>; memory?: Record<string, unknown> } = {}) {
  const skillsConfig = skillsRoot === undefined ? { ...(extra.skills ?? {}) } : { ...(extra.skills ?? {}), root: skillsRoot }
  const memoryConfig = memoryRoot === undefined ? { ...(extra.memory ?? {}) } : { ...(extra.memory ?? {}), root: memoryRoot }
  return [
    { options: { id: 'skills', name: 'Skills', config: skillsConfig }, disabled: false },
    { options: { id: 'memory', name: 'Memory', config: memoryConfig }, disabled: true },
  ]
}

function editor(entries: unknown) {
  return {
    entries: () => entries,
    configuration: () => [{ entry: { options: { id: 'skills' } }, override: {}, inherited: {}, inserted: false }],
  }
}

test('home-paths defaults, explicit roots and explicit default path inside EH', async () => {
  const base = tmp('hp-basic')
  try {
    const dshHome = join(base, 'dsh')
    mkdirSync(dshHome, { recursive: true })
    const r1 = await resolveHomeRoots({ configEditor: editor(rows()), profileContext: { home: dshHome } })
    assert.equal(r1.paths.skillsRoot, join(realpathSync.native(dshHome), 'evolution', 'skills'))
    assert.equal(r1.paths.memoryRoot, join(realpathSync.native(dshHome), 'memories'))
    assert.equal(r1.sources.skills.kind, 'default')
    assert.equal(r1.paths.dbFile, join(r1.paths.homeDir, 'home.db'))
    assert.equal(r1.paths.lockAnchor, join(r1.paths.homeDir, 'home'))

    const skillsRoot = join(base, 'skills-a')
    const memoryRoot = join(base, 'mem-a')
    mkdirSync(skillsRoot)
    mkdirSync(memoryRoot)
    const r2 = await resolveHomeRoots({ configEditor: editor(rows(skillsRoot, memoryRoot)), profileContext: { home: dshHome } })
    assert.equal(r2.paths.skillsRoot, realpathSync.native(skillsRoot))
    assert.equal(r2.paths.memoryRoot, realpathSync.native(memoryRoot))
    assert.equal(r2.sources.skills.kind, 'explicit')

    // Explicit default path is valid on a fresh home (missing chain under <EH> is allowed).
    const explicitDefault = join(dshHome, 'evolution', 'skills')
    const explicitDefaultCanon = join(realpathSync.native(dshHome), 'evolution', 'skills')
    const r3 = await resolveHomeRoots({ configEditor: editor(rows(explicitDefault)), profileContext: { home: dshHome } })
    assert.equal(r3.paths.skillsRoot, explicitDefaultCanon)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('home-paths disabled rows still supply roots; symlinked root is canonicalized', async () => {
  const base = tmp('hp-symlink')
  try {
    const dshHome = join(base, 'dsh')
    mkdirSync(dshHome, { recursive: true })
    const real = join(base, 'real-skills')
    mkdirSync(real)
    const link = join(base, 'link-skills')
    symlinkSync(real, link, 'junction')
    const r = await resolveHomeRoots({ configEditor: editor(rows(link)), profileContext: { home: dshHome } })
    assert.equal(r.paths.skillsRoot, realpathSync.native(real))
    assert.equal(r.sources.skills.kind, 'explicit')
    // memory row is disabled: true in the fixture; still readable.
    assert.equal(r.sources.memory.kind, 'default')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('home-paths fails closed with HOME_ROOT_UNRESOLVED on every invalid/unavailable case', async () => {
  const base = tmp('hp-invalid')
  try {
    const dshHome = join(base, 'dsh')
    mkdirSync(dshHome, { recursive: true })
    const rootA = join(base, 'a')
    const rootB = join(base, 'b')
    mkdirSync(rootA)
    mkdirSync(rootB)
    const cases: Array<[string, unknown, unknown]> = [
      ['source-unavailable', undefined, { home: dshHome }],
      ['dsh-home-unavailable', editor(rows()), {}],
      ['entry-throws', { entries: () => { throw new Error('boom') } }, { home: dshHome }],
      ['entries-not-array', { entries: () => ({}) }, { home: dshHome }],
      ['root-row-missing', editor([{ options: { id: 'skills', config: {} } }]), { home: dshHome }],
      ['relative', editor(rows('relative/path')), { home: dshHome }],
      ['empty', editor(rows('   ')), { home: dshHome }],
      ['null', editor(rows(null)), { home: dshHome }],
      ['number', editor(rows(42)), { home: dshHome }],
      ['filesystem-root', editor(rows(process.platform === 'win32' ? 'C:\\' : '/')), { home: dshHome }],
      ['reserved', editor(rows(join(base, 'home.db'))), { home: dshHome }],
      ['internal-prefix', editor(rows(join(base, 'x.evolution-tmp-1'))), { home: dshHome }],
      ['root-overlap', editor(rows(rootA, join(rootA, 'nested'))), { home: dshHome }],
      ['backup-protected', editor(rows(join(dshHome, 'evolution-migration-backup'))), { home: dshHome }],
      ['memory-inside-home', editor(rows(undefined, join(dshHome, 'evolution', 'memory'))), { home: dshHome }],
      ['environment-internal', editor(rows(undefined, join(base, 'x', '.environment-cache'))), { home: dshHome }],
      ...(process.platform === 'win32' ? [['trailing-dot', editor(rows(undefined, join(base, 'memory.'))), { home: dshHome }] as [string, unknown, unknown]] : []),
      ['stage-protected', editor(rows(join(dshHome, 'evolution', 'stage'))), { home: dshHome }],
      ['inside-home-not-protected-ok?', editor(rows(join(dshHome, 'evolution', 'skills', 'nested'), join(dshHome, 'evolution', 'skills'))), { home: dshHome }],
    ]
    for (const [name, configEditor, profileContext] of cases) {
      try {
        await resolveHomeRoots({ configEditor: configEditor as never, profileContext: profileContext as never })
        assert.fail(`expected HOME_ROOT_UNRESOLVED for ${name}`)
      } catch (e) {
        const err = e as { code?: string; reason?: string }
        assert.equal(err.code, 'HOME_ROOT_UNRESOLVED', `${name} code`)
        assert.equal(typeof err.reason, 'string', `${name} reason`)
      }
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('home-paths reads only configEditor.entries().options.config.root (not configuration overrides)', async () => {
  const base = tmp('hp-source')
  try {
    const dshHome = join(base, 'dsh')
    mkdirSync(dshHome, { recursive: true })
    const rootA = join(base, 'a')
    mkdirSync(rootA)
    const seen: string[] = []
    const configEditor = {
      entries: () => {
        seen.push('entries')
        return rows(rootA)
      },
      configuration: () => [{ entry: { options: { id: 'skills' } }, override: {}, inherited: {}, inserted: false }],
    }
    const r = await resolveHomeRoots({ configEditor, profileContext: { home: dshHome } })
    assert.equal(r.paths.skillsRoot, realpathSync.native(rootA))
    assert.ok(seen.includes('entries'))
    assert.equal(r.diagnostics.valueFrom, 'configEditor.entries()[row].options.config.root')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
