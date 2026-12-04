// @tier ci-only
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { Storage, storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import * as DomainFacility from '@deepseek-ai/dsh-storage-domain'
import EvolutionStateStorageRegistry from '@deepseek-ai/dsh-evolution-core/state/storage'
import { PENDING_TABLE, REVIEW_STATE_SESSION_CAP } from '@deepseek-ai/dsh-evolution-core/state'
import * as DomainState from '../../../src/state/domain/index.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

// Every case mounts the upstream storage domain (Storage + DomainFacility), which
// is slow enough that the 5s default times out under a full-suite pool — the same
// reason layout-sync / platform-range / guard-scripts raise their ceiling.
vi.setConfig({ testTimeout: 30_000 })

async function mount(home: string) {
  const ctx = new Context()
  await ctx.plugin(Storage)
  ctx.storage.backend.register('test-json', new JsonStorageBackend(home))
  ctx.provide(storageBackendServiceKey('test-json'), new JsonStorageBackend(home))
  await ctx.plugin(DomainFacility, { backend: 'test-json' })
  await ctx.plugin(EvolutionStateStorageRegistry)
  await ctx.plugin(DomainState)
  return ctx
}

/** The same mount with a DECORATED backend — used where a case has to make one medium call fail.
 * @param backend - the backend to register and provide as `test-json`.
 * @returns the mounted context.
 */
async function mountWith(backend: JsonStorageBackend) {
  const ctx = new Context()
  await ctx.plugin(Storage)
  ctx.storage.backend.register('test-json', backend)
  ctx.provide(storageBackendServiceKey('test-json'), backend)
  await ctx.plugin(DomainFacility, { backend: 'test-json' })
  await ctx.plugin(EvolutionStateStorageRegistry)
  await ctx.plugin(DomainState)
  return ctx
}

/** PLAN S3.1 (audit 1-1): the backend shape a HALF-FAILED drift repair leaves behind — the pending
 * table refuses DELETEs, so a canonical re-put lands while its drifted key survives.
 * @param backend - the real backend to wrap.
 * @returns the backend with a rejecting `deleteRecord` on the pending table.
 */
function withRefusingPendingDelete(backend: JsonStorageBackend): JsonStorageBackend {
  return Object.assign(Object.create(Object.getPrototypeOf(backend) as object), backend, {
    kv: {
      ...backend.kv,
      open: async (descriptor: Parameters<JsonStorageBackend['kv']['open']>[0]) => {
        const unit = await backend.kv.open(descriptor)
        const patched = Object.assign(Object.create(Object.getPrototypeOf(unit) as object), unit, {
          deleteRecord: async (table: string, key: string): Promise<void> => {
            if (table === PENDING_TABLE) throw new Error('pending delete refused (S3.1 fixture)')
            await unit.deleteRecord(table, key)
          },
        }) as typeof unit
        return patched
      },
    },
  }) as JsonStorageBackend
}

describe('evolution-state-domain transactCuratorState null semantics (G2.1, F-202)', () => {
  it('V27 S4: the task receives a COPY, so mutating it in place cannot reach the store', async () => {
    const home = await tempRoot('dsh-domain-s4-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.transactCuratorState(() => ({ lastRunAt: 1, runCount: 0, lastSummary: 'seed', paused: false }))
    // The storage-domain update callback hands out the LIVE stored object, and
    // upstream requires it not be mutated in place. A task that mutated it and
    // then failed validation would otherwise leave the mutation in the provider
    // while the write was refused — json hands a freshly parsed object, so this
    // also keeps the two providers aligned.
    await provider.transactCuratorState((current) => {
      if (current !== null) {
        current.runCount = 999
        current.lastSummary = 'mutated in place'
        current.paused = true
      }
      return null // refuse the write (null = keep the current record)
    })
    expect(await provider.loadCuratorState()).toEqual({ lastRunAt: 1, runCount: 0, lastSummary: 'seed', paused: false })
  })

  it('seeds a missing key when the task returns a record', async () => {
    const home = await tempRoot('dsh-domain-tc-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    expect(await provider.loadCuratorState()).toBeNull()
    await provider.transactCuratorState(() => ({ lastRunAt: 1, runCount: 0, lastSummary: 'a', paused: false }))
    expect(await provider.loadCuratorState()).toEqual({ lastRunAt: 1, runCount: 0, lastSummary: 'a', paused: false })
  })

  it('a null return on a missing key keeps the record absent', async () => {
    const home = await tempRoot('dsh-domain-tc2-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.transactCuratorState(() => null)
    expect(await provider.loadCuratorState()).toBeNull()
  })

  it('a null return keeps an existing record unchanged', async () => {
    const home = await tempRoot('dsh-domain-tc3-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.saveCuratorState({ lastRunAt: 1, runCount: 5, lastSummary: 'orig', paused: false })
    await provider.transactCuratorState(() => null)
    expect((await provider.loadCuratorState())?.lastSummary).toBe('orig')
  })

  it('a returning task overwrites the existing record', async () => {
    const home = await tempRoot('dsh-domain-tc4-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.saveCuratorState({ lastRunAt: 1, runCount: 5, lastSummary: 'orig', paused: false })
    await provider.transactCuratorState(current => ({ ...current!, lastSummary: 'new', runCount: 6 }))
    expect((await provider.loadCuratorState())?.lastSummary).toBe('new')
    expect((await provider.loadCuratorState())?.runCount).toBe(6)
  })
})

describe('evolution-state-domain pendingSchema origin/sessionId (G2.3, F-214)', () => {
  it('round-trips origin and sessionId through the medium (not stripped on read)', async () => {
    const home = await tempRoot('dsh-domain-o-')
    // Session A writes the record, then closes.
    let ctx = await mount(home)
    let provider = ctx.evolutionStateStorage.provider('domain')
    await provider.savePending({
      id: 'p-o', kind: 'memory', summary: 'x', args: {}, createdAt: 'now', status: 'pending',
      origin: 'background_review', sessionId: 'sess-1',
    })
    await ctx.fiber.dispose()
    // Session B re-opens the SAME medium — zod must not strip the attribution.
    ctx = await mount(home)
    provider = ctx.evolutionStateStorage.provider('domain')
    const record = (await provider.listPending('pending')).find(r => r.id === 'p-o')
    expect(record?.origin).toBe('background_review')
    expect(record?.sessionId).toBe('sess-1')
  })

  it('reads undefined origin/sessionId for a record that never set them', async () => {
    const home = await tempRoot('dsh-domain-o2-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.savePending({ id: 'p-x', kind: 'skill', summary: 'y', args: {}, createdAt: 'now', status: 'pending' })
    const record = (await provider.listPending('pending')).find(r => r.id === 'p-x')
    expect(record?.origin).toBeUndefined()
    expect(record?.sessionId).toBeUndefined()
  })
})

describe('evolution-state-domain releasePendingClaim missing-key (G2.7, F-332)', () => {
  it('is a no-op that does not throw on a missing id', async () => {
    const home = await tempRoot('dsh-domain-rel-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await expect(provider.releasePendingClaim('nope', 'claim-x')).resolves.toBeUndefined()
    expect(await provider.listPending('pending')).toHaveLength(0)
  })
})

describe('P2-4: transactCuratorState missing-key optimistic retry', () => {
  /** A minimal fake storageDomain facility whose curator_state table replays
   * a scripted missing-key race: the FIRST update rejects missing-key, the
   * concurrent first-writer's record lands in the window, and the retry must
   * run the task on THAT fresh basis. */
  async function mountRacy(update1SeedsThirdParty: boolean) {
    const ctx = new Context()
    await ctx.plugin(EvolutionStateStorageRegistry)
    const records = new Map<string, Record<string, unknown>>()
    const counters = { updates: 0, puts: 0 }
    const thirdParty = { lastRunAt: 100, runCount: 7, lastSummary: 'third-party', paused: false }
    ctx.provide('storageDomain', {
      open: async () => ({
        table: () => ({
          // Upstream `Table.get` is synchronous and returns `V | undefined`
          // (storage-domain domain.ts:48) — model the contract, not an async
          // shortcut that only works when the caller implicitly awaits.
          get: (key: string) => records.get(key),
          put: async (key: string, value: unknown) => {
            counters.puts += 1
            records.set(key, value as Record<string, unknown>)
          },
          delete: async (key: string) => records.delete(key),
          entries: () => records.entries(),
          update: async (key: string, fn: (current: never) => never) => {
            counters.updates += 1
            if (counters.updates === 1) {
              if (update1SeedsThirdParty) {
                // The race window: a concurrent first-writer seeds the key
                // between our failed update and our retry.
                records.set(key, thirdParty)
              }
              throw new DomainFacility.DomainError('missing-key', `no record '${key}' to update`)
            }
            if (!records.has(key)) throw new DomainFacility.DomainError('missing-key', `no record '${key}' to update`)
            const next = fn(records.get(key) as never) as Record<string, unknown>
            records.set(key, next)
            return next
          },
        }),
        close: async () => {},
      }) as never,
    })
    await ctx.plugin(DomainState)
    return { ctx, provider: ctx.evolutionStateStorage.provider('domain'), records, counters }
  }

  it('retries the atomic update so a concurrent first-writer is NOT overwritten by the seed', async () => {
    const { provider, records, counters } = await mountRacy(true)
    await provider.transactCuratorState(current => ({
      ...(current ?? { lastRunAt: 0, runCount: 0, lastSummary: '', paused: false }),
      lastSummary: 'mine',
    }))
    // The retry ran the task on the THIRD PARTY's basis: their runCount and
    // lastRunAt survive the merge. The old bare-put shape rebuilt the record
    // from a stale null basis and silently dropped their fields.
    const final = records.get('primary')
    expect(final?.lastSummary).toBe('mine')
    expect(final?.runCount).toBe(7)
    expect(final?.lastRunAt).toBe(100)
    expect(counters.updates).toBe(2)
    expect(counters.puts).toBe(0)
  })

  it('seeds via put only when the key is STILL missing after the retry', async () => {
    const { provider, records, counters } = await mountRacy(false)
    await provider.transactCuratorState(() => ({ lastRunAt: 1, runCount: 0, lastSummary: 'seeded', paused: false }))
    expect(records.get('primary')).toEqual({ lastRunAt: 1, runCount: 0, lastSummary: 'seeded', paused: false })
    expect(counters.updates).toBe(2)
    expect(counters.puts).toBe(1)
  })
})

describe('V15 pending-table bound and claim-scoped resolve', () => {
  const record = (id: string, status: 'pending' | 'approved' | 'rejected', resolvedAt?: string) => ({
    id, kind: 'skill' as const, summary: `s ${id}`, args: {}, createdAt: '2026-01-01T00:00:00Z',
    status, ...(resolvedAt ? { resolvedAt } : {}),
  })

  it('V27 G2.2: the review-state session cap bounds the domain table (json parity)', async () => {
    const home = await tempRoot('dsh-domain-reviewcap-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    // One save past the cap. Every save stamps its own row and runs the eviction
    // pass, so the steady state is exactly REVIEW_STATE_SESSION_CAP rows — the
    // same bound the json provider enforces (the audit found this branch had no
    // domain-side coverage at all).
    for (let index = 0; index < REVIEW_STATE_SESSION_CAP + 1; index += 1) {
      await provider.saveReviewState(`s-${index}`, { turnsSinceMemory: index, turnsSinceSkill: 0, lastTurn: index })
    }
    // The just-saved session is always present (it is exempt from eviction).
    expect(await provider.loadReviewState(`s-${REVIEW_STATE_SESSION_CAP}`))
      .toEqual({ turnsSinceMemory: REVIEW_STATE_SESSION_CAP, turnsSinceSkill: 0, lastTurn: REVIEW_STATE_SESSION_CAP })
    // Count what survived: exactly the cap (the oldest stamp loses — asserting a
    // SPECIFIC key would depend on same-millisecond stamp ties).
    let alive = 0
    for (let index = 0; index < REVIEW_STATE_SESSION_CAP + 1; index += 1) {
      if (await provider.loadReviewState(`s-${index}`) !== null) alive += 1
    }
    expect(alive).toBe(REVIEW_STATE_SESSION_CAP)
  })

  it('E1 (v15): claim-scoped resolve refuses a foreign claim (same rule as json)', async () => {
    const home = await tempRoot('dsh-domain-tc4-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.savePending(record('p1', 'pending'))
    const claimed = await provider.claimPending('p1', 'claim-a')
    expect(claimed?.status).toBe('executing')
    // A foreign claimId cannot resolve it; the owner can.
    const foreign = await provider.tryResolvePending('p1', 'approved', 'claim-b')
    expect(foreign.applied).toBe(false)
    expect((await provider.listPending('executing')).some(r => r.id === 'p1')).toBe(true)
    const owner = await provider.tryResolvePending('p1', 'approved', 'claim-a')
    expect(owner.applied).toBe(true)
  })

  it('P2-4 (v15)/v16: the cap counts RESOLVED records only — pending rows never shrink the audit budget', async () => {
    const home = await tempRoot('dsh-domain-tc5-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    // 199 resolved records (resolvedAt ascending) — one below the cap.
    for (let i = 0; i < 199; i += 1) {
      await provider.savePending(record(`p${i}`, 'approved', new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()))
    }
    // Resolving the 200th stays within the cap (nothing evicted).
    await provider.savePending(record('p199', 'pending'))
    expect((await provider.tryResolvePending('p199', 'approved')).applied).toBe(true)
    expect(await provider.listPending('approved')).toHaveLength(200)
    // The 201st resolve crosses the cap. P2 (v16): the budget is the RESOLVED
    // count — the concurrent PENDING row does not enlarge the eviction, so
    // exactly ONE resolved record (the oldest, p0) is evicted. (The v15 first
    // cut used the whole-table length here and over-evicted two.)
    await provider.savePending(record('live', 'pending'))
    await provider.savePending(record('p200', 'pending'))
    expect((await provider.tryResolvePending('p200', 'approved')).applied).toBe(true)
    const resolved = await provider.listPending('approved')
    expect(resolved).toHaveLength(200)
    expect(resolved.some(r => r.id === 'p0')).toBe(false)
    expect(resolved.some(r => r.id === 'p1')).toBe(true)
    expect((await provider.listPending('pending')).some(r => r.id === 'live')).toBe(true)
  })

  it('P2 (v16): a resolved record without resolvedAt sorts LAST (json parity, never the eviction victim)', async () => {
    const home = await tempRoot('dsh-domain-tc6-')
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    // 199 stamped resolved records + ONE decided record with NO resolvedAt
    // (legacy/hand-made shape) = exactly at cap. json keeps unknown-time
    // records longest (MAX_SAFE_INTEGER) — the domain provider must agree.
    for (let i = 0; i < 199; i += 1) {
      await provider.savePending(record(`p${i}`, 'approved', new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()))
    }
    const unknown = { ...record('no-time', 'approved'), resolvedAt: undefined }
    await provider.savePending(unknown)
    // The 201st resolve crosses the cap: the victim must be the OLDEST
    // STAMPED record (p0), never the unknown-time one.
    await provider.savePending(record('pusher', 'pending'))
    expect((await provider.tryResolvePending('pusher', 'approved')).applied).toBe(true)
    const resolved = await provider.listPending('approved')
    expect(resolved).toHaveLength(200)
    expect(resolved.some(r => r.id === 'no-time')).toBe(true)
    expect(resolved.some(r => r.id === 'p0')).toBe(false)
    expect(resolved.some(r => r.id === 'p1')).toBe(true)
  })

  it('C-5 (v18): the cap eviction re-reads and never deletes a key re-mounted as a live record', async () => {
    const ctx = new Context()
    await ctx.plugin(EvolutionStateStorageRegistry)
    const records = new Map<string, Record<string, unknown>>()
    const deleted: string[] = []
    const liveRemount = { id: 'p0', kind: 'memory', summary: 're-mounted', args: {}, createdAt: 'now', status: 'pending' }
    // 201 resolved records + one to resolve, so TWO evictions are due: p0
    // (re-mounted live → skipped) and p1 (still resolved → evicted).
    for (let i = 0; i < 201; i += 1) {
      records.set(`p${i}`, { id: `p${i}`, kind: 'memory', summary: `p${i}`, args: {}, createdAt: 'now', status: 'approved', resolvedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() })
    }
    records.set('pusher', { id: 'pusher', kind: 'memory', summary: 'pusher', args: {}, createdAt: 'now', status: 'pending' })
    ctx.provide('storageDomain', {
      open: async () => ({
        table: () => ({
          // The snapshot still lists p0 as resolved (it was taken before the
          // re-mount), while the re-read sees the LIVE record a concurrent
          // savePending put back under the same key.
          get: (key: string) => (key === 'p0' ? liveRemount : records.get(key)),
          put: async (key: string, value: unknown) => { records.set(key, value as Record<string, unknown>) },
          delete: async (key: string) => { deleted.push(key); records.delete(key) },
          entries: () => records.entries(),
          update: async (key: string, fn: (current: never) => never) => {
            const next = fn(records.get(key) as never) as Record<string, unknown>
            records.set(key, next)
            return next
          },
        }),
        close: async () => {},
      }) as never,
    })
    await ctx.plugin(DomainState)
    const provider = ctx.evolutionStateStorage.provider('domain')
    expect((await provider.tryResolvePending('pusher', 'approved')).applied).toBe(true)
    // p0 was re-mounted as a live pending record: the eviction must skip it…
    expect(deleted).not.toContain('p0')
    // …while the next-oldest resolved record still gets evicted (the loop ran).
    expect(deleted).toContain('p1')
  })
})

describe('PLAN S3.1 (2026-09-16): pending drift repair — canonical slot wins (matches json keyPendingById)', () => {
  it('a resolved record at the canonical slot survives repair over its drifted pending twin; the drift key is deleted and the twin is not claimable', async () => {
    const home = await tempRoot('dsh-domain-s31-')
    // Seed the medium directly: a hand-edited/hand-mounted domain table can
    // hold the SAME record.id under two keys — the canonical slot resolved
    // (approved) and a drifted key carrying a `pending` twin of that id.
    const inner = new JsonStorageBackend(home)
    const seeding = await inner.kv.open(DomainFacility.descriptorOf(DomainState.EVOLUTION_DOMAIN))
    await seeding.putRecord(PENDING_TABLE, 'shared-id', {
      id: 'shared-id', kind: 'memory', summary: 'canonical', args: {}, createdAt: 'now', status: 'approved', resolvedAt: '2020-01-01T00:00:00.000Z',
    })
    await seeding.putRecord(PENDING_TABLE, 'odd-key', {
      id: 'shared-id', kind: 'memory', summary: 'twin', args: {}, createdAt: 'now', status: 'pending',
    })
    await seeding.close()
    await inner.close()
    const ctx = await mount(home)
    const provider = ctx.evolutionStateStorage.provider('domain')
    // The read repairs the drift. Pre-fix the repair put the drifted twin over
    // the canonical slot UNCONDITIONALLY — a stale `pending` twin silently
    // replaced the resolved record and became claimable again. Canonical wins.
    await provider.listPending()
    expect((await provider.listPending('pending')).map(record => record.id)).not.toContain('shared-id')
    const approved = await provider.listPending('approved')
    expect(approved.map(record => record.summary)).toEqual(['canonical'])
    // The id resolves to the surviving canonical record — nothing to claim.
    expect(await provider.claimPending('shared-id', 'c1')).toBeNull()
    // The medium keeps exactly ONE row, under the canonical key, holding the
    // canonical record (the drifted key was deleted, not merged over it).
    const check = new JsonStorageBackend(home)
    const unit = await check.kv.open(DomainFacility.descriptorOf(DomainState.EVOLUTION_DOMAIN))
    const after = await unit.loadAll()
    expect(Object.keys(after.tables[PENDING_TABLE] ?? {})).toEqual(['shared-id'])
    expect(after.tables[PENDING_TABLE]?.['shared-id']).toMatchObject({ summary: 'canonical', status: 'approved' })
    await unit.close()
    await check.close()
  })

  it('audit 1-1: a pending twin whose delete half failed cannot consume the id of the approved record behind it', async () => {
    const home = await tempRoot('dsh-domain-s31-twin-')
    // The drifted `pending` twin is inserted FIRST and the medium refuses the delete the repair
    // wants, so both rows coexist — the shape a half-failed repair leaves — and the twin is the
    // first entry any filter over the table sees. Pre-fix the id dedupe ran before the status
    // judgement: the twin consumed the id, its own status check failed, and the approved record
    // behind it was listed NOWHERE (an approval surface silently dropping a row).
    const inner = new JsonStorageBackend(home)
    const seeding = await inner.kv.open(DomainFacility.descriptorOf(DomainState.EVOLUTION_DOMAIN))
    await seeding.putRecord(PENDING_TABLE, 'zzz-odd-key', {
      id: 'shared-id', kind: 'memory', summary: 'twin', args: {}, createdAt: 'now', status: 'pending',
    })
    await seeding.putRecord(PENDING_TABLE, 'shared-id', {
      id: 'shared-id', kind: 'memory', summary: 'canonical', args: {}, createdAt: 'now', status: 'approved', resolvedAt: '2020-01-01T00:00:00.000Z',
    })
    await seeding.close()
    await inner.close()
    const ctx = await mountWith(withRefusingPendingDelete(new JsonStorageBackend(home)))
    const provider = ctx.evolutionStateStorage.provider('domain')
    const approved = await provider.listPending('approved')
    expect(approved.map(record => record.summary)).toEqual(['canonical'])
    // ...and the twin is still listed as what it is: nothing was hidden by the fix.
    expect((await provider.listPending('pending')).map(record => record.summary)).toEqual(['twin'])
  })
})
