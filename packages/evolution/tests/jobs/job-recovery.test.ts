import assert from 'node:assert/strict'
import test from 'node:test'
import { JobManager, MemoryRunStore } from '../../src/jobs/manager.ts'
import { registerJobChild, isJobChildSession } from '../../src/jobs/active-children.ts'
import type { SubagentPort } from '../../src/jobs/types.ts'
import { human } from '../vault/helpers.ts'

const start = { actor: human, origin: 'cli' as const, sessionId: 'session-root' }
function fakePort(): SubagentPort {
  return {
    available: () => true,
    async activate() { return { childSessionId: 'child-new', result: new Promise(() => {}), cancel: () => {} } },
  }
}

test('WP8 JobManager recovers expired orphan running rows after restart, frees concurrency slot and unregisters child', async () => {
  const store = new MemoryRunStore()
  const now = 10_000_000
  store.insert({
    id: 'run_orphan', kind: 'review.deep', status: 'running', actor: human, origin: 'cli',
    trigger: 'session-command', sessionId: 'session-root', input: {}, createdAt: now - 10_000, timeoutAt: now - 1, childSessionId: 'child-orphan',
  })
  registerJobChild('child-orphan')
  const manager = new JobManager({ subagent: fakePort(), store, now: () => now })
  assert.equal(manager.isChildOfRunningRun('child-orphan'), false, 'orphan child registration is removed when recovery runs')
  assert.equal(isJobChildSession('child-orphan'), false)
  const done = await manager.wait('run_orphan')
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_INTERRUPTED')
  assert.equal(done.error?.params?.reason, 'orphan-running')
  const handle = await manager.startJob('review.deep', {}, start)
  assert.equal(handle.status, 'running', 'restart no longer blocks the single-concurrency slot')
  assert.notEqual(handle.runId, 'run_orphan')
  assert.equal(manager.get('run_orphan')?.status, 'failed')
})

test('WP8 JobManager keeps a live in-process run active and still enforces maxConcurrent', async () => {
  const store = new MemoryRunStore()
  const manager = new JobManager({ subagent: fakePort(), store })
  const first = await manager.startJob('review.deep', {}, start)
  assert.equal(first.status, 'running')
  assert.equal(manager.get(first.runId)?.status, 'running')
  await assert.rejects(() => manager.startJob('review.deep', {}, start), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'busy')
  await manager.cancel(first.runId)
})

test('WP8/WP5 JobManager leaves an unexpired running row alone (live peer heartbeat) and recovers it only after expiry', async () => {
  const store = new MemoryRunStore()
  let now = 10_000_000
  store.insert({
    id: 'run_peer', kind: 'review.deep', status: 'running', actor: human, origin: 'cli',
    trigger: 'session-command', sessionId: 'session-root', input: {}, createdAt: now - 10_000, timeoutAt: now + 60_000, childSessionId: 'child-peer',
  })
  registerJobChild('child-peer')
  const manager = new JobManager({ subagent: fakePort(), store, now: () => now })
  assert.equal(manager.isChildOfRunningRun('child-peer'), true, 'an unexpired foreign lease is still live')
  assert.equal(isJobChildSession('child-peer'), true)
  assert.equal((await manager.wait('run_peer')).status, 'running', 'wait reports the live snapshot instead of killing it')
  assert.equal(manager.get('run_peer')?.status, 'running')
  await assert.rejects(() => manager.startJob('review.deep', {}, start), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'busy')
  assert.equal(manager.get('run_peer')?.status, 'running')
  now += 60_001
  assert.equal(manager.isChildOfRunningRun('child-peer'), false, 'once the lease expires with no heartbeat the row is recovered')
  assert.equal(isJobChildSession('child-peer'), false)
  const done = await manager.wait('run_peer')
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_INTERRUPTED')
  const handle = await manager.startJob('review.deep', {}, start)
  assert.equal(handle.status, 'running')
  await manager.cancel(handle.runId)
})

test('F2 two JobManagers sharing one run store never recover each other\'s live run', async () => {
  const store = new MemoryRunStore()
  let release!: (value: unknown) => void
  const subagent: SubagentPort = {
    available: () => true,
    async activate() {
      return { childSessionId: 'child-shared', result: new Promise<unknown>((resolve) => { release = resolve }), cancel: () => {} }
    },
  }
  const owner = new JobManager({ subagent, store })
  const peer = new JobManager({ subagent, store })
  const handle = await owner.startJob('review.deep', { skillIds: ['alpha'] }, start)
  assert.equal(store.get(handle.runId)?.status, 'running')
  // Any lookup or capacity probe on another row's manager must see the live run, not reclassify it as an orphan.
  assert.equal(peer.isChildOfRunningRun('child-shared'), true)
  assert.equal(peer.runForChildSession('child-shared')?.id, handle.runId)
  assert.equal(peer.list()[0]?.status, 'running')
  await assert.rejects(() => peer.startJob('review.deep', { skillIds: ['alpha'] }, start), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'busy')
  assert.equal(store.get(handle.runId)?.status, 'running')
  const waiting = peer.wait(handle.runId)
  release({ summary: 'shared store ok', findings: [] })
  const [fromOwner, fromPeer] = await Promise.all([owner.wait(handle.runId), waiting])
  assert.equal(fromOwner.status, 'completed')
  assert.equal(fromPeer.status, 'completed')
  assert.deepEqual(fromPeer.result, { summary: 'shared store ok', findings: [] })
  assert.equal(store.get(handle.runId)?.status, 'completed')
  const second = await owner.startJob('review.deep', { skillIds: ['alpha'] }, start)
  await peer.cancel(second.runId)
  assert.equal(store.get(second.runId)?.status, 'aborted')
  assert.equal((await owner.wait(second.runId)).status, 'aborted')
})

test('F3 lease tick detects a row finished by another writer and settles local waiters without overwriting it', async () => {
  const store = new MemoryRunStore()
  let cancelCalls = 0
  const subagent: SubagentPort = {
    available: () => true,
    async activate() { return { childSessionId: 'child-tick', result: new Promise<unknown>(() => {}), cancel: () => { cancelCalls += 1 } } },
  }
  const manager = new JobManager({ subagent, store, timeoutMsOverride: 120 })
  const handle = await manager.startJob('review.deep', { skillIds: ['alpha'] }, start)
  assert.equal(manager.isChildOfRunningRun('child-tick'), true)
  const waiting = manager.wait(handle.runId)
  // Another writer makes the row terminal (e.g. a reaper marking it interrupted/failed) while the local activation is still running.
  assert.equal(store.update(handle.runId, { status: 'failed', finishedAt: 123, error: { code: 'JOB_INTERRUPTED', params: { kind: 'review.deep', reason: 'lease-expired' } } }), true)
  const done = await Promise.race([waiting, new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))])
  assert.notEqual(done, null, 'the lease tick settles the pending local waiter once the row is terminal elsewhere')
  assert.equal(done?.status, 'failed')
  assert.equal(done?.error?.code, 'JOB_INTERRUPTED')
  assert.equal(done?.error?.params?.reason, 'lease-expired')
  assert.equal(cancelCalls, 1, 'the local activation is cancelled and unregistered')
  assert.equal(isJobChildSession('child-tick'), false)
  await new Promise((resolve) => setTimeout(resolve, 160))
  assert.equal(cancelCalls, 1, 'local timers are cleaned: the business timeout does not fire after the row settled elsewhere')
  assert.equal(store.update(handle.runId, { status: 'completed' }), false, 'the terminal row is never rewritten')
  assert.equal(store.get(handle.runId)?.error?.params?.reason, 'lease-expired')
})
