import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { DiscoveryService } from '../src/domains/discovery/index.ts'

function service(): { kernel: MemoryKernel; discovery: DiscoveryService } {
  const kernel = new MemoryKernel()
  return { kernel, discovery: new DiscoveryService(kernel, { now: () => 1_000, newId: () => 'd1' }) }
}

describe('DiscoveryService', () => {
  it('records a scan session, candidates and terminal state', async () => {
    const { kernel, discovery } = service()
    await kernel.bootstrap()
    const started = await discovery.start({ opId: 'start' })
    expect(started).toMatchObject({ id: 'd1', state: 'running', candidates: [] })
    const finished = await discovery.finish('d1', {
      state: 'succeeded',
      candidates: [{ key: 'k1', name: 'alpha', sessions: 3, score: 0.9 }],
    }, { opId: 'finish' })
    expect(finished).toMatchObject({ state: 'succeeded', candidates: [{ key: 'k1' }] })
    expect(await discovery.list()).toHaveLength(1)
    expect(await discovery.list('running')).toEqual([])
    await expect(discovery.finish('d1', { state: 'failed' }, { opId: 'finish-again' })).rejects.toThrow(/already succeeded/)
  })

  it('rejects duplicate candidates and missing sessions', async () => {
    const { kernel, discovery } = service()
    await kernel.bootstrap()
    await discovery.start({ opId: 'start' })
    await expect(discovery.finish('d1', {
      state: 'succeeded',
      candidates: [
        { key: 'k', name: 'a', sessions: 1 },
        { key: 'k', name: 'b', sessions: 1 },
      ],
    }, { opId: 'dup' })).rejects.toThrow(/duplicate discovery candidate/)
    await expect(discovery.get('../bad')).rejects.toThrow(/invalid discovery session id/)
  })
})
