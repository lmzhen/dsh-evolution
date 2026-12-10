// @tier ci-only
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const run = promisify(execFile)
const script = fileURLToPath(new URL('../../scripts/verify-capability-graph.mjs', import.meta.url))
const roots: string[] = []
type FixtureEntry = Record<string, unknown>
type FixtureGraph = { packages: Array<{ dir: string; entries: Record<string, FixtureEntry> }>; providers: string[]; platformServiceDiff: { current: string[]; declaredOptional: string[] } }
async function fixture(graph: FixtureGraph, rows: Array<{ name: string; package: string | null }> = []) {
  const root = await mkdtemp(join(tmpdir(), 'capability-graph-'))
  roots.push(root)
  await mkdir(join(root, 'packages', 'scripts'), { recursive: true })
  for (const pkg of graph.packages ?? []) {
    await mkdir(join(root, 'packages', pkg.dir), { recursive: true })
    await writeFile(join(root, 'packages', pkg.dir, 'capability.ts'), 'export default {}\n')
  }
  await writeFile(join(root, 'packages', 'scripts', 'capability-graph.json'), JSON.stringify(graph))
  await writeFile(join(root, 'packages', 'scripts', 'capability-bundle-map.generated.json'), JSON.stringify({ rows }))
  return root
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
const entry = (overrides: FixtureEntry = {}): FixtureEntry => ({ requires: [], optional: {}, provides: [], consumes: {}, emits: [], clientSeats: [], ...overrides })
const baseGraph = (overrides: Partial<FixtureGraph> = {}): FixtureGraph => ({ packages: [], providers: [], platformServiceDiff: { current: [], declaredOptional: [] }, ...overrides })

describe('C4 graph validator negative fixtures', () => {
  it('fails a required service with no provider', async () => {
    const root = await fixture(baseGraph({ packages: [{ dir: 'pkg-a', entries: { row: entry({ requires: ['missingService'] }) } }] }))
    await expect(run(process.execPath, [script, root])).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('no provider') })
  })

  it('fails a required package cycle', async () => {
    const root = await fixture(baseGraph({
      providers: ['svc-a', 'svc-b'],
      packages: [
        { dir: 'pkg-a', entries: { row: entry({ requires: ['svc-b'], provides: ['svc-a'] }) } },
        { dir: 'pkg-b', entries: { row: entry({ requires: ['svc-a'], provides: ['svc-b'] }) } },
      ],
    }))
    await expect(run(process.execPath, [script, root])).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('cycle') })
  })

  it('fails a bundle row pointing at an unknown package', async () => {
    const root = await fixture(baseGraph({ packages: [{ dir: 'pkg-a', entries: { row: entry({}) } }] }), [{ name: 'row-x', package: 'pkg-missing' }])
    await expect(run(process.execPath, [script, root])).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('unknown package') })
  })
})
