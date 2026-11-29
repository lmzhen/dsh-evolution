import { describe, expect, it } from 'vitest'
import { MemoryFs, type FencePort } from '../src/kernel/index.ts'
import { startEvolutionHost } from '../src/host/start.ts'
import type { CommandRuntimeLike } from '../src/host/commands.ts'
import type { ToolDefinitionLike, ToolRuntimeLike } from '../src/host/tools.ts'
import type { RouteRegistrationLike, RouteRuntimeLike } from '../src/host/routes.ts'

const noFence: FencePort = { run: async body => await body() }

class FakeCommands implements CommandRuntimeLike {
  definition: unknown
  register(definition: Parameters<CommandRuntimeLike['register']>[0]): () => void {
    this.definition = definition
    return () => { this.definition = undefined }
  }
}
class FakeTools implements ToolRuntimeLike {
  readonly definitions = new Map<string, ToolDefinitionLike>()
  register(definition: ToolDefinitionLike): () => void {
    this.definitions.set(definition.name, definition)
    return () => { this.definitions.delete(definition.name) }
  }
}
class FakeRoutes implements RouteRuntimeLike {
  readonly routes = new Map<string, RouteRegistrationLike>()
  register(route: RouteRegistrationLike): () => void {
    const key = `${route.method} ${route.path}`
    this.routes.set(key, route)
    return () => { this.routes.delete(key) }
  }
}

describe('startEvolutionHost', () => {
  it('composes runtime plus command/tool/route registration and disposes all', async () => {
    const fs = new MemoryFs()
    const commands = new FakeCommands()
    const tools = new FakeTools()
    const routes = new FakeRoutes()
    const host = await startEvolutionHost({ fs, fence: noFence, commands, tools, routes }, '/home/evolution', { now: () => 1_000 })
    expect(commands.definition).toBeDefined()
    expect(tools.definitions.size).toBeGreaterThan(0)
    expect(routes.routes.size).toBeGreaterThan(0)
    expect(await host.runtime.dispatch('skills.list', {})).toEqual({ skills: [] })
    await host.dispose()
    expect(commands.definition).toBeUndefined()
    expect(tools.definitions.size).toBe(0)
    expect(routes.routes.size).toBe(0)
    expect((await host.runtime.kernel.head()).kind).toBe('unavailable')
  })
})
