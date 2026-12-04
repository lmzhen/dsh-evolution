// @tier fast
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { mountStateStack } from '@deepseek-ai/dsh-evolution-test-support/state-stack'
import { provideActivationReady } from '@deepseek-ai/dsh-evolution-test-support/activation'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import EvolutionState from '../../src/state/index.ts'
import * as StorePlugin from '../../src/state/store-plugin.ts'
import { PROVIDER_STORE_V2, STATE_MIGRATION_MARKER, STATE_V2_MIGRATION_MARKER, STATE_V2_PENDING_MARKER } from '../../src/state/constants.ts'
import { writeStateStoreSnapshot } from '../../src/state/store.ts'
import { nodeEvolutionIo } from '../../src/io.ts'
import { mergeIoIfV2 } from '../../src/store/scoped-tree-io.ts'
import { liveStoreService } from '../../src/store/service.ts'
import type { StoreService } from '../../src/store/service.ts'

/**
 * R-P1-1: a staged v2 migration is promoted by the state-store row inside its
 * async apply. The platform loader creates rows in parallel, so the state facade
 * and every medium bridge used to bind the legacy medium before promotion and
 * then fail the first write with "restart this host". Promotion is now a
 * required precondition: consumers require `evolutionActivationReady`, which the
 * store row provides last. These specs pin the first-start behavior (`listPending`
 * and a merge write in the SAME process) and the gate itself.
 */
const previousDshHome = process.env.DSH_HOME

