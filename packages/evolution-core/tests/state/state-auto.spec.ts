// @tier fast
import { afterAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { mountStateStack } from '@deepseek-ai/dsh-evolution-test-support/state-stack'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import EvolutionState from '../../src/state/index.ts'
import * as StorePlugin from '../../src/state/store-plugin.ts'
import { STATE_MIGRATION_MARKER, STATE_V2_MIGRATION_MARKER } from '../../src/state/constants.ts'
import { writeStateStoreSnapshot } from '../../src/state/store.ts'

const previousDshHome = process.env.DSH_HOME
afterAll(() => {
  if (previousDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousDshHome
})

describe('state provider auto (v1 retired)', () => {
  it('uses domain before the v2 marker', async () => {
    const root = await tempRoot('dsh-state-auto-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution, { activationReady: false })
    await ctx.plugin(StorePlugin)
    await ctx.plugin(EvolutionState, { provider: 'auto' })
    const domain = ctx.evolutionStateStorage.provider('domain')
    await domain.saveCuratorState({ lastRunAt: 1, runCount: 2, lastSummary: 'on-domain', paused: false })
    expect(await ctx.evolutionState.loadCuratorState()).toMatchObject({ lastSummary: 'on-domain' })
  })

  it('refuses a v2 activation that appears while the host is running', async () => {
    const root = await tempRoot('dsh-state-auto-late-v2-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution, { activationReady: false })
    await ctx.plugin(StorePlugin)
    await ctx.plugin(EvolutionState, { provider: 'auto' })
    await ctx.evolutionIo.provider().writeText(join(evolution, 'state', STATE_V2_MIGRATION_MARKER), JSON.stringify({ target: 'store-v2' }) + '\n')
    expect(() => ctx.evolutionState.loadCuratorState()).toThrow(/restart the host/)
  })

  it('refuses a legacy v1 store that no row promoted instead of serving domain over it', async () => {
    const root = await tempRoot('dsh-state-v1-unpromoted-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution)
    const io = ctx.evolutionIo.provider()
    await writeStateStoreSnapshot(io, join(evolution, 'state', 'store.json'), { review: {}, curator: null, pending: {} })
    await io.writeText(join(evolution, 'state', STATE_MIGRATION_MARKER), JSON.stringify({ target: 'store' }))
    await ctx.plugin(EvolutionState, { provider: 'auto' })
    expect(() => ctx.evolutionState.loadCuratorState()).toThrow(/legacy v1 store is present but not promoted/)
  })

  it('refuses the retired v1 store pin', async () => {
    const root = await tempRoot('dsh-state-pin-store-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution)
    await expect(ctx.plugin(EvolutionState, { provider: 'store' })).rejects.toThrow(/provider "store" \(v1\) is retired/)
  })
})
