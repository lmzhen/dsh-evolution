// @tier pre-tag
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { DEFAULT_SKILL_LIMITS, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { MergeUnitTransactions, skillLibraryUnitBackend, type UnitPlan } from '@deepseek-ai/dsh-evolution-merge'

it('commits through the real SkillLibrary adapter', async () => {
  const root = await tempRoot('dsh-unit-backend-')
  for (const name of ['alpha', 'beta']) {
    await mkdir(join(root, name), { recursive: true })
    await writeFile(join(root, name, 'SKILL.md'), ['---', 'name: ' + name, 'description: fixture', '---', '', '# ' + name, ''].join('\n'))
  }
  await writeFile(join(root, 'alpha', '.hermes-managed'), '')
  const skills = new SkillLibrary(root, nodeEvolutionIo(), DEFAULT_SKILL_LIMITS)
  const tx = new MergeUnitTransactions({ io: nodeEvolutionIo(), home: root, backend: skillLibraryUnitBackend(skills), claim: { async acquire() { return { async release() {} } } } })
  const plan: UnitPlan = { runId: 'run-1', pairKey: 'alpha|beta', target: 'alpha', targetExists: true, sources: ['beta'], body: ['---', 'name: alpha', 'description: merged', '---', '', '# alpha', ''].join('\n'), supportFiles: [], expectedTargetBody: await skills.read('alpha'), expectedSourceBodies: [{ name: 'beta', body: await skills.read('beta') ?? '' }], origin: 'foreground', summary: 'merge' }
  const prepared = await tx.prepare(plan)
  expect(prepared.ok).toBe(true)
  if (!prepared.ok) return
  const committed = await tx.commit(prepared.prepared)
  expect(committed.ok, committed.ok ? '' : committed.message).toBe(true)
  if (!committed.ok) return
  expect(await skills.read('alpha')).toContain('merged')
  expect(await skills.read('beta')).toBeNull()
})
