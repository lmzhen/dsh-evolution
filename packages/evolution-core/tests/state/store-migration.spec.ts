// @tier fast
import { describe, expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { mountStateStack } from '@deepseek-ai/dsh-evolution-test-support/state-stack'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { migrateDomainToStore, STATE_MIGRATION_MARKER } from '../../src/state/migrate.ts'
import { withFileLock } from '@deepseek-ai/dsh-evolution-platform/values/fs'
import { createStateStoreProvider } from '../../src/state/store.ts'
import EvolutionState from '../../src/state/index.ts'
import * as StorePlugin from '../../src/state/store-plugin.ts'

async function seeded(): Promise<{ ctx: Awaited<ReturnType<typeof mountStateStack>>; home: string; io: ReturnType<typeof import('../../src/io.ts').nodeEvolutionIo> }> {
  const home = await tempRoot('dsh-state-migrate-')
  const ctx = await mountStateStack(home, { evolution: true })
  const domain = ctx.evolutionStateStorage.provider('domain')
  await domain.saveReviewState('s1', { turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
  await domain.savePending({ id: 'p1', kind: 'memory', summary: 'pending', args: { a: 1 }, createdAt: '2026-01-01T00:00:00.000Z', status: 'pending' })
  await domain.saveCuratorState({ lastRunAt: 10, runCount: 1, lastSummary: 'seed', paused: false })
  return { ctx, home, io: ctx.evolutionIo.provider() }
}

describe('domain → StateStore migration', () => {
  it('copies all three tables, writes the marker, and leaves the domain readable', async () => {
    const { ctx, home, io } = await seeded()
    const result = await migrateDomainToStore(ctx, { io, home })
    expect(result).toMatchObject({ reviewSessions: 1, pending: 1, curator: true, dryRun: false })
    const store = createStateStoreProvider({ io, home })
    expect(await store.loadReviewState('s1')).toEqual({ turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
    expect((await store.listPending('pending')).map(row => row.id)).toEqual(['p1'])
    expect(await store.loadCuratorState()).toMatchObject({ lastSummary: 'seed' })
    expect(JSON.parse(await readFile(join(home, 'state', STATE_MIGRATION_MARKER), 'utf8'))).toMatchObject({ source: 'domain', target: 'store', pending: 1 })
    // Rollback path: the domain was not modified by the migration.
    const domain = ctx.evolutionStateStorage.provider('domain')
    expect(await domain.loadReviewState('s1')).toEqual({ turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
  })

  it('refuses to overwrite an existing store', async () => {
    const { ctx, home, io } = await seeded()
    await io.writeText(join(home, 'state', 'store.json'), '{}\n')
    await expect(migrateDomainToStore(ctx, { io, home })).rejects.toThrow(/refusing to overwrite/)
    expect((await ctx.evolutionStateStorage.provider('domain').loadCuratorState())?.lastSummary).toBe('seed')
  })

  it('recovers a published store whose marker write failed instead of refusing the retry', async () => {
    const { ctx, home, io } = await seeded()
    await migrateDomainToStore(ctx, { io, home })
    await io.remove(join(home, 'state', STATE_MIGRATION_MARKER))
    const retry = await migrateDomainToStore(ctx, { io, home })
    expect(retry).toMatchObject({ reviewSessions: 1, pending: 1, curator: true })
    expect(JSON.parse(await readFile(join(home, 'state', STATE_MIGRATION_MARKER), 'utf8'))).toMatchObject({ source: 'domain-store-recovered', pending: 1 })
  })

  it('B6: a v1 store migrates in place on the next start and v1 is not registered', async () => {
    const previous = process.env.DSH_HOME
    const root = await tempRoot('dsh-state-b6-auto-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    try {
      const ctx = await mountStateStack(evolution, { evolution: true })
      const domain = ctx.evolutionStateStorage.provider('domain')
      await domain.saveReviewState('s1', { turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
      const io = ctx.evolutionIo.provider()
      await migrateDomainToStore(ctx, { io })
      const restarted = await mountStateStack(evolution, { activationReady: false })
      await restarted.plugin(StorePlugin)
      expect(restarted.evolutionStateStorage.providerNames()).not.toContain('store')
      await restarted.plugin(EvolutionState, { provider: 'auto' })
      expect(await restarted.evolutionState.loadReviewState('s1')).toEqual({ turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })

  it('after migration, auto reads store; B6 auto-migrates to v2', async () => {
    const previous = process.env.DSH_HOME
    const root = await tempRoot('dsh-state-auto-migration-')
    const evolution = join(root, 'evolution')
    process.env.DSH_HOME = root
    try {
      const ctx = await mountStateStack(evolution, { evolution: true })
      const domain = ctx.evolutionStateStorage.provider('domain')
      await domain.saveReviewState('s1', { turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
      await domain.savePending({ id: 'p1', kind: 'memory', summary: 'pending', args: { a: 1 }, createdAt: '2026-01-01T00:00:00.000Z', status: 'pending' })
      await domain.saveCuratorState({ lastRunAt: 10, runCount: 1, lastSummary: 'seed', paused: false })
      const io = ctx.evolutionIo.provider()
      await migrateDomainToStore(ctx, { io })
      // A fresh process-like context: provider row, then auto.
      const restarted = await mountStateStack(evolution, { activationReady: false })
      await restarted.plugin(StorePlugin)
      await restarted.plugin(EvolutionState, { provider: 'auto' })
      expect(await restarted.evolutionState.loadReviewState('s1')).toEqual({ turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
      expect((await restarted.evolutionState.listPending('pending')).map(row => row.id)).toEqual(['p1'])
      // B6: the first restart already migrated v1 to store-v2; deleting the v1
      // marker no longer rolls back, because v2 is the active authority now.
      await io.remove(join(evolution, 'state', STATE_MIGRATION_MARKER))
      expect(await restarted.evolutionState.loadReviewState('s1')).toEqual({ turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })

  it('serializes a state read against the migration lock (read consistency, not a deadlock)', async () => {
    const { ctx, home } = await seeded()
    let enteredResolve!: () => void
    const entered = new Promise<void>(resolve => { enteredResolve = resolve })
    let releaseResolve!: () => void
    const gate = new Promise<void>(resolve => { releaseResolve = resolve })
    const held = withFileLock(join(home, 'state.lock'), async () => { enteredResolve(); await gate })
    await entered
    let settled = false
    const read = ctx.evolutionState.loadCuratorState().then(() => { settled = true })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(settled).toBe(false)
    releaseResolve()
    await held
    await read
  })

  it('serializes a state write against the migration lock', async () => {
    const { ctx, home, io } = await seeded()
    let enteredResolve!: () => void
    const entered = new Promise<void>(resolve => { enteredResolve = resolve })
    let releaseResolve!: () => void
    const gate = new Promise<void>(resolve => { releaseResolve = resolve })
    const delayed = {
      ...io,
      createTextIfAbsent: async (path: string, content: string): Promise<void> => {
        enteredResolve()
        await gate
        if (io.createTextIfAbsent === undefined) throw new Error('fixture io lacks createTextIfAbsent')
        return io.createTextIfAbsent(path, content)
      },
    }
    const migration = migrateDomainToStore(ctx, { io: delayed, home })
    await entered
    let stateSettled = false
    const stateWrite = ctx.evolutionState.loadCuratorState().then(() => { stateSettled = true })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(stateSettled).toBe(false)
    releaseResolve()
    await migration
    await stateWrite
  })

  it('refreshes the mounted domain cache before taking the snapshot', async () => {
    const home = await tempRoot('dsh-state-migrate-stale-')
    const a = await mountStateStack(home, { evolution: true })
    const b = await mountStateStack(home, { evolution: true })
    // Open A's domain cache, then write through B; A must reload under the lock.
    expect(await a.evolutionState.listPending('pending')).toEqual([])
    await b.evolutionStateStorage.provider('domain').savePending({ id: 'from-b', kind: 'memory', summary: 'b', args: {}, createdAt: '2026-01-01T00:00:00.000Z', status: 'pending' })
    const io = a.evolutionIo.provider()
    await migrateDomainToStore(a, { io, home })
    expect((await createStateStoreProvider({ io, home }).listPending('pending')).map(row => row.id)).toEqual(['from-b'])
  })

  it('dry-run refuses an existing store instead of reporting a false dry success', async () => {
    const { ctx, home, io } = await seeded()
    await io.writeText(join(home, 'state', 'store.json'), '{}\n')
    await expect(migrateDomainToStore(ctx, { io, home, dryRun: true })).rejects.toThrow(/refusing to overwrite/)
  })

  it('dry-run counts without writing store or marker', async () => {
    const { ctx, home, io } = await seeded()
    const result = await migrateDomainToStore(ctx, { io, home, dryRun: true })
    expect(result).toMatchObject({ reviewSessions: 1, pending: 1, curator: true, dryRun: true })
    expect(await io.exists(join(home, 'state', 'store.json'))).toBe(false)
    expect(await io.exists(join(home, 'state', STATE_MIGRATION_MARKER))).toBe(false)
  })
})
