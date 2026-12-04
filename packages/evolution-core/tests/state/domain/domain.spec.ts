// @tier ci-only
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { Context } from '@deepseek-ai/cordis'
import { Storage, storageBackendServiceKey, type KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import * as DomainFacility from '@deepseek-ai/dsh-storage-domain'
import EvolutionStateStorageRegistry from '@deepseek-ai/dsh-evolution-core/state/storage'
import { PENDING_KINDS, PENDING_STATUSES, REVIEW_STATE_TABLE } from '@deepseek-ai/dsh-evolution-core/state'
import * as DomainState from '../../../src/state/domain/index.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

describe('evolution-state-domain', () => {
  it('persists state through the storage-domain KV domain', async () => {
    const home = await tempRoot('dsh-state-domain-')
    const ctx = new Context()
    await ctx.plugin(Storage)
    ctx.storage.backend.register('test-json', new JsonStorageBackend(home))
    ctx.provide(storageBackendServiceKey('test-json'), new JsonStorageBackend(home))
    await ctx.plugin(DomainFacility, { backend: 'test-json' })
    await ctx.plugin(EvolutionStateStorageRegistry)
    await ctx.plugin(DomainState)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.saveReviewState('s1', { turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
    expect(await provider.loadReviewState('s1')).toEqual({ turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
  })
  it('derives the pending kind and status vocabularies from the seam contract (S2.9/1-10)', () => {
    // The seam contract is the ONE place the vocabulary is spelled; this schema derives from it
    // rather than restating it (1-10 found three independent copies of the same three words).
    const shape = DomainState.pendingSchema.shape as {
      kind: { options: readonly string[] }
      status: { options: readonly string[] }
    }
    expect([...shape.kind.options]).toEqual([...PENDING_KINDS])
    expect([...shape.status.options]).toEqual([...PENDING_STATUSES])
    const source = readFileSync(new URL('../../../src/state/domain/index.ts', import.meta.url), 'utf8')
    expect(source).toContain('z.enum(PENDING_KINDS)')
    expect(source).toContain('z.enum(PENDING_STATUSES)')
  })

  it('returns the existing record with applied:false when already resolved to another status (E-10, 0.3.17)', async () => {
    const home = await tempRoot('dsh-state-domain-e10-')
    const ctx = new Context()
    await ctx.plugin(Storage)
    ctx.storage.backend.register('test-json', new JsonStorageBackend(home))
    ctx.provide(storageBackendServiceKey('test-json'), new JsonStorageBackend(home))
    await ctx.plugin(DomainFacility, { backend: 'test-json' })
    await ctx.plugin(EvolutionStateStorageRegistry)
    await ctx.plugin(DomainState)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.savePending({ id: 'p1', kind: 'memory', summary: 'x', args: {}, createdAt: 'now', status: 'pending' })
    expect((await provider.tryResolvePending('p1', 'approved')).applied).toBe(true)
    // The record EXISTS (audit surface) but nothing was applied — this is the
    // contract the json provider already kept; domain now agrees (E-10).
    const second = await provider.tryResolvePending('p1', 'rejected')
    expect(second.applied).toBe(false)
    expect(second.record).not.toBeNull()
  })
  it('claim moves the record to executing and never double-claims (S3.3, E-24 — domain parity)', async () => {
    const home = await tempRoot('dsh-state-domain-s3-')
    const ctx = new Context()
    await ctx.plugin(Storage)
    ctx.storage.backend.register('test-json', new JsonStorageBackend(home))
    ctx.provide(storageBackendServiceKey('test-json'), new JsonStorageBackend(home))
    await ctx.plugin(DomainFacility, { backend: 'test-json' })
    await ctx.plugin(EvolutionStateStorageRegistry)
    await ctx.plugin(DomainState)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await provider.savePending({ id: 'p1', kind: 'memory', summary: 'x', args: {}, createdAt: 'now', status: 'pending' })
    const claimed = await provider.claimPending('p1', 'c1')
    expect(claimed?.status).toBe('executing')
    // V6-33 (0.3.37): claimPending returns a COPY (the update callback's
    // no-change paths can hand back the internal record) — an in-place
    // mutation by the caller must not poison the domain map.
    if (claimed) claimed.summary = 'poisoned'
    expect(await provider.claimPending('p1', 'c2')).toBeNull()
    const resolved = await provider.tryResolvePending('p1', 'rejected')
    expect(resolved.applied).toBe(true)
  })
  it('dispose waits for an in-flight open and closes the domain (E-17, 0.3.17)', async () => {
    const ctx = new Context()
    await ctx.plugin(EvolutionStateStorageRegistry)
    let closed = false
    let attempts = 0
    ctx.provide('storageDomain', {
      open: async () => {
        attempts += 1
        if (attempts === 1) throw new Error('busy')
        return {
          // Upstream `Table.get(key)` is SYNCHRONOUS and returns `V | undefined`
          // (storage-domain domain.ts:48). The fake must match: an `async`
          // get returned a Promise, which the old `?? null` returned directly
          // from the async provider (implicitly awaited) — the C-2 copy read
          // spread it into `{}` instead.
          table: () => ({ get: () => undefined, put: async () => {}, entries: () => [], update: async () => null }),
          close: async () => { closed = true },
        } as never
      },
    })
    await ctx.plugin(DomainState)
    const provider = ctx.evolutionStateStorage.provider('domain')
    // Fire a load (which starts the opening with its retry backoff), then
    // dispose the fiber while the second attempt is still in flight.
    void provider.loadReviewState('s1').catch(() => {})
    await ctx.fiber.dispose()
    expect(closed).toBe(true)
    expect(attempts).toBe(2)
  })
  it('retries a transiently failing open and recovers (P1-4)', async () => {
    const ctx = new Context()
    await ctx.plugin(EvolutionStateStorageRegistry)
    let attempts = 0
    ctx.provide('storageDomain', {
      open: async () => {
        attempts += 1
        if (attempts <= 2) throw new Error(`simulated busy #${attempts}`)
        return {
          // Same synchronous `get` contract as the fake above.
          table: () => ({ get: () => undefined, put: async () => {}, entries: () => [], update: async () => null }),
          close: async () => {},
        } as never
      },
    })
    await ctx.plugin(DomainState)
    const provider = ctx.evolutionStateStorage.provider('domain')
    // Two transient failures then success, inside one ensure() budget.
    expect(await provider.loadCuratorState()).toBeNull()
    expect(attempts).toBe(3)
  })

  it('a permanently failing open clears the poisoned promise so later calls retry (P1-4)', async () => {
    const ctx = new Context()
    await ctx.plugin(EvolutionStateStorageRegistry)
    let attempts = 0
    ctx.provide('storageDomain', {
      open: async () => {
        attempts += 1
        throw new Error(`simulated down #${attempts}`)
      },
    })
    await ctx.plugin(DomainState)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await expect(provider.loadCuratorState()).rejects.toThrow('simulated down #3')
    // The rejected opening must be cleared: the next call starts a FRESH
    // retry budget instead of re-awaiting the poisoned promise.
    await expect(provider.loadCuratorState()).rejects.toThrow('simulated down #6')
    expect(attempts).toBe(6)
  })

  it('P2-6: a stored record that fails its schema fails the open once, without retrying', async () => {
    const home = await tempRoot('dsh-state-domain-invalid-')
    const inner = new JsonStorageBackend(home)
    // Seed a review-state row the domain schema rejects. `putRecord` is opaque
    // to the storage layer, so only the domain's own open() can catch it.
    const seeding = await inner.kv.open(DomainFacility.descriptorOf(DomainState.EVOLUTION_DOMAIN))
    await seeding.putRecord(REVIEW_STATE_TABLE, 'corrupt-session', { turnsSinceMemory: 'not-a-number' })
    await seeding.close()
    // Counting wrapper: the domain facility reaches the medium through the
    // registry, so every open() attempt is observable here.
    let opens = 0
    const backend = {
      kv: {
        open: async (descriptor: KvUnitDescriptor) => {
          opens += 1
          return inner.kv.open(descriptor)
        },
      },
      close: () => inner.close(),
    }
    const ctx = new Context()
    await ctx.plugin(Storage)
    ctx.storage.backend.register('test-json', backend)
    ctx.provide(storageBackendServiceKey('test-json'), backend)
    await ctx.plugin(DomainFacility, { backend: 'test-json' })
    await ctx.plugin(EvolutionStateStorageRegistry)
    await ctx.plugin(DomainState)
    const provider = ctx.evolutionStateStorage.provider('domain')
    await expect(provider.loadReviewState('s1')).rejects.toThrow(/does not match its schema/)
    // Deterministic: the record re-reads identically every attempt, so the
    // 3-attempt budget only re-ran the whole-domain loadAll behind ~315ms of
    // backoff. Transient failures (no storage code) still retry — see P1-4.
    expect(opens).toBe(1)
  })

})
