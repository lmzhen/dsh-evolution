import { describe, expect, it } from 'vitest'
import { MemoryFs, type FencePort } from '../src/kernel/index.ts'
import { createFileEvolutionRuntime } from '../src/runtime/runtime.ts'

const noFence: FencePort = { run: async body => await body() }

describe('file-backed runtime', () => {
  it('composes FileKernel + domains and survives reopen', async () => {
    const fs = new MemoryFs()
    const first = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 1_000 })
    await first.skills.create({ name: 'alpha', description: 'Alpha', files: [{ path: 'SKILL.md', text: '# Alpha\n' }] }, { opId: 'create' })
    expect(await first.dispatch('skills.list', {})).toMatchObject({ skills: [{ name: 'alpha' }] })
    await first.dispose()

    const second = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 2_000 })
    expect(await second.dispatch('skills.list', {})).toMatchObject({ skills: [{ name: 'alpha' }] })
    await second.dispose()
  })
})
