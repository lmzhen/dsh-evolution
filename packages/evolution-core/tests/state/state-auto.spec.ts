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

describe('state provider auto', () => {
  it('uses domain before the migration marker and store after it', async () => {
    const root = await tempRoot('dsh-state-auto-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution, { activationReady: false })
    await ctx.plugin(StorePlugin)
    await ctx.plugin(EvolutionState, { provider: 'auto' })
    const domain = ctx.evolutionStateStorage.provider('domain')
    await domain.saveCuratorState({ lastRunAt: 1, runCount: 2, lastSummary: 'on-domain', paused: false })
    expect(await ctx.evolutionState.loadCuratorState()).toMatchObject({ lastSummary: 'on-domain' })
    // The marker is the explicit switch; a non-empty store image is required, so
    // a half-migration cannot silently serve an empty authority.
    await writeStateStoreSnapshot(ctx.evolutionIo.provider(), join(evolution, 'state', 'store.json'), { review: {}, curator: null, pending: {} })
    await ctx.evolutionIo.provider().writeText(join(evolution, 'state', STATE_MIGRATION_MARKER), JSON.stringify({ target: 'store' }))
    expect(await ctx.evolutionState.loadCuratorState()).toBeNull()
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

  it('mounts before the store provider and validates on the first operation', async () => {
    const root = await tempRoot('dsh-state-auto-order-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution, { activationReady: false })
    await writeStateStoreSnapshot(ctx.evolutionIo.provider(), join(evolution, 'state', 'store.json'), { review: {}, curator: null, pending: {} })
    await ctx.evolutionIo.provider().writeText(join(evolution, 'state', STATE_MIGRATION_MARKER), JSON.stringify({ target: 'store' }))
    // The state row mounts before the store provider row; it must not throw here.
    await ctx.plugin(EvolutionState, { provider: 'auto' })
    await ctx.plugin(StorePlugin)
    expect(await ctx.evolutionState.loadCuratorState()).toBeNull()
  })

  it('refuses an explicit store pin without the migration marker', async () => {
    const root = await tempRoot('dsh-state-pin-store-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution, { activationReady: false })
    await ctx.plugin(StorePlugin)
    await expect(ctx.plugin(EvolutionState, { provider: 'store' })).rejects.toThrow(/migration marker is missing/)
  })

  it('quarantines a marker whose store has a corrupt nested record', async () => {
    const root = await tempRoot('dsh-state-marker-depth-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution, { activationReady: false })
    await ctx.evolutionIo.provider().writeText(join(evolution, 'state', 'store.json'), JSON.stringify({ version: 1, review: { s1: {} }, pending: {}, curator: null }))
    await ctx.evolutionIo.provider().writeText(join(evolution, 'state', STATE_MIGRATION_MARKER), JSON.stringify({ target: 'store' }))
    // C5-04: one bad row no longer makes the whole store unreadable; it is
    // quarantined and preserved across the next write.
    await ctx.plugin(StorePlugin)
    await ctx.plugin(EvolutionState, { provider: 'auto' })
    expect(await ctx.evolutionState.loadReviewState('s1')).toBeNull()
    expect(await ctx.evolutionState.loadCuratorState()).toBeNull()
  })

  it('fails loud when the marker exists but the store is missing', async () => {
    const root = await tempRoot('dsh-state-auto-half-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const ctx = await mountStateStack(evolution, { activationReady: false })
    await ctx.plugin(StorePlugin)
    await ctx.plugin(EvolutionState, { provider: 'auto' })
    await ctx.evolutionIo.provider().writeText(join(evolution, 'state', STATE_MIGRATION_MARKER), JSON.stringify({ target: 'store' }))
    expect(() => ctx.evolutionState.loadCuratorState()).toThrow(/unreadable|missing|invalid/)
    await ctx.evolutionIo.provider().writeText(join(evolution, 'state', 'store.json'), '   \n')
    expect(() => ctx.evolutionState.loadCuratorState()).toThrow(/unreadable|invalid/)
  })
})
