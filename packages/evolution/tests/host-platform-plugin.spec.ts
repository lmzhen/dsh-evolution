import { describe, expect, it } from 'vitest'
import { MemoryFs } from '../src/kernel/index.ts'
import { mountEvolution, type HostContextLike } from '../src/host/platform-plugin.ts'

function fakeContext(): { ctx: HostContextLike; registrations: { commands: number; tools: number; routes: number }; disposed: () => boolean } {
  const fs = new MemoryFs()
  const commands: unknown[] = []
  const tools: unknown[] = []
  const routes: unknown[] = []
  let disposed = false
  const ctx: HostContextLike = {
    get(name) {
      if (name === 'fs') {
        return {
          resolve: async (path: string) => path,
          readText: async (path: string) => await fs.readText(path),
          writeText: async (path: string, text: string) => { await fs.writeTextAtomic(path, text) },
          listDir: async (path: string) => (await fs.list(path)).map(name => ({ name })),
          deleteFile: async (path: string) => { await fs.remove(path) },
          stat: async (path: string) => await fs.exists(path) ? {} : undefined,
        }
      }
      if (name === 'commands') return { register: (definition: unknown) => { commands.push(definition); return () => undefined } }
      if (name === 'tools') return { register: (definition: unknown) => { tools.push(definition); return () => undefined } }
      if (name === 'connection') return { fetch: { register: (route: unknown) => { routes.push(route); return () => undefined } } }
      if (name === 'profileContext') return { home: '/profile' }
      return undefined
    },
    effect(dispose) { void dispose; return undefined },
  }
  return { ctx, registrations: { get commands() { return commands.length }, get tools() { return tools.length }, get routes() { return routes.length } }, disposed: () => disposed }
}

describe('platform host plugin', () => {
  it('mounts the runtime and registers command/tool/route surfaces', async () => {
    const { ctx, registrations } = fakeContext()
    const tables = new Map<string, Map<string, unknown>>()
    const domain = {
      table(name: string) {
        const store = tables.get(name) ?? new Map<string, unknown>()
        tables.set(name, store)
        return {
          get: (key: string) => store.get(key),
          put: async (key: string, value: unknown) => { store.set(key, value) },
          keys: () => store.keys(),
          delete: async (key: string) => store.delete(key),
        }
      },
      close: async () => undefined,
    }
    let disposer: (() => Promise<void>) | undefined
    const withEffect = {
      ...ctx,
      effect(dispose: () => void | Promise<void>) {
        const result = dispose()
        if (typeof result === 'function') disposer = result as () => Promise<void>
      },
    }
    const host = await mountEvolution(withEffect, {
      root: '/profile/evolution',
      domain,
      lock: async (_path, body) => await body(),
    })
    expect(registrations.commands).toBe(1)
    expect(registrations.tools).toBeGreaterThan(10)
    expect(registrations.routes).toBeGreaterThan(5)
    expect((await host.runtime.skills.list())).toEqual([])
    expect(typeof disposer).toBe('function')
    await disposer!()
  })
})
