import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { createEvolutionRuntime } from '../src/runtime/runtime.ts'
import { buildClientViewModel } from '../src/client/view-model.ts'

describe('client view model', () => {
  it('projects operation UI descriptors into sorted panels', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel())
    const view = buildClientViewModel(runtime)
    expect(view.version).toBe(1)
    expect(Object.keys(view.panels)).toEqual(expect.arrayContaining(['skills', 'merge', 'curation']))
    expect(view.panels.skills?.map(action => action.action)).toEqual(['create', 'get', 'list', 'undo', 'update'])
    expect(view.panels.skills?.[0]).toMatchObject({ operation: 'skills.create', labelKey: 'skills.create.label' })
    await runtime.dispose()
  })
})
