import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { createEvolutionRuntime } from '../src/runtime/runtime.ts'

const files = [{ path: 'SKILL.md', text: '# Alpha\n' }]

describe('EvolutionRuntime', () => {
  it('bootstraps the store, registers one operation table and dispatches skill operations', async () => {
    const kernel = new MemoryKernel()
    const runtime = await createEvolutionRuntime(kernel, { now: () => 1_000 })
    expect((await kernel.head()).kind).toBe('ok')
    expect(await runtime.dispatch('skills.list', {})).toEqual({ skills: [] })

    await runtime.skills.create({ name: 'alpha', description: 'Alpha', files }, { opId: 'create' })
    expect(await runtime.dispatch('skills.list', {})).toEqual({
      skills: [{ name: 'alpha', description: 'Alpha', revision: 1, updatedAt: new Date(1_000).toISOString() }],
    })
    expect(await runtime.dispatch('skills.get', { name: 'alpha' })).toMatchObject({
      skill: { name: 'alpha', description: 'Alpha', revision: 1 },
    })
    const projection = runtime.operations.project()
    expect(projection.commands.map(command => command.operation)).toEqual(['skills.list', 'skills.get'])
    expect(projection.fallbacks.map(fallback => fallback.operation)).toEqual(['skills.list', 'skills.get'])
    await runtime.dispose()
    expect((await kernel.head()).kind).toBe('unavailable')
  })

  it('rejects unknown operations', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel())
    await expect(runtime.dispatch('skills.missing', {})).rejects.toThrow(/unknown operation/)
  })
})
