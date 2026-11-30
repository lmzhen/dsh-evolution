import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { createEvolutionRuntime } from '../src/runtime/runtime.ts'
import { registerEvolutionTools, type ToolDefinitionLike, type ToolRuntimeLike } from '../src/host/tools.ts'

class FakeTools implements ToolRuntimeLike {
  readonly definitions = new Map<string, ToolDefinitionLike>()
  register(definition: ToolDefinitionLike): () => void {
    this.definitions.set(definition.name, definition)
    return () => { this.definitions.delete(definition.name) }
  }
}

describe('host tool adapter', () => {
  it('registers every operation tool and executes one through the runtime', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    const tools = new FakeTools()
    const dispose = registerEvolutionTools(tools, runtime, 'full')
    expect(tools.definitions.has('evolution_skills_list')).toBe(true)
    expect(tools.definitions.has('evolution_merge_status')).toBe(true)
    expect(tools.definitions.has('evolution_curation_list')).toBe(true)
    expect(tools.definitions.has('evolution_activity_append')).toBe(false)
    expect(tools.definitions.has('evolution_usage_increment')).toBe(false)
    expect(runtime.operations.get('activity.append')).toBeDefined()
    expect(runtime.operations.get('usage.increment')).toBeDefined()
    expect(tools.definitions.get('evolution_skills_get')?.parameters).toMatchObject({ required: ['name'] })
    expect(tools.definitions.get('evolution_skills_list')?.output.schema).toMatchObject({ required: ['skills'] })
    for (const tool of runtime.operations.project().tools) {
      expect(tools.definitions.get(tool.name)?.parameters, tool.name).toBeDefined()
      expect((tools.definitions.get(tool.name)?.output.schema as Record<string, unknown>).properties, tool.name).toBeDefined()
    }
    const result = await tools.definitions.get('evolution_skills_list')!.execute({}, undefined)
    expect(result).toEqual({ skills: [] })
    const rendered = tools.definitions.get('evolution_skills_list')!.output.render({}, result)
    expect(rendered[0]?.text).toBe('{"skills":[]}')
    dispose()
    expect(tools.definitions.size).toBe(0)
    await runtime.dispose()
  })
})
