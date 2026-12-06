// @tier fast
import { describe, expect, it } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nodeEvolutionIo } from '../../src/io.ts'
import { HomeFence } from '../../src/home-fence.ts'
import { StoreKernel } from '../../src/store/store-kernel.ts'
import { scopedTextIO } from '../../src/store/scoped-text-io.ts'
import { scopedTreeIO } from '../../src/store/scoped-tree-io.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

async function textStack(): Promise<{
  root: string
  io: ReturnType<typeof nodeEvolutionIo>
  kernel: StoreKernel
  mapped: string
  scoped: ReturnType<typeof scopedTextIO>
}> {
  const root = await tempRoot('dsh-scoped-seam-text-')
  const io = nodeEvolutionIo()
  const kernel = new StoreKernel({ io, home: root, fence: new HomeFence({ home: root }) })
  const mapped = join(root, 'merge', 'merge-state.json')
  await mkdir(join(root, 'merge'), { recursive: true })
  await kernel.bootstrap({ merge: { text: '' } })
  return { root, io, kernel, mapped, scoped: scopedTextIO(io, { path: mapped, domain: 'merge', kernel }) }
}

async function treeStack(): Promise<{
  root: string
  io: ReturnType<typeof nodeEvolutionIo>
  kernel: StoreKernel
  scoped: ReturnType<typeof scopedTreeIO>
}> {
  const root = await tempRoot('dsh-scoped-seam-tree-')
  const io = nodeEvolutionIo()
  const kernel = new StoreKernel({ io, home: root, fence: new HomeFence({ home: root }) })
  await kernel.bootstrap({ mergeMeta: {}, reports: {} })
  const scoped = scopedTreeIO(io, {
    home: root,
    kernel,
    mappings: [
      { prefix: 'merge/run-meta', domain: 'mergeMeta' },
      { prefix: 'reports', domain: 'reports' },
    ],
  })
  return { root, io, kernel, scoped }
}

describe('shared scoped seam method matrix', () => {
  it('covers processScope, createTextIfAbsent, size and isSymlink for text', async () => {
    const { root, io, mapped, scoped } = await textStack()
    expect(scoped.processScope).toBe(io.processScope)
    await scoped.remove(mapped)
    await scoped.createTextIfAbsent!(mapped, 'seed\n')
    expect(await scoped.readText(mapped)).toBe('seed\n')
    await expect(scoped.createTextIfAbsent!(mapped, 'other\n')).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await scoped.size!(mapped)).toBe(5)
    expect(await scoped.isSymlink!(mapped)).toBe(false)
    await scoped.remove(mapped)
    expect(await scoped.size!(mapped)).toBeNull()
    expect(await scoped.isSymlink!(mapped)).toBeNull()
    const base = join(root, 'base.txt')
    await writeFile(base, 'base\n')
    expect(await scoped.size!(base)).toBe(5)
    expect(await scoped.isSymlink!(base)).toBe(false)
  })

  it('covers copy mapped→base, base→mapped and rename base→mapped for text', async () => {
    const { root, mapped, scoped } = await textStack()
    await scoped.writeText(mapped, 'mapped\n')
    const out = join(root, 'out.json')
    await scoped.copy(mapped, out)
    expect(await readFile(out, 'utf8')).toBe('mapped\n')
    expect(await scoped.readText(mapped)).toBe('mapped\n')
    const base = join(root, 'in.json')
    await writeFile(base, 'base\n')
    await scoped.copy(base, mapped)
    expect(await scoped.readText(mapped)).toBe('base\n')
    const renamed = join(root, 'renamed.json')
    await scoped.rename(base, renamed)
    expect(await readFile(renamed, 'utf8')).toBe('base\n')
    expect(await scoped.exists(base)).toBe(false)
    const base2 = join(root, 'in2.json')
    await writeFile(base2, 'base2\n')
    await scoped.rename(base2, mapped)
    expect(await scoped.readText(mapped)).toBe('base2\n')
    // base→mapped is copy+write (the legacy text adapter never deleted the base source).
    expect(await scoped.exists(base2)).toBe(true)
  })

  it('covers copy and rename across tree mappings', async () => {
    const { root, scoped } = await treeStack()
    const meta = join(root, 'merge', 'run-meta', 'm1.json')
    const report = join(root, 'reports', 'r1.json')
    await scoped.writeText(meta, '{"phase":"running"}\n')
    await scoped.copy(meta, report)
    expect(await scoped.readText(report)).toBe('{"phase":"running"}\n')
    expect(await scoped.readText(meta)).toBe('{"phase":"running"}\n')
    const meta2 = join(root, 'merge', 'run-meta', 'm2.json')
    await scoped.rename(meta, meta2)
    expect(await scoped.readText(meta2)).toBe('{"phase":"running"}\n')
    expect(await scoped.readText(meta)).toBeNull()
    await scoped.copy(report, meta)
    expect(await scoped.readText(meta)).toBe('{"phase":"running"}\n')
    const meta3 = join(root, 'merge', 'run-meta', 'm3.json')
    await scoped.rename(report, meta3)
    expect(await scoped.readText(meta3)).toBe('{"phase":"running"}\n')
    expect(await scoped.readText(report)).toBeNull()
  })
})
