import { describe, expect, it } from 'vitest'
import { OperationRegistry, defineOperation } from '../src/surface/registry.ts'

interface Context { readonly user: string }

const list = defineOperation<Context, Record<string, never>, string[]>({
  id: 'skills.list',
  titleKey: 'skills.list.title',
  surfaces: {
    command: { name: '/evolution skills list', fallback: true },
    tool: { name: 'evolution_skills_list', group: 'core' },
    route: { method: 'GET', path: '/skills' },
    ui: { panel: 'skills', action: 'list', labelKey: 'skills.list.label' },
  },
  async run() { return [] },
})

const get = defineOperation<Context, { name: string }, string | undefined>({
  id: 'skills.get',
  titleKey: 'skills.get.title',
  surfaces: {
    command: { name: '/evolution skills show' },
    route: { method: 'GET', path: '/skills/get' },
    ui: { panel: 'skills', action: 'get', labelKey: 'skills.get.label' },
  },
  async run(_ctx, input) { return input.name },
})

describe('OperationRegistry', () => {
  it('registers operations and projects one surface table', () => {
    const registry = new OperationRegistry<Context>().register(list).register(get)
    expect(registry.list().map(op => op.id)).toEqual(['skills.get', 'skills.list'])
    const projection = registry.project()
    expect(projection.commands.map(command => command.operation)).toEqual(['skills.list', 'skills.get'])
    expect(projection.tools).toEqual([{ name: 'evolution_skills_list', group: 'core', operation: 'skills.list' }])
    expect(projection.routes).toEqual([
      { method: 'GET', path: '/skills', operation: 'skills.list' },
      { method: 'GET', path: '/skills/get', operation: 'skills.get' },
    ])
    expect(projection.fallbacks).toEqual([{ operation: 'skills.list', command: '/evolution skills list' }])
  })

  it('rejects duplicate ids and duplicate surface names', () => {
    const registry = new OperationRegistry<Context>().register(list)
    expect(() => registry.register(list)).toThrow(/duplicate operation id/)
    expect(() => registry.register(defineOperation<Context, never, never>({
      id: 'skills.other',
      titleKey: 'skills.other.title',
      surfaces: { command: { name: '/evolution skills list' } },
      async run() { throw new Error('unused') },
    }))).toThrow(/duplicate command/)
    expect(() => registry.register(defineOperation<Context, never, never>({
      id: 'skills.route',
      titleKey: 'skills.route.title',
      surfaces: { route: { method: 'GET', path: '/skills' } },
      async run() { throw new Error('unused') },
    }))).toThrow(/duplicate route/)
  })

  it('rejects operations without a surface or with invalid names', () => {
    expect(() => new OperationRegistry<Context>().register(defineOperation<Context, never, never>({
      id: 'skills.empty',
      titleKey: 'skills.empty.title',
      surfaces: {},
      async run() { throw new Error('unused') },
    }))).toThrow(/has no surface/)
    expect(() => new OperationRegistry<Context>().register(defineOperation<Context, never, never>({
      id: 'Skills.Bad',
      titleKey: 'skills.bad.title',
      surfaces: { command: { name: '/evolution bad' } },
      async run() { throw new Error('unused') },
    }))).toThrow(/invalid operation id/)
    expect(() => new OperationRegistry<Context>().register(defineOperation<Context, never, never>({
      id: 'skills.bad',
      titleKey: 'skills.bad.title',
      surfaces: { tool: { name: 'Bad Tool', group: 'core' } },
      async run() { throw new Error('unused') },
    }))).toThrow(/invalid tool name/)
  })
})
