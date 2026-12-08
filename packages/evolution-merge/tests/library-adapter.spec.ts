// @tier pre-tag
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { DEFAULT_SKILL_LIMITS, HomeFence, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { MergeUnitTransactions } from '../src/unit-protocol.ts'
import { skillLibraryUnitBackend } from '../src/skill-library-unit-backend.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { commitStagedRun, createStaging, readCommitReceipt, skillLibraryPort, writeStagedFile } from '../src/index.ts'

const BODY = (name: string) => ['---', 'name: ' + name, 'description: adapter fixture', '---', '', '# ' + name, ''].join('\n')

it('commits through SkillLibrary and archives the source', async () => {
  const home = await tempRoot('dsh-merge-library-port-')
  const io = nodeEvolutionIo()
  const lib = new SkillLibrary(home)
  await lib.create('target', BODY('target'), 'foreground')
  await writeFile(join(home, 'target', '.hermes-managed'), '')
  await lib.create('src', BODY('src'), 'foreground')
  const sourceBody = (await lib.read('src')) ?? ''
  expect((await createStaging(io, home, {
    runId: 'run-1',
    target: 'target',
    sources: [{ name: 'src', body: sourceBody, files: [] }],
    promptVersion: 'p1',
    ttlDays: 7,
    now: () => 1000,
  })).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1', 'SKILL.md', BODY('target'))).ok).toBe(true)
  const unit = new MergeUnitTransactions({ io, home, backend: skillLibraryUnitBackend(lib), claim: { async acquire() { return { async release() {} } } } })
  const result = await commitStagedRun(io, home, 'run-1', skillLibraryPort(lib), {
    origin: 'foreground',
    summary: 'adapter merge',
    now: () => 2000,
    unit,
  })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  if (!result.ok) return
  expect(result.result.unitId).toBeDefined()
  expect(await lib.read('src')).toBeNull()
  expect(await lib.read('target')).toContain('# target')
  // DCR-36 batch A: the receipt is the unit facts' read-time projection, so `at`
  // is the unit transaction's durable commit clock (not the caller's now()).
  const durable = await readCommitReceipt(io, home, 'run-1')
  expect(durable).toMatchObject({ target: 'target', sources: ['src'], at: expect.any(Number) })
  // Single-track: the commit result's projection and the durable read agree on
  // every field that is a durable fact (only the clock source differs).
  expect(durable).toMatchObject({
    runId: result.receipt?.runId,
    parentRunId: result.receipt?.parentRunId,
    unitId: result.receipt?.unitId,
    evidenceSha256: result.receipt?.evidenceSha256,
    target: result.receipt?.target,
    create: result.receipt?.create,
    sources: result.receipt?.sources,
    pairKey: result.receipt?.pairKey,
    archived: result.receipt?.archived,
  })
  expect(await io.exists(join(home, 'merge', 'receipts'))).toBe(false)
})

it('refuses a commit when the run is no longer active', async () => {
  const home = await tempRoot('dsh-merge-inactive-')
  const io = nodeEvolutionIo()
  const lib = new SkillLibrary(home)
  await lib.create('target', BODY('target'), 'foreground')
  await writeFile(join(home, 'target', '.hermes-managed'), '')
  await lib.create('src', BODY('src'), 'foreground')
  const sourceBody = (await lib.read('src')) ?? ''
  expect((await createStaging(io, home, {
    runId: 'run-inactive', target: 'target',
    sources: [{ name: 'src', body: sourceBody, files: [] }],
    promptVersion: 'p1', ttlDays: 7, now: () => 1000,
  })).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-inactive', 'SKILL.md', BODY('target'))).ok).toBe(true)
  const unit = new MergeUnitTransactions({ io, home, backend: skillLibraryUnitBackend(lib), isActive: async () => false, claim: { async acquire() { return { async release() {} } } } })
  const result = await commitStagedRun(io, home, 'run-inactive', skillLibraryPort(lib), { origin: 'foreground', summary: 'inactive', now: () => 2000, unit })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.message).toMatch(/no longer active|unit-run-inactive/)
  expect(await lib.read('src')).toBe(sourceBody)
})

it('fails closed when archive/name capabilities are unavailable', async () => {
  const port = skillLibraryPort({} as unknown as SkillLibrary)
  await expect(port.isArchived!('src')).rejects.toThrow(/archivedNames is unavailable/)
  await expect(port.isNameOccupied!('src')).rejects.toThrow(/skillDirExists is unavailable/)
})

it('uses one home fence for the outer unit and the nested tree write', { timeout: 30000 }, async () => {
  const home = await tempRoot('dsh-merge-one-fence-')
  const io = nodeEvolutionIo()
  const fence = new HomeFence({ io, home })
  const lockPort = { async acquire() { const lease = await fence.acquire(); return { release: async () => await lease.release() } } }
  const lib = new SkillLibrary(home, io, DEFAULT_SKILL_LIMITS, undefined, undefined, undefined, undefined, lockPort)
  await lib.create('target', BODY('target'), 'foreground')
  await writeFile(join(home, 'target', '.hermes-managed'), '')
  await lib.create('src', BODY('src'), 'foreground')
  const sourceBody = (await lib.read('src')) ?? ''
  expect((await createStaging(io, home, { runId: 'run-fence', target: 'target', sources: [{ name: 'src', body: sourceBody, files: [] }], promptVersion: 'p1', ttlDays: 7, now: () => 1000 })).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-fence', 'SKILL.md', BODY('target'))).ok).toBe(true)
  const unit = new MergeUnitTransactions({ io, home, backend: skillLibraryUnitBackend(lib), claim: { async acquire() { return { async release() {} } } }, fence })
  const result = await commitStagedRun(io, home, 'run-fence', skillLibraryPort(lib), { origin: 'foreground', summary: 'one fence', now: () => 2000, unit })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
})
