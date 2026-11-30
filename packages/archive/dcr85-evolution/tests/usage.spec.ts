import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { UsageService } from '../src/domains/usage/index.ts'

describe('UsageService', () => {
  it('increments counters with preserved scores and rejects invalid values', async () => {
    const kernel = new MemoryKernel()
    await kernel.bootstrap()
    const usage = new UsageService(kernel, { now: () => 1_000 })
    expect(await usage.increment('merge', 2, { opId: 'inc' })).toMatchObject({ key: 'merge', count: 2 })
    await usage.setScore('merge', 0.75, { opId: 'score' })
    expect(await usage.increment('merge', 3, { opId: 'inc-2' })).toMatchObject({ count: 5, score: 0.75 })
    expect(await usage.list()).toHaveLength(1)
    await expect(usage.increment('merge', -6, { opId: 'negative' })).rejects.toThrow(/negative/)
    await expect(usage.setScore('merge', 1.5, { opId: 'bad-score' })).rejects.toThrow(/between 0 and 1/)
  })
})
