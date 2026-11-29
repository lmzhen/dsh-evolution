import { describe, expect, it } from 'vitest'
import { OperationRegistry, defineOperation } from '../src/surface/registry.ts'
import { CommandRouter } from '../src/surface/command-router.ts'

interface Ctx { readonly ok: true }

const registry = new OperationRegistry<Ctx>()
  .register(defineOperation<Ctx, Record<string, never>, string>({
    id: 'demo.list',
    titleKey: 'demo.list.title',
    surfaces: { command: { name: '/evo list' } },
    async run() { return 'list' },
  }))
  .register(defineOperation<Ctx, { name: string }, string>({
    id: 'demo.get',
    titleKey: 'demo.get.title',
    surfaces: { command: { name: '/evo get' } },
    parseCommand(args) {
      const name = args[0]
      if (name === undefined || args.length !== 1) throw new Error('usage')
      return { name }
    },
    async run(_ctx, input) { return `get:${input.name}` },
  }))

describe('CommandRouter', () => {
  it('maps a platform command group plus rawInput to the owning operation', async () => {
    const calls: Array<{ operation: string; input: unknown }> = []
    const router = new CommandRouter(registry, async (operation, input) => {
      calls.push({ operation, input })
      return `${operation}:ok`
    })
    expect(await router.dispatch('evo', 'list')).toEqual({ operation: 'demo.list', result: 'demo.list:ok' })
    expect(await router.dispatch('evo', 'get alpha')).toEqual({ operation: 'demo.get', result: 'demo.get:ok' })
    expect(calls).toEqual([
      { operation: 'demo.list', input: {} },
      { operation: 'demo.get', input: { name: 'alpha' } },
    ])
  })

  it('rejects unknown groups/subcommands and extra arguments', async () => {
    const router = new CommandRouter(registry, async () => undefined)
    await expect(router.dispatch('missing', 'list')).rejects.toThrow(/unknown command group/)
    await expect(router.dispatch('evo', 'missing')).rejects.toThrow(/unknown subcommand/)
    await expect(router.dispatch('evo', 'list extra')).rejects.toThrow(/takes no arguments/)
  })
})
