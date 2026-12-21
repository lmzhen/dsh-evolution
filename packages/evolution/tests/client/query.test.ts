import test from 'node:test'
import assert from 'node:assert/strict'
import { createQueryClient, defineQuery, type QueryDef } from '../../src/client/core/query.ts'
import type { Result } from '../../src/client/core/errors.ts'

interface Ctl<T> { resolve(r: Result<T>): void; reject(e: unknown): void; signal: AbortSignal; calls: number }
function deferredQuery<T>(id = 'x'): { def: QueryDef<undefined, T>; ctl: () => Ctl<T>; loads: () => number } {
  let calls = 0; let pending: Ctl<T> | undefined
  const def = defineQuery<undefined, T>({ id, tags: ['skills'], key: () => id, load: (_api, _p, signal) => { calls += 1; return new Promise<Result<T>>((resolve, reject) => { pending = { resolve, reject, signal, calls } }) } })
  return { def, ctl: () => { assert.ok(pending); return pending }, loads: () => calls }
}
const api = {} as never
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

test('query: first retain loads once; two observers share one flight; release+retain uses cache without reload', async () => {
  const q = deferredQuery<number>(); const client = createQueryClient({ api, now: () => 100 })
  const rel1 = client.retain(q.def, undefined); const rel2 = client.retain(q.def, undefined)
  assert.equal(q.loads(), 1)
  q.ctl().resolve({ ok: true, data: 7 }); await tick()
  assert.equal(client.peek<number>('x')?.status, 'ready'); assert.equal(client.peek<number>('x')?.data, 7)
  rel1(); rel2()
  const rel3 = client.retain(q.def, undefined); await tick()
  assert.equal(q.loads(), 1); assert.equal(client.peek<number>('x')?.data, 7); rel3()
})

test('query: refresh keeps data and refreshing; failure keeps old data with refreshFailure', async () => {
  const q = deferredQuery<number>(); const client = createQueryClient({ api, now: () => 1 })
  const rel = client.retain(q.def, undefined); q.ctl().resolve({ ok: true, data: 1 }); await tick()
  client.refresh(q.def, undefined)
  assert.equal(client.peek<number>('x')?.data, 1); assert.equal(client.peek<number>('x')?.refreshing, true)
  q.ctl().resolve({ ok: false, failure: { kind: 'network', status: 0 } }); await tick()
  const s = client.peek<number>('x'); assert.equal(s?.data, 1); assert.equal(s?.refreshing, false); assert.ok(s?.refreshFailure); rel()
})

test('query: failed cache does not auto-retry on re-retain; retry recovers', async () => {
  const q = deferredQuery<number>(); const client = createQueryClient({ api, now: () => 1 })
  const rel = client.retain(q.def, undefined); q.ctl().resolve({ ok: false, failure: { kind: 'network', status: 0 } }); await tick(); rel()
  const rel2 = client.retain(q.def, undefined); await tick(); assert.equal(q.loads(), 1); assert.equal(client.peek<number>('x')?.status, 'failed')
  client.refresh(q.def, undefined); q.ctl().resolve({ ok: true, data: 2 }); await tick(); assert.equal(client.peek<number>('x')?.data, 2); rel2()
})

test('query: invalidate observed refreshes and clears stale after success (release+re-retain no reload)', async () => {
  const q = deferredQuery<number>(); const client = createQueryClient({ api, now: () => 1 })
  const rel = client.retain(q.def, undefined); q.ctl().resolve({ ok: true, data: 1 }); await tick()
  client.invalidate(['skills']); assert.equal(q.loads(), 2)
  q.ctl().resolve({ ok: true, data: 2 }); await tick(); rel()
  const rel2 = client.retain(q.def, undefined); await tick(); assert.equal(q.loads(), 2); assert.equal(client.peek<number>('x')?.data, 2); rel2()
})

test('query: invalidate failure clears stale: re-retain does not auto retry; explicit refresh still works', async () => {
  const q = deferredQuery<number>(); const client = createQueryClient({ api, now: () => 1 })
  const rel = client.retain(q.def, undefined); q.ctl().resolve({ ok: true, data: 1 }); await tick()
  client.invalidate(['skills']); q.ctl().resolve({ ok: false, failure: { kind: 'server', status: 500 } }); await tick(); rel()
  const rel2 = client.retain(q.def, undefined); await tick(); assert.equal(q.loads(), 2); assert.equal(client.peek<number>('x')?.data, 1); rel2()
  client.refresh(q.def, undefined); q.ctl().resolve({ ok: true, data: 3 }); await tick(); assert.equal(client.peek<number>('x')?.data, 3)
})

test('query: unobserved invalidate drops cache; old stale response is ignored; cancelled is not an error', async () => {
  const q = deferredQuery<number>(); const client = createQueryClient({ api, now: () => 1 })
  const rel = client.retain(q.def, undefined); q.ctl().resolve({ ok: true, data: 1 }); await tick(); rel()
  client.invalidate(['skills']); assert.equal(client.peek('x'), undefined)
  const rel2 = client.retain(q.def, undefined); const first = q.ctl(); client.invalidate(['skills']); const second = q.ctl()
  first.resolve({ ok: true, data: 99 }); await tick(); assert.equal(client.peek<number>('x')?.data, undefined)
  second.resolve({ ok: false, failure: { kind: 'cancelled', status: 0 } }); await tick(); assert.equal(client.peek<number>('x')?.failure, undefined); rel2()
})

test('query: dispose aborts in-flight and leaves no notification', async () => {
  const q = deferredQuery<number>(); const client = createQueryClient({ api, now: () => 1 })
  let notified = 0; client.subscribe('x', () => { notified += 1 })
  client.retain(q.def, undefined); const ctl = q.ctl(); const before = notified; client.dispose(); assert.equal(ctl.signal.aborted, true)
  ctl.resolve({ ok: true, data: 5 }); await tick(); assert.equal(notified, before); assert.equal(client.peek('x'), undefined)
})
