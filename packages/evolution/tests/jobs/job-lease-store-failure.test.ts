import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JobManager, MemoryRunStore } from '../../src/jobs/manager.ts'
import type { SubagentPort } from '../../src/jobs/types.ts'
import { human } from '../vault/helpers.ts'

/** A run store that starts throwing on every call once closed, like a vault whose DB was closed at runtime teardown. */
class ClosingStore extends MemoryRunStore {
  closed = false
  beats = 0
  calls = 0
  override get(id: string) {
    this.calls += 1
    if (this.closed) throw new Error('store unavailable')
    return super.get(id)
  }
  override list(limit?: number) {
    this.calls += 1
    if (this.closed) throw new Error('store unavailable')
    return super.list(limit)
  }
  override update(id: string, patch: Parameters<MemoryRunStore['update']>[1]): boolean {
    this.calls += 1
    if (this.closed) throw new Error('store unavailable')
    return super.update(id, patch)
  }
  override heartbeat(id: string, _ttlMs: number): boolean {
    this.calls += 1
    if (this.closed) throw new Error('store unavailable')
    this.beats += 1
    return super.get(id)?.status === 'running'
  }
}

test('JobManager lease renewal and timeout abort stay contained when the run store becomes unavailable', async () => {
  const store = new ClosingStore()
  let signal: AbortSignal | undefined
  const subagent: SubagentPort = {
    available: () => true,
    async activate(request) {
      signal = request.signal
      return { result: new Promise<unknown>((_, reject) => { request.signal.addEventListener('abort', () => reject(new Error('aborted'))) }) }
    },
  }
  const manager = new JobManager({ subagent, store, timeoutMsOverride: 60 })
  const handle = await manager.startJob('review.deep', { skillIds: ['alpha'] }, { actor: human, origin: 'cli', sessionId: 'session-lease' })
  store.closed = true
  const done = await Promise.race([
    manager.wait(handle.runId),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_000)),
  ])
  assert.notEqual(done, null, 'the local waiter settles at the deadline instead of hanging when the store is unreadable')
  assert.equal(done?.status, 'failed')
  assert.equal(done?.error?.code, 'JOB_UNAVAILABLE')
  assert.equal(done?.error?.params?.reason, 'store-unavailable')
  assert.equal(typeof done?.finishedAt, 'number')
  assert.equal(signal?.aborted, true, 'the business deadline still aborts the subagent without a store')
  assert.equal(store.beats, 0, 'no renewal reaches a closed store')
  await new Promise((resolve) => setTimeout(resolve, 0))
  const callsAtSettlement = store.calls
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(store.calls, callsAtSettlement, 'local timers/active entry are cleaned: nothing polls the closed store after settlement')
})
