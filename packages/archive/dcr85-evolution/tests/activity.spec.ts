import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { ActivityService } from '../src/domains/activity/index.ts'

describe('ActivityService', () => {
  it('appends events and lists newest-first with kind/limit filters', async () => {
    const kernel = new MemoryKernel()
    await kernel.bootstrap()
    let tick = 0
    const activity = new ActivityService(kernel, { now: () => (tick += 1_000), newId: () => `e${tick}` })
    await activity.append({ kind: 'merge', message: 'started' }, { opId: 'a' })
    await activity.append({ kind: 'skill', message: 'created', data: { name: 'alpha' } }, { opId: 'b' })
    const events = await activity.list()
    expect(events.map(event => event.kind)).toEqual(['skill', 'merge'])
    expect(events[0]?.data).toEqual({ name: 'alpha' })
    expect(await activity.list({ kind: 'merge' })).toHaveLength(1)
    expect(await activity.list({ limit: 1 })).toHaveLength(1)
    await expect(activity.list({ limit: 0 })).rejects.toThrow(/positive integer/)
  })
})
