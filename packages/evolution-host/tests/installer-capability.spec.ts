// @tier ci-only
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error the installer script has no TypeScript declarations
import { assertCapabilityClosure } from '../../scripts/install-layered.mjs'

const roots: string[] = []
async function fixture(packages: string[], rows: Array<{ name: string; package: string | null }> = []) {
  const root = await mkdtemp(join(tmpdir(), 'installer-capability-'))
  roots.push(root)
  await mkdir(join(root, 'scripts'), { recursive: true })
  await writeFile(join(root, 'scripts', 'capability-graph.json'), JSON.stringify({ packages: packages.map(dir => ({ dir })) }))
  await writeFile(join(root, 'scripts', 'capability-bundle-map.generated.json'), JSON.stringify({ rows }))
  return root
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('installer C3 capability closure', () => {
  it('rejects an install set that omits a graph package', async () => {
    const root = await fixture(['evolution-a', 'evolution-b'])
    await expect(assertCapabilityClosure([{ packageName: '@lmzhen/dsh-evolution-a' }], root)).rejects.toThrow(/omits: evolution-b/)
  })

  it('rejects a bundle row that names an uninstalled package', async () => {
    const root = await fixture(['evolution-a'], [{ name: 'row-b', package: 'evolution-b' }])
    await expect(assertCapabilityClosure([{ packageName: '@lmzhen/dsh-evolution-a' }], root)).rejects.toThrow(/bundle rows point at packages/)
  })

  it('accepts a source install whose graph and rows are covered', async () => {
    const root = await fixture(['evolution-a'], [{ name: 'row-a', package: 'evolution-a' }])
    await expect(assertCapabilityClosure([{ packageName: '@lmzhen/dsh-evolution-a' }], root)).resolves.toBeUndefined()
  })
})
