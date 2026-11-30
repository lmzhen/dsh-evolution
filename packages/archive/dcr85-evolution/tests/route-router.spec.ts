import { describe, expect, it } from 'vitest'
import { OperationRegistry, defineOperation } from '../src/surface/registry.ts'
import { RouteRouter } from '../src/surface/route-router.ts'

interface Ctx { readonly ok: true }

const registry = new OperationRegistry<Ctx>()
  .register(defineOperation<Ctx, Record<string, never>, string>({
    id: 'demo.list',
    titleKey: 'demo.list.title',
    surfaces: { route: { method: 'GET', path: '/demo' } },
    async run() { return 'list' },
  }))
  .register(defineOperation<Ctx, { name: string }, string>({
    id: 'demo.get',
    titleKey: 'demo.get.title',
    surfaces: { route: { method: 'GET', path: '/demo/get' } },
    parseRoute(request) {
      const name = request.query?.name
      if (name === undefined) throw new Error('name is required')
      return { name }
    },
    async run(_ctx, input) { return `get:${input.name}` },
  }))

describe('RouteRouter', () => {
  it('routes exact method/path and parses query input', async () => {
    const router = new RouteRouter(registry, async (operation) => operation)
    expect(await router.dispatch({ method: 'GET', path: '/demo' })).toMatchObject({ operation: 'demo.list' })
    expect(await router.dispatch({ method: 'GET', path: '/demo/get', query: { name: 'alpha' } })).toMatchObject({
      operation: 'demo.get',
      result: 'demo.get',
    })
  })

  it('rejects unknown routes and unexpected query/body', async () => {
    const router = new RouteRouter(registry, async () => undefined)
    await expect(router.dispatch({ method: 'POST', path: '/demo' })).rejects.toThrow(/unknown route/)
    await expect(router.dispatch({ method: 'GET', path: '/demo', query: { x: '1' } })).rejects.toThrow(/takes no query\/body/)
  })
})
