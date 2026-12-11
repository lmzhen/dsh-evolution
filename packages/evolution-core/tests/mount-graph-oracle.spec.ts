// @tier ci-only
import { describe, expect, it } from 'vitest'
import { mountGraph } from '@deepseek-ai/dsh-evolution-test-support/mount-graph'
import type { Context } from '@deepseek-ai/cordis'

describe('C4 mountGraph sibling-fiber oracle', () => {
  it('makes a sibling provider visible to an injecting consumer', async () => {
    let seen: unknown
    const graph = await mountGraph({
      providers: [{ capability: 'demoService', value: { id: 'sibling' } }],
      consumer: { inject: ['demoService'], apply: (ctx: Context) => { seen = (ctx as unknown as { demoService: unknown }).demoService } },
    })
    expect(seen).toEqual({ id: 'sibling' })
    expect(graph.values.demoService).toEqual({ id: 'sibling' })
    await graph.dispose()
  })

  it('keeps an optional capability absent and readable only through get', async () => {
    let seen: unknown = 'unset'
    const graph = await mountGraph({
      providers: [],
      optional: { optionalService: 'absent' },
      consumer: { apply: (ctx: Context) => { seen = ctx.get('optionalService') } },
    })
    expect(seen).toBeUndefined()
    expect(graph.consumerError).toBeUndefined()
    await graph.dispose()
  })

  it('mounts a late provider after the consumer and exposes it to get', async () => {
    const graph = await mountGraph({
      activation: 'after-consumer',
      providers: [{ capability: 'lateService', value: { late: true } }],
      optional: { lateService: 'late' },
      consumer: { apply: () => {} },
    })
    expect(graph.root.get('lateService')).toEqual({ late: true })
    await graph.dispose()
  })

  it('re-runs an effect scope when its required provider is replaced', async () => {
    let applies = 0
    let disposals = 0
    const graph = await mountGraph({
      providers: [{ capability: 'replaceableService', value: { id: 1 } }],
      consumer: {
        inject: ['replaceableService'],
        apply: (ctx: Context) => {
          applies += 1
          ctx.effect(() => {
            void ctx.get('replaceableService')
            return () => { disposals += 1 }
          })
        },
      },
    })
    expect(applies).toBe(1)
    await graph.replace('replaceableService', { id: 2 })
    expect(applies).toBe(2)
    expect(disposals).toBe(1)
    await graph.replace('replaceableService', { id: 3 })
    expect(applies).toBe(3)
    expect(disposals).toBe(2)
    await graph.dispose()
    expect(disposals).toBe(3)
  })

  it('surfaces a consumer property-read error instead of hiding it', async () => {
    const graph = await mountGraph({
      providers: [],
      consumer: { apply: (ctx: Context) => { void (ctx as unknown as { missingService: unknown }).missingService } },
    })
    expect(graph.consumerError).toBeInstanceOf(Error)
    expect(String((graph.consumerError as Error).message)).toContain('missingService')
    await graph.dispose()
  })
})
