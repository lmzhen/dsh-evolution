import { normalize } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MemoryFs } from '../src/kernel/index.ts'
import { mountEvolution, type HostContextLike } from '../src/host/platform-plugin.ts'

function fakeContext(): { ctx: HostContextLike; registrations: { commands: number; tools: number; routes: number }; routes: unknown[] } {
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
  return { ctx, registrations: { get commands() { return commands.length }, get tools() { return tools.length }, get routes() { return routes.length } }, routes }
}

describe('platform host plugin', () => {
  it('mounts the runtime and registers command/tool/route surfaces', async () => {
    const { ctx, registrations, routes } = fakeContext()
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
    expect(registrations.tools).toBeGreaterThan(10)
    expect(registrations.routes).toBeGreaterThan(5)
    expect(routes.every(route => String((route as { path?: unknown }).path).startsWith('/api/dsh-evolution/'))).toBe(true)
    expect((await fs.list(normalize('/profile/dsh-evolution'))).length).toBeGreaterThan(0)
    expect((await host.runtime.skills.list())).toEqual([])
    expect(typeof disposer).toBe('function')
    await expect(mountEvolution(withEffect, { fs: new MemoryFs(), lock: async (_path, body) => await body() }))
      .rejects.toThrow(/already mounted/)
    await disposer!()
  })

  it('fails loud when a required platform service is absent', async () => {
    const { ctx } = fakeContext()
    const broken: HostContextLike = { ...ctx, get: name => name === 'commands' ? undefined : ctx.get(name) }
    await expect(mountEvolution(broken, { fs: new MemoryFs(), lock: async (_path, body) => await body() }))
      .rejects.toThrow(/commands service is not mounted/)
  })
})
