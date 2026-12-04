// @tier pre-tag
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import EvolutionStateStorageRegistry from '@deepseek-ai/dsh-evolution-core/state/storage'
import EvolutionState from '../../src/state/index.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { mountStateStack } from '@deepseek-ai/dsh-evolution-test-support/state-stack'
import { provideActivationReady } from '@deepseek-ai/dsh-evolution-test-support/activation'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { STATE_V2_MIGRATION_MARKER } from '../../src/state/constants.ts'

describe('evolution-state', () => {
  it('delegates to the mounted storage provider', async () => {
    const home = await tempRoot('dsh-state-')
    const ctx = await mountStateStack(home, { evolution: true })
    await ctx.evolutionState.saveReviewState('s1', { turnsSinceMemory: 3, turnsSinceSkill: 5, lastTurn: 9 })
    expect(await ctx.evolutionState.loadReviewState('s1')).toEqual({ turnsSinceMemory: 3, turnsSinceSkill: 5, lastTurn: 9 })
    await ctx.evolutionState.saveCuratorState({ lastRunAt: 1, runCount: 2, lastSummary: 'ok', paused: false })
    expect((await ctx.evolutionState.loadCuratorState())?.runCount).toBe(2)
    await ctx.evolutionState.savePending({ id: 'p1', kind: 'memory', summary: 'add', args: {}, createdAt: 'now', status: 'pending' })
    expect(await ctx.evolutionState.listPending()).toHaveLength(1)
  })

  it('R1b-01: persists pending review debt next to the counters', async () => {
    const home = await tempRoot('dsh-state-debt-')
    const ctx = await mountStateStack(home, { evolution: true })
    await ctx.evolutionState.saveReviewState('s-debt', {
      turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: 9, pendingDebt: { memory: true, skill: false },
    })
    expect(await ctx.evolutionState.loadReviewState('s-debt')).toEqual({
      turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: 9, pendingDebt: { memory: true, skill: false },
    })
  })

  it('S-07: a pinned provider typo fails at MOUNT when a provider is already registered', async () => {
    const home = await tempRoot('dsh-state-typo-')
    const ctx = await mountStateStack(home)
    // A provider IS registered (json), so the pinned-but-wrong name must fail
    // at start with the registry's precise message — not at the first state
    // access, far away from the config mistake.
    await expect(ctx.plugin(EvolutionState, { provider: 'jso' })).rejects.toThrow(/provider "jso" is not registered/)
  })

  it('S-07: stays lazy when no provider has registered yet (mount order not settled)', async () => {
    const ctx = new Context()
    await ctx.plugin(EvolutionStateStorageRegistry)
    provideActivationReady(ctx)
    // Empty registry: the constructor must NOT throw; the pinned name is
    // verified at the first state access instead.
    await ctx.plugin(EvolutionState, { provider: 'typo' })
    expect(() => ctx.evolutionState.loadReviewState('s1')).toThrow(/provider "typo" is not registered/)
  })

  it('G2b/2b.1: an UNPINNED row refuses at mount when two state providers are registered', async () => {
    const home = await tempRoot('dsh-state-ambiguous-')
    const ctx = await mountStateStack(home)
    // Measure-of-record: two media with no pin means the effective one is registration order, which
    // silently rebinds every state op to the second medium while the first medium's state stays written.
    const domain = ctx.evolutionStateStorage.provider('domain')
    ctx.evolutionStateStorage.registerProvider({ ...domain, name: 'json' })
    await expect(ctx.plugin(EvolutionState)).rejects.toThrow(/pins none/)
  })

  it('P2-5: a provider registered AFTER the row mounts is still refused without a pin', async () => {
    const home = await tempRoot('dsh-state-late-provider-')
    const ctx = await mountStateStack(home)
    await ctx.plugin(EvolutionState)
    const domain = ctx.evolutionStateStorage.provider('domain')
    ctx.evolutionStateStorage.registerProvider({ ...domain, name: 'json' })
    expect(() => ctx.evolutionState.loadReviewState('s1')).toThrow(/pins none/)
  })

  it('G2b/2b.1: one provider needs no pin, and a pin clears the refusal', async () => {
    const home = await tempRoot('dsh-state-uniform-')
    const ctx = await mountStateStack(home)
    // One provider, no pin: mounts.
    await ctx.plugin(EvolutionState)
    expect(ctx.evolutionState).toBeDefined()
    // Two providers WITH a pin: mounts too - the pin is the escape hatch the refusal names.
    const domain = ctx.evolutionStateStorage.provider('domain')
    ctx.evolutionStateStorage.registerProvider({ ...domain, name: 'json' })
    const pinnedCtx = await mountStateStack(await tempRoot('dsh-state-pinned-'))
    const pinnedDomain = pinnedCtx.evolutionStateStorage.provider('domain')
    pinnedCtx.evolutionStateStorage.registerProvider({ ...pinnedDomain, name: 'json' })
    await pinnedCtx.plugin(EvolutionState, { provider: 'domain' })
    expect(pinnedCtx.evolutionState).toBeDefined()
  })
})

it('B6: pinning v1 store after the v2 marker is a retired-provider error', async () => {
  const home = await tempRoot('dsh-state-retired-')
  const ctx = await mountStateStack(home)
  const base = ctx.evolutionStateStorage.provider('domain')
  ctx.evolutionStateStorage.registerProvider({ ...base, name: 'store' })
  await mkdir(join(home, 'state'), { recursive: true })
  await writeFile(join(home, 'state', STATE_V2_MIGRATION_MARKER), '{}')
  const previous = process.env.DSH_EVOLUTION_HOME
  process.env.DSH_EVOLUTION_HOME = home
  try {
    await expect(ctx.plugin(EvolutionState, { provider: 'store' })).rejects.toThrow(/retired/)
  } finally {
    if (previous === undefined) delete process.env.DSH_EVOLUTION_HOME
    else process.env.DSH_EVOLUTION_HOME = previous
  }
})
