// @tier fast
import { describe, expect, it } from 'vitest'
import {
  composeRestrictedPresetDefinition,
  type PresetDocumentLike,
  type PresetRegistryLike,
} from '../src/composition/restricted-preset.ts'
import { disposeRestrictedPreset, ensureRestrictedPreset, restrictedPresetState } from '../src/composition/ensure.ts'
import { MAINTAINER_PRESET_ID, REVIEWER_PRESET_ID, RESTRICTED_TOOLS_ROW_ID } from '../src/composition/preset-ids.ts'

const PARENT: PresetDocumentLike = {
  agentPreset: 'standard',
  content: [
    '- id: persona',
    "  name: '@deepseek-ai/dsh-persona'",
    '- id: tool-skill',
    "  name: '@deepseek-ai/dsh-tool-skill'",
    '  config:',
    '    catalogDescriptionMaxLength: 60',
    '',
  ].join('\n'),
}

function fakeRegistry() {
  let registers = 0
  let releases = 0
  let failRead = false
  let failRegister = false
  const registry: PresetRegistryLike = {
    async readDocument(id: string) {
      if (failRead) throw new Error('read-boom')
      if (id !== 'standard') throw new Error('not-found')
      return PARENT
    },
    async register() {
      registers += 1
      if (failRegister) throw new Error('register-boom')
      return async () => { releases += 1 }
    },
  }
  return {
    registry,
    stats: () => ({ registers, releases }),
    failRead: (value: boolean) => { failRead = value },
    failRegister: (value: boolean) => { failRegister = value },
  }
}

function fakeCtx(registry: PresetRegistryLike | undefined) {
  const cleanups: Array<() => void> = []
  return {
    ctx: {
      get: (name: string) => (name === 'agentPresets' ? registry : undefined),
      effect: (run: () => () => void) => { const dispose = run(); cleanups.push(dispose); return () => {} },
    },
    cleanups,
  }
}

describe('restricted preset definition (G2-S4)', () => {
  it('clones the parent rows and appends exactly one restrictor row at the END', () => {
    const definition = composeRestrictedPresetDefinition(PARENT, { kind: 'reviewer', parentPresetId: 'standard', allow: [' tool-skill ', 'tool-skill', ''] })
    expect(definition.id).toBe(REVIEWER_PRESET_ID)
    expect(definition.order).toBe(900)
    expect(definition.plugins).toHaveLength(3)
    expect(definition.plugins[0]).toEqual({ id: 'persona', name: '@deepseek-ai/dsh-persona' })
    expect(definition.plugins[1]).toMatchObject({ id: 'tool-skill', config: { catalogDescriptionMaxLength: 60 } })
    expect(definition.plugins[2]).toMatchObject({ id: RESTRICTED_TOOLS_ROW_ID, config: { allow: ['tool-skill'], presetId: REVIEWER_PRESET_ID } })
    expect((definition.plugins[2] as { name: string }).name).toContain('/dsh-evolution-core/restrictor')
  })

  it('uses the maintainer identity/order for the maintenance channel', () => {
    const definition = composeRestrictedPresetDefinition(PARENT, { kind: 'maintainer', parentPresetId: 'standard', allow: ['tool-skill'] })
    expect(definition.id).toBe(MAINTAINER_PRESET_ID)
    expect(definition.order).toBe(901)
  })

  it('fails loud with E-324 when the allow set is empty', () => {
    expect(() => composeRestrictedPresetDefinition(PARENT, { kind: 'reviewer', parentPresetId: 'standard', allow: ['  '] })).toThrow(/E-324/)
  })
})

