import test from 'node:test'
import assert from 'node:assert/strict'
import { createCursorCache, type CursorPage, type CursorQueryDef } from '../../src/client/core/cursor.ts'
import type { Result } from '../../src/client/core/errors.ts'

interface Row { readonly id: string }
function paged(): { def: CursorQueryDef<undefined, Row>; resolve(r: Result<CursorPage<Row>>): void; loads: number; nexts: number } {
  const state = { loads: 0, nexts: 0, pending: undefined as ((r: Result<CursorPage<Row>>) => void) | undefined }
  const def: CursorQueryDef<undefined, Row> = { id: 'p', tags: ['merge'], key: () => 'p', load: () => { state.loads += 1; return new Promise((res) => { state.pending = res }) }, next: () => { state.nexts += 1; return new Promise((res) => { state.pending = res }) } }
  return { def, resolve: (r) => { assert.ok(state.pending); state.pending(r); state.pending = undefined }, get loads() { return state.loads }, get nexts() { return state.nexts } }
}
const api = {} as never
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const page = (ids: string[], nextCursor: string | null): Result<CursorPage<Row>> => ({ ok: true, data: { rows: ids.map((id) => ({ id })), nextCursor } })

test('cursor: load first page, load more appends and dedupes, no more when nextCursor null', async () => {
  const p = paged(); const cache = createCursorCache({ api, now: () => 1 })
  const rel = cache.retain(p.def, undefined); assert.equal(cache.peek('p')?.loading, true)
  p.resolve(page(['a', 'b'], 'c1')); await tick()
  assert.deepEqual(cache.peek<Row>('p')?.rows.map((r) => r.id), ['a', 'b']); assert.equal(cache.peek('p')?.nextCursor, 'c1')
  cache.loadMore(p.def, undefined); assert.equal(cache.peek('p')?.loadingMore, true)
  p.resolve(page(['b', 'c'], null)); await tick()
  assert.deepEqual(cache.peek<Row>('p')?.rows.map((r) => r.id), ['a', 'b', 'c']); assert.equal(cache.peek('p')?.nextCursor, null)
  cache.loadMore(p.def, undefined); assert.equal(p.nexts, 1); rel()
})

test('cursor: refresh keeps old pages while refreshing; failure keeps old pages and nextCursor with refreshFailure', async () => {
  const p = paged(); const cache = createCursorCache({ api, now: () => 1 })
  const rel = cache.retain(p.def, undefined); p.resolve(page(['a'], 'c1')); await tick()
  cache.refresh(p.def, undefined)
  assert.equal(cache.peek('p')?.refreshing, true); assert.deepEqual(cache.peek<Row>('p')?.rows.map((r) => r.id), ['a'])
  p.resolve({ ok: false, failure: { kind: 'network', status: 0 } }); await tick()
  const s = cache.peek<Row>('p'); assert.deepEqual(s?.rows.map((r) => r.id), ['a']); assert.equal(s?.nextCursor, 'c1'); assert.ok(s?.refreshFailure); assert.equal(s?.refreshing, false); rel()
})

test('cursor: loadMore failure keeps rows and reports moreFailure; refresh interrupts pending loadMore', async () => {
  const p = paged(); const cache = createCursorCache({ api, now: () => 1 })
  const rel = cache.retain(p.def, undefined); p.resolve(page(['a'], 'c1')); await tick()
  cache.loadMore(p.def, undefined); assert.equal(cache.peek('p')?.loadingMore, true)
  p.resolve({ ok: false, failure: { kind: 'server', status: 500 } }); await tick()
  assert.equal(cache.peek('p')?.loadingMore, false); assert.ok(cache.peek('p')?.moreFailure); assert.deepEqual(cache.peek<Row>('p')?.rows.map((r) => r.id), ['a'])
  cache.loadMore(p.def, undefined); p.resolve(page(['b'], null)); await tick()
  assert.deepEqual(cache.peek<Row>('p')?.rows.map((r) => r.id), ['a', 'b']); assert.equal(cache.peek('p')?.moreFailure, undefined)
  // pending loadMore is dropped when refresh begins
  const p2 = paged(); const c2 = createCursorCache({ api, now: () => 1 }); const r2 = c2.retain(p2.def, undefined); p2.resolve(page(['x'], 'n')); await tick()
  c2.loadMore(p2.def, undefined); c2.refresh(p2.def, undefined)
  assert.equal(c2.peek('p')?.loadingMore, false)
  p2.resolve(page(['y'], null)); await tick()
  assert.deepEqual(c2.peek<Row>('p')?.rows.map((r) => r.id), ['y']); assert.equal(c2.peek('p')?.loadingMore, false); r2()
})

test('cursor: release+re-retain uses cache; invalidate observed refreshes; unobserved drops cache', async () => {
  const p = paged(); const cache = createCursorCache({ api, now: () => 1 })
  const rel = cache.retain(p.def, undefined); p.resolve(page(['a'], null)); await tick(); rel()
  const rel2 = cache.retain(p.def, undefined); await tick(); assert.equal(p.loads, 1)
  cache.invalidate(['merge']); assert.equal(p.loads, 2); p.resolve(page(['b'], null)); await tick(); assert.deepEqual(cache.peek<Row>('p')?.rows.map((r) => r.id), ['b']); rel2()
  cache.invalidate(['merge']); assert.equal(cache.peek('p'), undefined)
})
