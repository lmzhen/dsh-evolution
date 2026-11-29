import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { createEvolutionRuntime } from '../src/runtime/runtime.ts'
import { registerEvolutionRoutes, type RouteRegistrationLike, type RouteRuntimeLike } from '../src/host/routes.ts'

class FakeRoutes implements RouteRuntimeLike {
  readonly registered = new Map<string, RouteRegistrationLike['handler']>()
  register(route: RouteRegistrationLike): () => void {
    const key = `${route.method} ${route.path}`
    this.registered.set(key, route.handler)
    return () => { this.registered.delete(key) }
  }
}

describe('host route adapter', () => {
  it('registers operation routes and dispatches a GET request', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    await runtime.skills.create({ name: 'alpha', description: 'Alpha', files: [{ path: 'SKILL.md', text: '# Alpha\n' }] }, { opId: 'create' })
    const routes = new FakeRoutes()
    const dispose = await registerEvolutionRoutes(routes, runtime)
    const list = routes.registered.get('GET /skills')!
    expect(await list({ method: 'GET', path: '/skills' })).toMatchObject({ skills: [{ name: 'alpha' }] })
    const get = routes.registered.get('GET /skills/get')!
    expect(await get({ method: 'GET', path: '/skills/get', query: { name: 'alpha' } })).toMatchObject({
      skill: { name: 'alpha' },
    })
    const create = routes.registered.get('POST /skills/create')!
    expect(await create({
      method: 'POST',
      path: '/skills/create',
      body: { name: 'beta', description: 'Beta', files: [{ path: 'SKILL.md', text: '# Beta\n' }], opId: 'create-beta' },
    })).toMatchObject({ skill: { name: 'beta' } })
    expect(await list({ method: 'GET', path: '/skills' })).toMatchObject({ skills: [{ name: 'alpha' }, { name: 'beta' }] })
    await dispose()
    expect(routes.registered.size).toBe(0)
    await runtime.dispose()
  })
})
