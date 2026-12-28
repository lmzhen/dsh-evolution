import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuxQueue } from '../../src/domain/review/aux-queue.ts'
import { TurnAccumulatorStore } from '../../src/domain/review/turn-accumulator-store.ts'

test('WP7 P2-10: aux queue caps global in-flight runs at 8 and drains queued sessions', async () => {
  const gates: Array<() => void> = []
  let active = 0
  let maxActive = 0
  let started = 0
  const deliver = async (_input: unknown): Promise<void> => {
    active += 1
    started += 1
    maxActive = Math.max(maxActive, active)
    await new Promise<void>(resolve => { gates.push(resolve) })
    active -= 1
  }
  const queue = createAuxQueue({
    review: { isReviewRunActive: () => false } as never,
    signal: new AbortController().signal,
    get: () => undefined,
    diagnostics: () => {},
    deliver: deliver as never,
  })
  const pushes = Array.from({ length: 10 }, (_, i) => queue.push('s' + String(i), {} as never, i, []))
  let done = false
  void Promise.all(pushes).then(() => { done = true })
  let steps = 0
  while (!done && steps < 100) {
    await new Promise(resolve => setTimeout(resolve, 0))
    const gate = gates.shift()
    if (gate !== undefined) gate()
    steps += 1
  }
  assert.equal(done, true)
  assert.equal(maxActive, 8)
  assert.equal(started, 10)
  assert.equal(active, 0)
})

test('aux queue forwards the frozen parent prefix to delivery', async () => {
  const seen: Array<{ prefix?: unknown }> = []
  const queue = createAuxQueue({
    review: { isReviewRunActive: () => false } as never,
    signal: new AbortController().signal,
    get: () => undefined,
    diagnostics: () => {},
    deliver: (async (input: { prefix?: unknown }) => { seen.push(input) }) as never,
  })
  const prefix = { marker: 'frozen-prefix' }
  await queue.push('s', {} as never, 1, [], undefined, prefix)
  assert.equal(seen.length, 1)
  assert.equal(seen[0]?.prefix, prefix)
})

test('WP7 P2-10: TurnAccumulatorStore prunes TTL-expired and oldest-over-cap sessions on set', () => {
  const originalNow = Date.now
  let now = 1_000
  Date.now = () => now
  try {
    const store = new TurnAccumulatorStore<number>(100, 2)
    store.set('a', 1)
    assert.equal(store.get('a'), 1)
    now += 101
    store.set('b', 2)
    assert.equal(store.has('a'), false)
    assert.equal(store.get('b'), 2)
    const capped = new TurnAccumulatorStore<number>(1_000_000, 2)
    capped.set('x', 1); now += 1; capped.set('y', 2); now += 1; capped.set('z', 3)
    assert.equal(capped.size, 2)
    assert.equal(capped.has('x'), false)
    assert.equal(capped.get('y'), 2)
    assert.equal(capped.get('z'), 3)
    capped.delete('y')
    assert.equal(capped.has('y'), false)
  } finally { Date.now = originalNow }
})