describe('ensureRestrictedPreset lifecycle (G2-S5 skeleton)', () => {
  it('registers once, then hits for the same (parent, allow) key', async () => {
    const fake = fakeRegistry()
    const { ctx } = fakeCtx(fake.registry)
    const first = await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })
    const second = await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: [' tool-skill '] })
    expect(first).toMatchObject({ kind: 'ready', presetId: expect.stringMatching(/^evolution-reviewer-readonly-/) })
    expect(second).toMatchObject({ kind: 'ready' })
    expect(first.presetId).toBe(second.presetId)
    expect(fake.stats()).toEqual({ registers: 1, releases: 0 })
  })

  it('serializes different allow sets instead of joining the first inflight', async () => {
    let releaseFirst = (): void => {}
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const registered: Array<{ readonly plugins?: readonly { readonly id?: string; readonly config?: { readonly allow?: readonly string[] } }[] }> = []
    let registers = 0
    const registry: PresetRegistryLike = {
      async readDocument() { return PARENT },
      async register(definition) {
        registers += 1
        if (registers === 1) await firstGate
        registered.push(definition as { readonly plugins?: readonly { readonly id?: string; readonly config?: { readonly allow?: readonly string[] } }[] })
        return async () => {}
      },
    }
    const { ctx } = fakeCtx(registry)
    const first = ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })
    await Promise.resolve()
    const second = ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill', 'evolution_memory'] })
    releaseFirst()
    const [a, b] = await Promise.all([first, second])
    expect(a).toMatchObject({ kind: 'ready', allow: ['tool-skill'] })
    expect(b).toMatchObject({ kind: 'ready', allow: ['evolution_memory', 'tool-skill'] })
    expect(registers).toBe(2)
    expect(registered).toHaveLength(2)
    const restrictor = registered
      .map(definition => definition.plugins?.find((row) => row.id === RESTRICTED_TOOLS_ROW_ID))
      .find(row => row?.config?.allow?.includes('evolution_memory'))
    expect(restrictor?.config?.allow).toEqual(['evolution_memory', 'tool-skill'])
  })

  it('keeps registrations for different allow sets instead of replacing one', async () => {
    const fake = fakeRegistry()
    const { ctx } = fakeCtx(fake.registry)
    const first = await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })
    const second = await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill', 'evolution_memory'] })
    expect(fake.stats()).toEqual({ registers: 2, releases: 0 })
    expect(first.presetId).not.toBe(second.presetId)
    await disposeRestrictedPreset(ctx as never, 'reviewer')
    expect(fake.stats()).toEqual({ registers: 2, releases: 2 })
  })

  it('reports failed E-324 when readDocument or register fails, and stays retryable', async () => {
    const fake = fakeRegistry()
    const { ctx } = fakeCtx(fake.registry)
    fake.failRead(true)
    expect(await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })).toMatchObject({ kind: 'failed', code: 'E-324' })
    fake.failRead(false)
    fake.failRegister(true)
    expect(await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })).toMatchObject({ kind: 'failed', code: 'E-324' })
    fake.failRegister(false)
    expect(await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })).toMatchObject({ kind: 'ready' })
  })

  it('reports E-324 when the agentPresets service is missing', async () => {
    const { ctx } = fakeCtx(undefined)
    expect(await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })).toMatchObject({ kind: 'failed', code: 'E-324' })
  })

  it('gives two contexts distinct registration ids for the same allow set', async () => {
    const fake = fakeRegistry()
    const one = fakeCtx(fake.registry)
    const two = fakeCtx(fake.registry)
    const first = await ensureRestrictedPreset(one.ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })
    const second = await ensureRestrictedPreset(two.ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })
    expect(first.kind).toBe('ready')
    expect(second.kind).toBe('ready')
    expect(first.presetId).not.toBe(second.presetId)
    expect(fake.stats()).toEqual({ registers: 2, releases: 0 })
  })

  it('disposes the registration and exposes the current state', async () => {
    const fake = fakeRegistry()
    const { ctx } = fakeCtx(fake.registry)
    await ensureRestrictedPreset(ctx as never, { kind: 'reviewer', parentPresetId: 'standard', allow: ['tool-skill'] })
    expect(restrictedPresetState(ctx as never, 'reviewer')).toMatchObject({ kind: 'ready' })
    await disposeRestrictedPreset(ctx as never, 'reviewer')
    expect(fake.stats().releases).toBe(1)
    expect(restrictedPresetState(ctx as never, 'reviewer')).toBeUndefined()
  })
})