function restoreHome(): void {
  if (previousDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousDshHome
}

/** Seed a legacy v1 store and stage a v2 migration for the next start. */
async function stagePendingMigration(root: string): Promise<string> {
  const evolution = join(root, 'evolution')
  await mkdir(join(evolution, 'state'), { recursive: true })
  await writeStateStoreSnapshot(nodeEvolutionIo(), join(evolution, 'state', 'store.json'), {
    review: { s1: { turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 } },
    curator: { lastRunAt: 10, runCount: 1, lastSummary: 'staged', paused: false },
    pending: {
      p1: { id: 'p1', kind: 'memory', summary: 'staged before promotion', args: { a: 1 }, createdAt: '2026-01-01T00:00:00.000Z', status: 'pending' },
    },
  })
  await writeFile(join(evolution, 'state', STATE_V2_PENDING_MARKER), JSON.stringify({ target: PROVIDER_STORE_V2, source: 'store' }) + '\n')
  return evolution
}

describe('staged v2 promotion on first start (R-P1-1)', () => {
  it('promotes before consumers bind: same-process listPending and a merge write work', async () => {
    const root = await tempRoot('dsh-first-start-')
    const evolution = await stagePendingMigration(root)
    process.env.DSH_HOME = root
    try {
      const ctx = await mountStateStack(evolution, { activationReady: false })
      // Loader-like parallel start: both rows are created before either apply
      // settles. The state facade must gate on the store row's settled answer
      // instead of snapshotting the pre-promotion (legacy) marker.
      const storeRow = ctx.plugin(StorePlugin)
      const stateRow = ctx.plugin(EvolutionState, { provider: 'auto' })
      await storeRow
      await stateRow
      // Promotion ran, the staged marker is gone and the activation is v2.
      expect(existsSync(join(evolution, 'state', STATE_V2_PENDING_MARKER))).toBe(false)
      expect(existsSync(join(evolution, 'state', STATE_V2_MIGRATION_MARKER))).toBe(true)
      expect(ctx.get('evolutionActivationReady')).toMatchObject({ mode: PROVIDER_STORE_V2 })
      // READ: the pending row from the promoted head, no restart.
      expect((await ctx.evolutionState.listPending('pending')).map(row => row.id)).toEqual(['p1'])
      expect(await ctx.evolutionState.loadReviewState('s1')).toMatchObject({ lastTurn: 3 })
      // WRITE: the merge bridge bound after the settled answer writes the v2
      // reports domain; under the old bug it held the legacy guard and threw
      // StoreActivationPendingError on the first write.
      const bridge = mergeIoIfV2(ctx, ctx.evolutionIo.provider(), evolution, undefined, liveStoreService(ctx))
      expect(bridge).toBeDefined()
      const reportPath = join(evolution, 'reports', 'first-start.json')
      await bridge!.writeText(reportPath, '{"ok":true}\n')
      // No legacy file was created: the write went to the reports domain.
      expect(existsSync(reportPath)).toBe(false)
      const store = ctx.get('evolutionStore') as StoreService
      const reports = (await store.query('reports.rw', ['reports'])).snapshot.domains.reports as Record<string, string> | undefined
      expect(reports?.['reports/first-start.json']).toBe('{"ok":true}\n')
    } finally {
      restoreHome()
    }
  })

  it('keeps a medium consumer pending until the store row provides the settled answer', async () => {
    const root = await tempRoot('dsh-first-start-gate-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    try {
      const ctx = await mountStateStack(evolution, { activationReady: false })
      const stateRow = ctx.plugin(EvolutionState, { provider: 'auto' })
      // Required `inject` names are REAL dependencies: without the store row's
      // answer the facade must not be constructible (a constructed facade would
      // freeze the pre-promotion marker).
      expect(ctx.get('evolutionState')).toBeUndefined()
      provideActivationReady(ctx)
      await stateRow
      expect(ctx.get('evolutionState')).toBeDefined()
    } finally {
      restoreHome()
    }
  })

  it('provides the settled answer on a legacy start and keeps the domain medium', async () => {
    const root = await tempRoot('dsh-first-start-legacy-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    try {
      const ctx = await mountStateStack(evolution, { activationReady: false })
      const storeRow = ctx.plugin(StorePlugin)
      const stateRow = ctx.plugin(EvolutionState, { provider: 'auto' })
      await storeRow
      await stateRow
      expect(ctx.get('evolutionActivationReady')).toMatchObject({ mode: 'legacy', generation: 0 })
      // No marker: auto keeps the domain medium and the write path works.
      await ctx.evolutionState.savePending({ id: 'legacy-p1', kind: 'memory', summary: 'legacy', args: {}, createdAt: 'now', status: 'pending' })
      expect((await ctx.evolutionState.listPending('pending')).map(row => row.id)).toEqual(['legacy-p1'])
      expect(ctx.evolutionState.providerSelection().effective).toBe('domain')
    } finally {
      restoreHome()
    }
  })

  it('discards a v2 head left without its active marker (C5-01)', async () => {
    const root = await tempRoot('dsh-first-start-head-')
    const evolution = join(root, 'evolution')
    await mkdir(join(evolution, 'state'), { recursive: true })
    await mkdir(join(evolution, 'store-v2'), { recursive: true })
    await writeFile(join(evolution, 'store-v2', 'head.json'), JSON.stringify({ schemaVersion: 2, generation: 1 }) + '\n')
    await writeStateStoreSnapshot(nodeEvolutionIo(), join(evolution, 'state', 'store.json'), {
      review: {}, pending: {}, curator: { lastRunAt: 7, runCount: 1, lastSummary: 'head-recovered', paused: false },
    })
    await writeFile(join(evolution, 'state', STATE_MIGRATION_MARKER), JSON.stringify({ target: 'store' }) + '\n')
    process.env.DSH_HOME = root
    try {
      const ctx = await mountStateStack(evolution, { activationReady: false })
      await ctx.plugin(StorePlugin)
      await ctx.plugin(EvolutionState, { provider: 'auto' })
      expect(ctx.get('evolutionActivationReady')).toMatchObject({ mode: PROVIDER_STORE_V2 })
      expect(await ctx.evolutionState.loadCuratorState()).toMatchObject({ lastSummary: 'head-recovered' })
      expect(existsSync(join(evolution, 'store-v2', 'head.json'))).toBe(true)
      expect(existsSync(join(evolution, 'state', STATE_V2_MIGRATION_MARKER))).toBe(true)
    } finally {
      restoreHome()
    }
  })
})
