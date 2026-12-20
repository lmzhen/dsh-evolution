/**
 * The query cache (`store.ts`): one resource per op+params, first-load failure retryable, refresh
 * keeps data and records lastFailure, stale answers never overwrite newer state, and invalidation
 * cancels in-flight reads and bumps the epoch so mounted views read again.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createResourceStore } from '../../src/client/store.ts'
import type { Result } from '../../src/client/errors.ts'

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => { resolve = res })
  return { promise, resolve }
}
const ok = <T,>(data: T): Result<T> => ({ ok: true, data, rev: 1 })
const bad = <T,>(code: string): Result<T> => ({ ok: false, failure: { kind: 'refused', code } })

test('store: ensure loads once, caches by key and notifies subscribers', async () => {
  const store = createResourceStore()
  const first = deferred<Result<number>>()
  let calls = 0
  let notifications = 0
  const off = store.subscribe(() => { notifications += 1 })
  store.ensure('a', () => { calls += 1; return first.promise })
  store.ensure('a', () => { calls += 1; return Promise.resolve(ok(2)) })
  assert.equal(calls, 1, 'a second ensure while the first load is in flight is a no-op')
  assert.equal(store.resource<number>('a')?.phase, 'loading')
  first.resolve(ok(1))
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(store.resource<number>('a')?.phase, 'ready')
  assert.equal(store.resource<number>('a')?.data, 1)
  store.ensure('a', () => Promise.resolve(ok(3)))
  assert.equal(calls, 1, 'an already-loaded key is not read again')
  assert.ok(notifications >= 2)
  off()
})

test('store: a first-read failure is retryable and does not turn into an empty ready state', async () => {
  const store = createResourceStore()
  store.ensure('list', () => Promise.resolve(bad<number[]>('SERVICE_UNAVAILABLE')))
  await new Promise(resolve => setTimeout(resolve, 0))
  const failed = store.resource<number[]>('list')
  assert.equal(failed?.phase, 'failed')
  assert.equal(failed?.data, undefined, 'failed read has no data (failure ≠ empty list)')
  assert.equal(failed?.failure?.code, 'SERVICE_UNAVAILABLE')
  store.reload('list', () => Promise.resolve(ok([1, 2])))
  assert.equal(store.resource('list')?.phase, 'loading')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(store.resource<number[]>('list')?.data, [1, 2])
  assert.equal(store.resource('list')?.failure, undefined)
})

test('store: refresh keeps readable data; a failed refresh records lastFailure instead of blanking the page', async () => {
  const store = createResourceStore()
  store.ensure('view', () => Promise.resolve(ok({ n: 1 })))
  await new Promise(resolve => setTimeout(resolve, 0))
  const pending = deferred<Result<{ n: number }>>()
  store.reload('view', () => pending.promise)
  assert.equal(store.resource<{ n: number }>('view')?.refreshing, true)
  assert.deepEqual(store.resource<{ n: number }>('view')?.data, { n: 1 }, 'data stays visible while refreshing')
  pending.resolve(bad('HOME_BUSY'))
  await new Promise(resolve => setTimeout(resolve, 0))
  const after = store.resource<{ n: number }>('view')
  assert.equal(after?.phase, 'ready')
  assert.deepEqual(after?.data, { n: 1 })
  assert.equal(after?.lastFailure?.code, 'HOME_BUSY')
  assert.equal(after?.refreshing, false)
  // A later successful refresh clears the recorded failure.
  store.reload('view', () => Promise.resolve(ok({ n: 2 })))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(store.resource<{ n: number }>('view')?.data, { n: 2 })
  assert.equal(store.resource('view')?.lastFailure, undefined)
})

test('store: a stale answer (superseded by a newer load) never overwrites the newer state', async () => {
  const store = createResourceStore()
  const first = deferred<Result<string>>()
  const second = deferred<Result<string>>()
  store.ensure('k', () => first.promise)
  store.reload('k', () => second.promise)
  second.resolve(ok('new'))
  await new Promise(resolve => setTimeout(resolve, 0))
  first.resolve(ok('old'))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(store.resource<string>('k')?.data, 'new')
})

test('store: invalidation drops matching keys, bumps the epoch, keeps others and cancels in-flight reads', async () => {
  const store = createResourceStore()
  store.ensure('skills.list', () => Promise.resolve(ok(['a'])))
  store.ensure('approval.pending', () => Promise.resolve(ok(1)))
  await new Promise(resolve => setTimeout(resolve, 0))
  const epoch0 = store.getState().epoch
  const slow = deferred<Result<string>>()
  store.reload('skills.list', () => slow.promise)
  store.invalidate(['skills.'])
  assert.equal(store.getState().epoch, epoch0 + 1)
  assert.equal(store.resource('skills.list'), undefined, 'matching key dropped')
  assert.equal(store.resource<number>('approval.pending')?.data, 1, 'non-matching key kept')
  slow.resolve(ok('late'))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(store.resource('skills.list'), undefined, 'an in-flight answer after invalidation is ignored')
  store.invalidate()
  assert.equal(store.resource('approval.pending'), undefined)
  assert.equal(store.getState().epoch, epoch0 + 2)
})

test('WP6 S2 UI-13: per-key subscriptions ignore unrelated resource updates and invalidations', async () => {
  const store = createResourceStore()
  let aCalls = 0
  let epochCalls = 0
  const offA = store.subscribeKey('a', () => { aCalls += 1 })
  const offEpoch = store.subscribe(() => { epochCalls += 1 })
  store.ensure('b', () => Promise.resolve(ok(2)))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(aCalls, 0)
  store.ensure('a', () => Promise.resolve(ok(1)))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(aCalls, 2)
  const before = aCalls
  store.invalidate(['unrelated.'])
  assert.equal(aCalls, before)
  const callsBeforeA = epochCalls
  store.invalidate(['a'])
  assert.equal(aCalls, before + 1)
  assert.ok(epochCalls > callsBeforeA)
  offA()
  offEpoch()
})
