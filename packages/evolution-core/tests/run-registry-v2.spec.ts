// @tier fast
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { nodeEvolutionIo } from '../src/io.ts'
import { HomeFence } from '../src/home-fence.ts'
import { StoreKernel } from '../src/store/store-kernel.ts'
import { createStoreService } from '../src/store/service.ts'
import { createRunStorePort, emptyRunIndex, newRunRegistry } from '../src/run-registry.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

async function seeded(): Promise<{ root: string; io: ReturnType<typeof nodeEvolutionIo>; store: ReturnType<typeof createRunStorePort> }> {
  const root = await tempRoot('dsh-runs-v2-')
  const io = nodeEvolutionIo()
  const kernel = new StoreKernel({ io, home: root, fence: new HomeFence({ home: root }) })
  await kernel.bootstrap({ runs: emptyRunIndex() })
  return { root, io, store: createRunStorePort(createStoreService(kernel)) }
}

describe('run registry over the MVCC store', () => {
  it('writes the run index through a commit and reads it from a second registry', async () => {
    const { root, io, store } = await seeded()
    const owner = newRunRegistry({ io, home: root, store, now: () => 10 })
    const handle = await owner.begin('maintain', { total: 3 })
    await owner.stage(handle.id, 'screening', { done: 1, total: 3 })
    await owner.settle(handle.id, { state: 'succeeded', resultRef: 'maintain/report.json' })

    const reader = newRunRegistry({ io, home: root, store, now: () => 20 })
    expect(await reader.load()).toMatchObject({ ok: true })
    expect(reader.find(handle.id)).toMatchObject({ state: 'succeeded', resultRef: 'maintain/report.json' })
    expect(reader.runs()).toHaveLength(1)
    expect(existsSync(join(root, 'runs.json'))).toBe(false)
  })

  it('keeps a foreign run and converges the orphan verdict through the commit', async () => {
    const { root, io, store } = await seeded()
    const owner = newRunRegistry({ io, home: root, store, now: () => 1 })
    const handle = await owner.begin('merge')
    // Rewrite the committed row with a dead owner to model a crashed process.
    await store.write((current) => {
      if (current === null) throw new Error('runs index missing')
      const rows = current.runs.map(row => row.id === handle.id ? { ...row, pid: 999_999_999, owner: undefined } : row)
      return { ...current, runs: rows }
    })
    const reader = newRunRegistry({ io, home: root, store, now: () => 2 })
    expect((await reader.load()).ok).toBe(true)
    expect(reader.find(handle.id)).toMatchObject({ state: 'failed' })
  })

  it('legacy pid fallback keeps an ownerless row alive while its pid is alive', async () => {
    const { root, io, store } = await seeded()
    const owner = newRunRegistry({ io, home: root, store, now: () => 1 })
    const handle = await owner.begin('maintain')
    await store.write((current) => {
      if (current === null) throw new Error('runs index missing')
      return { ...current, runs: current.runs.map(row => row.id === handle.id ? { ...row, pid: process.pid, owner: undefined } : row) }
    })
    const reader = newRunRegistry({ io, home: root, store, now: () => 2 })
    expect((await reader.load()).ok).toBe(true)
    expect(reader.find(handle.id)).toMatchObject({ state: 'running' })
    expect(await reader.settleOrphan(handle.id)).toBe(false)
  })

  it('upgrades the materialized orphan verdict through settleRecovered', async () => {
    const { root, io, store } = await seeded()
    const owner = newRunRegistry({ io, home: root, store, now: () => 1 })
    const handle = await owner.begin('merge')
    await store.write((current) => {
      if (current === null) throw new Error('runs index missing')
      return { ...current, runs: current.runs.map(row => row.id === handle.id ? { ...row, pid: 999_999_999, owner: undefined } : row) }
    })
    const reader = newRunRegistry({ io, home: root, store, now: () => 2 })
    expect((await reader.load()).ok).toBe(true)
    expect(reader.find(handle.id)).toMatchObject({ state: 'failed' })
    expect(await reader.settleRecovered(handle.id, { state: 'succeeded', resultRef: 'merge/report.json' })).toBe(true)
    expect(reader.find(handle.id)).toMatchObject({ state: 'succeeded', resultRef: 'merge/report.json' })
  })

  it('does not return a phantom handle when the begin index write fails', async () => {
    const { root, io } = await seeded()
    const store = {
      read: async () => emptyRunIndex(),
      write: async () => { throw new Error('disk full') },
    }
    const registry = newRunRegistry({ io, home: root, store: store as never })
    await expect(registry.begin('maintain')).rejects.toThrow(/run-index-persist-failed/)
    expect(registry.runs()).toHaveLength(0)
  })

  it('allows a settle retry after a failed persist', async () => {
    const { root, io } = await seeded()
    let fail = false
    let doc = emptyRunIndex()
    const store = {
      read: async () => doc,
      write: async (change: (current: typeof doc) => typeof doc | Promise<typeof doc>) => {
        if (fail) throw new Error('disk full')
        doc = await change(doc)
      },
    }
    const registry = newRunRegistry({ io, home: root, store: store as never })
    const handle = await registry.begin('maintain')
    fail = true
    await expect(registry.settle(handle.id, { state: 'succeeded', resultRef: 'report.json' })).rejects.toThrow(/run-index-persist-failed/)
    fail = false
    await registry.settle(handle.id, { state: 'succeeded', resultRef: 'report.json' })
    expect(doc.runs.find(row => row.id === handle.id)).toMatchObject({ state: 'succeeded', resultRef: 'report.json' })
  })

  it('refuses to settle a foreign running row whose owner is alive', async () => {
    const { root, io, store } = await seeded()
    const owner = newRunRegistry({ io, home: root, store, now: () => 1 })
    const handle = await owner.begin('maintain')
    const reader = newRunRegistry({ io, home: root, store, now: () => 2 })
    await reader.load()
    expect(await reader.settleOrphan(handle.id)).toBe(false)
  })
})
