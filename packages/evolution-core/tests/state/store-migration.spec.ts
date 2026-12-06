// @tier fast
import { afterAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { mountStateStack } from '@deepseek-ai/dsh-evolution-test-support/state-stack'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import EvolutionState from '../../src/state/index.ts'
import * as StorePlugin from '../../src/state/store-plugin.ts'
import { migrateStateToV2, revertStateToLegacy } from '../../src/state/migrate.ts'
import { STATE_MIGRATION_MARKER } from '../../src/state/constants.ts'
import { writeStateStoreSnapshot } from '../../src/state/store.ts'

const previousDshHome = process.env.DSH_HOME
afterAll(() => {
  if (previousDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousDshHome
})

async function seedV1(evolution: string): Promise<void> {
  const ctx = await mountStateStack(evolution, { evolution: true })
  const io = ctx.evolutionIo.provider()
  await writeStateStoreSnapshot(io, join(evolution, 'state', 'store.json'), {
    review: { s1: { turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 } },
    pending: {
      p1: { id: 'p1', kind: 'memory', summary: 'pending', args: { a: 1 }, createdAt: '2026-01-01T00:00:00.000Z', status: 'pending' },
    },
    curator: { lastRunAt: 10, runCount: 1, lastSummary: 'seed', paused: false },
  })
  await io.writeText(join(evolution, 'state', STATE_MIGRATION_MARKER), JSON.stringify({ source: 'domain', target: 'store' }) + '\n')
}

describe('legacy v1 store → MVCC v2 promotion', () => {
  it('promotes a v1 marker+store on the next start and never registers a v1 provider', async () => {
    const root = await tempRoot('dsh-state-b6-auto-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    await seedV1(evolution)
    const ctx = await mountStateStack(evolution, { activationReady: false })
    await ctx.plugin(StorePlugin)
    expect(ctx.evolutionStateStorage.providerNames()).not.toContain('store')
    await ctx.plugin(EvolutionState, { provider: 'auto' })
    expect(await ctx.evolutionState.loadReviewState('s1')).toEqual({ turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
    expect((await ctx.evolutionState.listPending('pending')).map(row => row.id)).toEqual(['p1'])
    expect(await ctx.evolutionState.loadCuratorState()).toMatchObject({ lastSummary: 'seed' })
  })

  it('serves the promoted v2 bytes across a restart and does not fall back when the v1 marker is removed', async () => {
    const root = await tempRoot('dsh-state-auto-migration-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    await seedV1(evolution)
    const first = await mountStateStack(evolution, { activationReady: false })
    await first.plugin(StorePlugin)
    await first.plugin(EvolutionState, { provider: 'auto' })
    expect(await first.evolutionState.loadReviewState('s1')).toMatchObject({ lastTurn: 3 })
    const io = first.evolutionIo.provider()
    await io.remove(join(evolution, 'state', STATE_MIGRATION_MARKER))
    const restarted = await mountStateStack(evolution, { activationReady: false })
    await restarted.plugin(StorePlugin)
    await restarted.plugin(EvolutionState, { provider: 'auto' })
    expect(await restarted.evolutionState.loadReviewState('s1')).toMatchObject({ lastTurn: 3 })
  })
  it('revert names domain as the legacy authority and re-stage reads domain, not stale v1 bytes', async () => {
    const root = await tempRoot('dsh-state-revert-domain-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    const seeded = await mountStateStack(evolution, { evolution: true })
    await seeded.evolutionStateStorage.provider('domain').saveReviewState('domain-only', { turnsSinceMemory: 9, turnsSinceSkill: 9, lastTurn: 9 })
    await seedV1(evolution)
    const first = await mountStateStack(evolution, { activationReady: false })
    await first.plugin(StorePlugin)
    await first.plugin(EvolutionState, { provider: 'auto' })
    expect(await first.evolutionState.loadReviewState('s1')).toMatchObject({ lastTurn: 3 })
    const io = first.evolutionIo.provider()
    await revertStateToLegacy(first, { io, home: evolution })

    const restarted = await mountStateStack(evolution, { activationReady: false })
    await restarted.plugin(StorePlugin)
    await restarted.plugin(EvolutionState, { provider: 'auto' })
    // The legacy authority after an explicit revert is the domain; v1 bytes are residue.
    expect(await restarted.evolutionState.loadReviewState('domain-only')).toMatchObject({ lastTurn: 9 })
    expect(await restarted.evolutionState.loadReviewState('s1')).toBeNull()

    const staged = await migrateStateToV2(restarted, { io, home: evolution, stage: true })
    expect(staged.source).toBe('domain')
  })
})
