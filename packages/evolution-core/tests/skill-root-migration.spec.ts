// @tier fast
/**
 * Skill-root migration spec (DCR-01). Uses the real node IO seam so the
 * strict-IO, lock, dry-run, resume and done-manifest boundaries are proven
 * against the same IO semantics production uses.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { nodeEvolutionIo } from '../src/io.ts'
import {
  SKILL_ROOT_MIGRATION_MANIFEST,
  migrateSkillRoot,
  planSkillRootMigration,
  rollbackSkillRootMigration,
} from '../src/skill-root-migration.ts'

const homes: string[] = []
async function home(): Promise<{ root: string; oldRoot: string; newRoot: string; manifest: string }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-skill-root-spec-'))
  homes.push(root)
  return { root, oldRoot: join(root, 'skills'), newRoot: join(root, 'evolution', 'skills'), manifest: join(root, 'evolution', 'skills', SKILL_ROOT_MIGRATION_MANIFEST) }
}
async function write(path: string, text = 'x'): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text, 'utf8')
}
async function exists(path: string): Promise<boolean> {
  try { await access(path); return true } catch { return false }
}
const identityLock = async <T>(body: () => Promise<T>): Promise<T> => await body()
const io = nodeEvolutionIo()

afterEach(async () => {
  for (const root of homes.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

describe('skill-root migration (DCR-01)', () => {
  it('moves family-owned entries, leaves native entries, and rolls back from the manifest', async () => {
    const { oldRoot, newRoot, manifest } = await home()
    await write(join(oldRoot, 'fam', 'SKILL.md'), 'fam')
    await write(join(oldRoot, 'fam', '.hermes-managed'), '')
    await write(join(oldRoot, 'native', 'SKILL.md'), 'native')
    await write(join(oldRoot, '.history', 'skills', 'fam', 'index.json'), '[]')
    await write(join(oldRoot, '.usage.json'), '{"fam":{}}')
    const plan = await planSkillRootMigration(io, oldRoot, newRoot)
    expect(Object.fromEntries(plan.entries.map(entry => [entry.name, entry.action]))).toMatchObject({ fam: 'move', native: 'leave', '.history': 'move', '.usage.json': 'move' })
    const { result } = await migrateSkillRoot(io, oldRoot, newRoot, identityLock)
    expect(result.moved.map(entry => entry.name)).toEqual(expect.arrayContaining(['fam', '.history', '.usage.json']))
    expect(await exists(join(newRoot, 'fam', 'SKILL.md'))).toBe(true)
    expect(await exists(join(oldRoot, 'native', 'SKILL.md'))).toBe(true)
    expect(JSON.parse(await readFile(manifest, 'utf8'))).toMatchObject({ status: 'done' })
    const rolled = await rollbackSkillRootMigration(io, newRoot)
    expect(rolled.restored.length).toBeGreaterThan(0)
    expect(await exists(join(oldRoot, 'fam', 'SKILL.md'))).toBe(true)
    expect(await exists(manifest)).toBe(false)
    await expect(rollbackSkillRootMigration(io, newRoot)).rejects.toThrow(/no manifest/)
  })

  it('dryRun plans only: no move, no manifest', async () => {
    const { oldRoot, newRoot, manifest } = await home()
    await write(join(oldRoot, 'fam', 'SKILL.md'), 'fam')
    await write(join(oldRoot, 'fam', '.hermes-managed'), '')
    const { plan, result } = await migrateSkillRoot(io, oldRoot, newRoot, identityLock, { dryRun: true })
    expect(plan.entries.find(entry => entry.name === 'fam')?.action).toBe('move')
    expect(result.moved).toEqual([])
    expect(await exists(join(oldRoot, 'fam', 'SKILL.md'))).toBe(true)
    expect(await exists(join(newRoot, 'fam', 'SKILL.md'))).toBe(false)
    expect(await exists(manifest)).toBe(false)
  })

  it('writes no manifest when there is nothing to move (native-only or fresh home)', async () => {
    const { oldRoot, newRoot, manifest } = await home()
    await write(join(oldRoot, 'native', 'SKILL.md'), 'native')
    const { result } = await migrateSkillRoot(io, oldRoot, newRoot, identityLock)
    expect(result.moved).toEqual([])
    expect(await exists(manifest)).toBe(false)
  })

  it('fails loud on an IO listing failure instead of writing a done manifest', async () => {
    const { oldRoot, newRoot, manifest } = await home()
    await write(join(oldRoot, 'fam', 'SKILL.md'), 'fam')
    await write(join(oldRoot, 'fam', '.hermes-managed'), '')
    const failing = { ...io, list: async (path: string) => { if (path === oldRoot) { const error = new Error('EACCES: denied') as NodeJS.ErrnoException; error.code = 'EACCES'; throw error } return await io.list(path) } }
    await expect(migrateSkillRoot(failing as never, oldRoot, newRoot, identityLock)).rejects.toThrow(/EACCES/)
    expect(await exists(join(oldRoot, 'fam', 'SKILL.md'))).toBe(true)
    expect(await exists(manifest)).toBe(false)
  })

  it('resumes a pending manifest and also picks up a new family entry written during the crash window', async () => {
    const { oldRoot, newRoot, manifest } = await home()
    await write(join(oldRoot, 'fam', 'SKILL.md'), 'fam')
    await write(join(oldRoot, 'fam', '.hermes-managed'), '')
    await write(join(oldRoot, 'fam2', 'SKILL.md'), 'fam2')
    await write(join(oldRoot, 'fam2', '.hermes-managed'), '')
    // Simulate a crash that moved fam and left fam2 unmentioned in the manifest.
    await write(join(newRoot, 'fam', 'SKILL.md'), 'fam')
    await rm(join(oldRoot, 'fam'), { recursive: true, force: true })
    await write(join(oldRoot, '.history', 'skills', 'fam', 'index.json'), '[]')
    const entry = { name: 'fam', kind: 'skill' as const, action: 'move' as const, source: join(oldRoot, 'fam'), target: join(newRoot, 'fam') }
    await write(manifest, JSON.stringify({ version: 1, status: 'pending', oldRoot, newRoot, startedAt: new Date().toISOString(), entries: [entry] }))
    const { result } = await migrateSkillRoot(io, oldRoot, newRoot, identityLock)
    expect(result.moved.map(item => item.name)).toEqual(expect.arrayContaining(['fam', 'fam2']))
    expect(await exists(join(newRoot, 'fam2', 'SKILL.md'))).toBe(true)
    expect(JSON.parse(await readFile(manifest, 'utf8'))).toMatchObject({ status: 'done' })
  })

  it('refuses to silently ignore new family entries after a done manifest', async () => {
    const { oldRoot, newRoot, manifest } = await home()
    await write(join(oldRoot, 'fam', 'SKILL.md'), 'fam')
    await write(join(oldRoot, 'fam', '.hermes-managed'), '')
    await migrateSkillRoot(io, oldRoot, newRoot, identityLock)
    expect(await exists(manifest)).toBe(true)
    await write(join(oldRoot, 'fam2', 'SKILL.md'), 'fam2')
    await write(join(oldRoot, 'fam2', '.hermes-managed'), '')
    await expect(migrateSkillRoot(io, oldRoot, newRoot, identityLock)).rejects.toThrow(/done manifest/)
    expect(await exists(join(oldRoot, 'fam2', 'SKILL.md'))).toBe(true)
    expect(await exists(join(newRoot, 'fam2', 'SKILL.md'))).toBe(false)
  })
  it('refuses rollback after post-migration writes instead of splitting roots silently', async () => {
    const { oldRoot, newRoot } = await home()
    await write(join(oldRoot, 'fam', 'SKILL.md'), 'fam')
    await write(join(oldRoot, 'fam', '.hermes-managed'), '')
    await migrateSkillRoot(io, oldRoot, newRoot, identityLock)
    await write(join(newRoot, 'new-skill', 'SKILL.md'), 'new')
    await expect(rollbackSkillRootMigration(io, newRoot)).rejects.toThrow(/outside the manifest/)
    expect(await exists(join(newRoot, 'new-skill', 'SKILL.md'))).toBe(true)
    expect(await exists(join(newRoot, 'fam', 'SKILL.md'))).toBe(true)
  })
})
