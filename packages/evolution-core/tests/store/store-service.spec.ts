// @tier fast
import { describe, expect, it } from 'vitest'
import { HomeFence } from '../../src/home-fence.ts'
import { nodeEvolutionIo } from '../../src/io.ts'
import { StoreKernel } from '../../src/store/store-kernel.ts'
import { createStoreService, liveStoreService, resolveStoreService } from '../../src/store/service.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

describe('store surface service', () => {
  it('enforces the command domain closure for reads and writes', async () => {
    const home = await tempRoot('dsh-store-service-')
    const io = nodeEvolutionIo()
    const kernel = new StoreKernel({ io, home, fence: new HomeFence({ home }) })
    await kernel.bootstrap({ state: { version: 1 } })
    const service = createStoreService(kernel)
    const read = await service.query('pending')
    expect(read.snapshot.domains.state).toEqual({ version: 1 })
    await expect(service.query('pending', ['merge'])).rejects.toThrow(/may not read/)
    // SYS-G12-SURFACE: the surface declaration no longer forces CAS; a command
    // write is the plain domain-closure path.
    const write = await service.command({
      commandId: 'approve',
      domains: ['state'],
      change: current => ({ ...current.domains, state: { version: 2 } }),
    })
    expect(write.domains.state).toEqual({ version: 2 })
    await expect(service.command({
      commandId: 'approve',
      domains: ['merge'],
      expectedCommit: write.commitId,
      change: () => ({ merge: {} }),
    })).rejects.toThrow(/may not write/)
    await expect(service.query('not-a-command')).rejects.toThrow(/unregistered store surface/)
  })

  it('still refuses a write whose observed commit is stale when the caller passes it', async () => {
    // The opt-in head CAS is the LIVE concurrency gate: only a caller that
    // observed a commit can be refused for one, which is exactly why the surface
    // table must not declare it ahead of a caller.
    const home = await tempRoot('dsh-store-service-cas-')
    const io = nodeEvolutionIo()
    const kernel = new StoreKernel({ io, home, fence: new HomeFence({ home }) })
    await kernel.bootstrap({ state: { n: 0 } })
    const service = createStoreService(kernel)
    const observed = await service.query('pending')
    const first = await service.command({
      commandId: 'approve',
      domains: ['state'],
      expectedCommit: observed.snapshot.commitId,
      change: () => ({ state: { n: 1 } }),
    })
    expect(first.domains.state).toEqual({ n: 1 })
    await expect(service.command({
      commandId: 'approve',
      domains: ['state'],
      expectedCommit: observed.snapshot.commitId,
      change: () => ({ state: { n: 2 } }),
    })).rejects.toBeDefined()
  })

  it('reads and transacts a typed domain through one codec', async () => {
    const home = await tempRoot('dsh-store-service-codec-')
    const io = nodeEvolutionIo()
    const kernel = new StoreKernel({ io, home, fence: new HomeFence({ home }) })
    await kernel.bootstrap({ state: { n: 0 } })
    const service = createStoreService(kernel)
    const codec = {
      decode: (value: unknown | undefined): number => (value as { n?: number } | undefined)?.n ?? 0,
      encode: (value: number): unknown => ({ n: value }),
    }
    expect((await service.read('state', codec)).value).toBe(0)
    await service.transact('state', codec, current => current + 1)
    expect((await service.read('state', codec)).value).toBe(1)
  })

  it('resolves the live store service after a late provide', async () => {
    const home = await tempRoot('dsh-store-service-live-')
    const io = nodeEvolutionIo()
    const kernel = new StoreKernel({ io, home, fence: new HomeFence({ home }) })
    await kernel.bootstrap({ state: { n: 0 } })
    const service = createStoreService(kernel)
    let provided: unknown
    const resolver = liveStoreService({ get: name => name === 'evolutionStore' ? provided : undefined })
    expect(resolveStoreService(resolver)).toBeUndefined()
    provided = service
    expect(resolveStoreService(resolver)).toBe(service)
  })
})
