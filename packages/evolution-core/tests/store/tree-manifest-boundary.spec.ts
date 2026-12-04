// @tier fast
import { expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MutationAuthority } from '../../src/mutation-authority.ts'
import { newSkillLibrary } from '../../src/skill-store.ts'
import { nodeEvolutionIo } from '../../src/io.ts'
import { authorityFrom } from '../../src/write-authority.ts'
import { StoreKernel } from '../../src/store/store-kernel.ts'
import { createStoreService } from '../../src/store/service.ts'
import { readTreeManifest } from '../../src/store/tree-manifest.ts'
import { STATE_V2_MIGRATION_MARKER } from '../../src/state/constants.ts'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

const skill = (name: string) => '---\nname: ' + name + '\ndescription: Tree manifest boundary fixture with a unique body.\n---\n\n# ' + name + '\n\n## Details\n\nDetail text for the restructure fixture.\n'

it('publishes a manifest after the outer mutation lock is released', async () => {
  const home = await tempHome('dsh-tree-boundary-')
  const evolution = join(home, 'evolution')
  await mkdir(join(evolution, 'state'), { recursive: true })
  await writeFile(join(evolution, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
  const io = nodeEvolutionIo()
  const authority = new MutationAuthority({ io, home: evolution })
  const kernel = new StoreKernel({ io, home: evolution, fence: authority.homeFence })
  await kernel.bootstrap({ state: { version: 1 } })
  const service = createStoreService(kernel)
  const lib = newSkillLibrary({
    config: { root: join(home, 'skills') },
    io,
    authority: authorityFrom({ origin: 'foreground' }),
    mutationLock: authority.mutationLock,
    fence: authority.homeFence,
    ctx: { emit: () => {}, get: (name: string) => name === 'evolutionStore' ? service : undefined } as never,
  })
  await lib.recoverOnBoot()
  const created = await lib.create('tree-skill', skill('tree-skill'), 'foreground')
  expect(created.ok, created.message).toBe(true)
  // Boot reconciliation publishes the missing full manifest before any unit;
  // the manifest is the tree's shape authority even when the tree is empty.
  const booted = await kernel.query(['state'])
  expect(booted.tree?.manifest).toBeDefined()
  await lib.recoverOnBoot()
  const afterBoot = await kernel.query(['state'])
  expect(afterBoot.commitId).toBe(booted.commitId)
  const snapshot = await kernel.query(['state'])
  expect(snapshot.tree).not.toBeNull()
  const manifest = await readTreeManifest(kernel, snapshot.tree)
  expect(manifest?.entries.some(entry => entry.path.endsWith('SKILL.md')), JSON.stringify(manifest)).toBe(true)
  const updated = await lib.update('tree-skill', skill('tree-skill') + '\nupdated\n', 'foreground')
  expect(updated.ok, updated.message).toBe(true)
  const after = await kernel.query(['state'])
  expect(after.commitId).not.toBe(snapshot.commitId)
  expect((await readTreeManifest(kernel, after.tree))?.unitId).not.toBe(manifest?.unitId)
  const restructured = await lib.restructure('tree-skill', [{ heading: 'Details', toFile: 'references/details.md' }], 'foreground')
  expect(restructured.ok, restructured.message).toBe(true)
  const restructuredTree = await kernel.query(['state'])
  expect(restructuredTree.commitId).not.toBe(after.commitId)
  const restructuredManifest = await readTreeManifest(kernel, restructuredTree.tree)
  expect(restructuredManifest).not.toBeNull()
  // Full manifest per unit: the head snapshot still names the skill body and
  // the reference created by the restructure, not only the last unit's delta.
  expect(restructuredManifest?.entries.map(entry => entry.path)).toEqual(expect.arrayContaining([
    'tree-skill/SKILL.md',
    'tree-skill/references/details.md',
  ]))
}, 30_000)
