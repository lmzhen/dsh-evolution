import { normalize } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MemoryFs } from '../src/kernel/index.ts'
import { mountEvolution, type HostContextLike } from '../src/host/platform-plugin.ts'

function fakeContext(): { ctx: HostContextLike; registrations: { commands: number; tools: number; routes: number }; routes: unknown[]; commands: unknown[]; tools: unknown[] } {
  const commands: unknown[] = []
  const tools: unknown[] = []
  const routes: unknown[] = []
  const ctx: HostContextLike = {
    get(name) {
      if (name === 'commands') return { register: (definition: unknown) => { commands.push(definition); return () => undefined } }
      if (name === 'tools') return { register: (definition: unknown) => { tools.push(definition); return () => undefined } }
      if (name === 'connection') return { fetch: { register: (route: unknown) => { routes.push(route); return () => undefined } } }
      if (name === 'profileContext') return { home: '/profile' }
      return undefined
    },
    effect() { return undefined },
  }
  return { ctx, registrations: { get commands() { return commands.length }, get tools() { return tools.length }, get routes() { return routes.length } }, routes, commands, tools }
}

describe('platform host plugin', () => {
  it('mounts the runtime and registers command/tool/route surfaces', async () => {
    const { ctx, registrations, routes, commands, tools } = fakeContext()
    const fs = new MemoryFs()
    let disposer: (() => Promise<void>) | undefined
    const withEffect = {
      ...ctx,
      effect(dispose: () => void | Promise<void>) {
        const result = dispose()
        if (typeof result === 'function') disposer = result as () => Promise<void>
      },
    }
    const host = await mountEvolution(withEffect, {
      fs,
      lock: async (_path, body) => await body(),
    })
    expect(registrations.commands).toBe(1)
    expect(registrations.tools).toBe(7)
    expect(registrations.routes).toBeGreaterThan(5)
    expect(routes.every(route => String((route as { path?: unknown }).path).startsWith('/api/dsh-evolution/'))).toBe(true)
    expect((await fs.list(normalize('/profile/dsh-evolution'))).length).toBeGreaterThan(0)
    expect((await host.runtime.skills.list())).toEqual([])
    const command = commands[0] as { name: string; handler(input: { rawInput: string }): Promise<{ kind: string }> }
    expect(command.name).toBe('evolution')
    expect((await command.handler({ rawInput: 'skills list' })).kind).toBe('success')
    const tool = tools.find(item => (item as { name?: string }).name === 'evolution_skills_list') as {
      execute(args: unknown): Promise<unknown>
    }
    expect(await tool.execute({})).toEqual({ skills: [] })
    expect(typeof disposer).toBe('function')
    await expect(mountEvolution(withEffect, { fs: new MemoryFs(), lock: async (_path, body) => await body() }))
      .rejects.toThrow(/already mounted/)
    await disposer!()
  })

  it('filters registered tools by surface mode', async () => {
    const cases = [
      { mode: 'core' as const, expected: 7 },
      { mode: 'full' as const, expected: 22 },
      { mode: 'read-only' as const, expected: 10 },
      { mode: 'off' as const, expected: 0 },
      { mode: 'custom' as const, groups: { core: true, discovery: true }, expected: 10 },
    ]
    for (const item of cases) {
      const { ctx, tools } = fakeContext()
      const host = await mountEvolution(ctx, {
        fs: new MemoryFs(),
        surface: item.mode,
        ...('groups' in item ? { groups: item.groups } : {}),
        lock: async (_path, body) => await body(),
      })
      expect(tools.length).toBe(item.expected)
      await host.dispose()
    }
  })

  it('fails loud when a required platform service is absent', async () => {
    const { ctx } = fakeContext()
    const broken: HostContextLike = { ...ctx, get: name => name === 'commands' ? undefined : ctx.get(name) }
    await expect(mountEvolution(broken, { fs: new MemoryFs(), lock: async (_path, body) => await body() }))
      .rejects.toThrow(/commands service is not mounted/)
  })
})
