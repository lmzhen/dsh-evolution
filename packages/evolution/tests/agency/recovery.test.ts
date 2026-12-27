import assert from 'node:assert/strict'
import test from 'node:test'
import { TaskCoordinator, MemoryRunLedger } from '../../src/agency/index.ts'
import type { TaskExecutorPort } from '../../src/agency/index.ts'
import { registerTaskChild, isTaskChildSession } from '../../src/agency/index.ts'
import { human, freshVault } from '../vault/helpers.ts'
import { openVault } from '../../src/vault/vault.ts'
import { VaultRunLedger } from '../../src/vault/run-ledger.ts'

const start = { actor: human, origin: 'cli' as const, sessionId: 'session-root' }

function fakePort(): TaskExecutorPort {
  return {
    available: () => true,
    async start() { return { childSessionId: 'child-new', result: new Promise(() => {}), cancel: () => {} } },
  }
}

test('WP8 coordinator recovers expired orphan running rows after restart, frees the concurrency slot and unregisters the child', async () => {
  const store = new MemoryRunLedger()
  const now = 10_000_000
  store.insert({
    id: 'run_orphan', kind: 'review.deep', status: 'running', actor: human, origin: 'cli',
    trigger: 'session-command', sessionId: 'session-root', input: {}, createdAt: now - 10_000, timeoutAt: now - 1, childSessionId: 'child-orphan',
  })
  registerTaskChild('child-orphan')
  const coordinator = new TaskCoordinator({ executor: fakePort(), store, now: () => now })
  assert.equal(coordinator.isChildOfRunningRun('child-orphan'), false, 'orphan child registration is removed when recovery runs')
  assert.equal(isTaskChildSession('child-orphan'), false)
  const done = await coordinator.wait('run_orphan')
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_INTERRUPTED')
  assert.equal(done.error?.params?.reason, 'orphan-running')
  const handle = await coordinator.start('review.deep', {}, start)
  assert.equal(handle.status, 'running', 'restart no longer blocks the single-concurrency slot')
  assert.notEqual(handle.runId, 'run_orphan')
  assert.equal(coordinator.get('run_orphan')?.status, 'failed')
})

test('WP8 coordinator keeps a live in-process run active and enforces maxConcurrent', async () => {
  const store = new MemoryRunLedger()
  const coordinator = new TaskCoordinator({ executor: fakePort(), store })
  const first = await coordinator.start('review.deep', {}, start)
  assert.equal(first.status, 'running')
  assert.equal(coordinator.get(first.runId)?.status, 'running')
  await assert.rejects(() => coordinator.start('review.deep', {}, start), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'busy')
  await coordinator.cancel(first.runId)
})

test('WP8/WP5 coordinator leaves an unexpired running peer row alone and recovers it only after its lease expires', async () => {
  const store = new MemoryRunLedger()
  let now = 10_000_000
  store.insert({
    id: 'run_peer', kind: 'review.deep', status: 'running', actor: human, origin: 'cli',
    trigger: 'session-command', sessionId: 'session-root', input: {}, createdAt: now - 10_000, timeoutAt: now + 60_000, childSessionId: 'child-peer',
  })
  registerTaskChild('child-peer')
  const coordinator = new TaskCoordinator({ executor: fakePort(), store, now: () => now })
  assert.equal(coordinator.isChildOfRunningRun('child-peer'), true, 'an unexpired foreign lease is still live')
  assert.equal(isTaskChildSession('child-peer'), true)
  assert.equal((await coordinator.wait('run_peer')).status, 'running', 'wait reports the live snapshot instead of killing it')
  assert.equal(coordinator.get('run_peer')?.status, 'running')
  await assert.rejects(() => coordinator.start('review.deep', {}, start), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'busy')
  assert.equal(coordinator.get('run_peer')?.status, 'running')
  now += 60_001
  assert.equal(coordinator.isChildOfRunningRun('child-peer'), false, 'once the lease expires with no heartbeat the row is recovered')
  assert.equal(isTaskChildSession('child-peer'), false)
  const done = await coordinator.wait('run_peer')
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_INTERRUPTED')
  const handle = await coordinator.start('review.deep', {}, start)
  assert.equal(handle.status, 'running')
  await coordinator.cancel(handle.runId)
})

test('F2 two coordinators sharing one run store never recover each other\'s live run', async () => {
  const store = new MemoryRunLedger()
  let release!: (value: unknown) => void
  const executor: TaskExecutorPort = {
    available: () => true,
    async start() {
      return { childSessionId: 'child-shared', result: new Promise<unknown>((resolve) => { release = resolve }), cancel: () => {} }
    },
  }
  const owner = new TaskCoordinator({ executor, store })
  const peer = new TaskCoordinator({ executor, store })
  const handle = await owner.start('review.deep', { skillIds: ['alpha'] }, start)
  assert.equal(store.get(handle.runId)?.status, 'running')
  assert.equal(peer.isChildOfRunningRun('child-shared'), true)
  assert.equal(peer.runForChildSession('child-shared')?.id, handle.runId)
  assert.equal(peer.list()[0]?.status, 'running')
  await assert.rejects(() => peer.start('review.deep', { skillIds: ['alpha'] }, start), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'busy')
  assert.equal(store.get(handle.runId)?.status, 'running')
  const waiting = peer.wait(handle.runId)
  release({ summary: 'shared store ok', findings: [] })
  const [fromOwner, fromPeer] = await Promise.all([owner.wait(handle.runId), waiting])
  assert.equal(fromOwner.status, 'completed')
  assert.equal(fromPeer.status, 'completed')
  assert.deepEqual(fromPeer.result, { summary: 'shared store ok', findings: [] })
  assert.equal(store.get(handle.runId)?.status, 'completed')
  const second = await owner.start('review.deep', { skillIds: ['alpha'] }, start)
  await peer.cancel(second.runId)
  assert.equal(store.get(second.runId)?.status, 'aborted')
  assert.equal((await owner.wait(second.runId)).status, 'aborted')
})

test('F3 lease tick detects a row finished by another writer and settles local waiters without overwriting it', async () => {
  const store = new MemoryRunLedger()
  let cancelCalls = 0
  const executor: TaskExecutorPort = {
    available: () => true,
    async start() { return { childSessionId: 'child-tick', result: new Promise<unknown>(() => {}), cancel: () => { cancelCalls += 1 } } },
  }
  const coordinator = new TaskCoordinator({ executor, store, timeoutMsOverride: 120 })
  const handle = await coordinator.start('review.deep', { skillIds: ['alpha'] }, start)
  assert.equal(coordinator.isChildOfRunningRun('child-tick'), true)
  const waiting = coordinator.wait(handle.runId)
  assert.equal(store.update(handle.runId, { status: 'failed', finishedAt: 123, error: { code: 'JOB_INTERRUPTED', params: { kind: 'review.deep', reason: 'lease-expired' } } }), true)
  const done = await Promise.race([waiting, new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))])
  assert.notEqual(done, null, 'the lease tick settles the pending local waiter once the row is terminal elsewhere')
  assert.equal(done?.status, 'failed')
  assert.equal(done?.error?.code, 'JOB_INTERRUPTED')
  assert.equal(done?.error?.params?.reason, 'lease-expired')
  assert.equal(cancelCalls, 1, 'the local activation is cancelled and unregistered')
  assert.equal(isTaskChildSession('child-tick'), false)
  await new Promise((resolve) => setTimeout(resolve, 160))
  assert.equal(cancelCalls, 1, 'local timers are cleaned: the business timeout does not fire after the row settled elsewhere')
  assert.equal(store.update(handle.runId, { status: 'completed' }), false, 'the terminal row is never rewritten')
  assert.equal(store.get(handle.runId)?.error?.params?.reason, 'lease-expired')
})

test('VaultRunLedger persists task runs, child-session binding and outcomes across reopen', async () => {
  const { dir, io, vault, root, heldRoot } = await freshVault()
  let resolveResult!: (value: unknown) => void
  const store = new VaultRunLedger(vault)
  const executor: TaskExecutorPort = {
    available: () => true,
    async start() {
      return { childSessionId: 'child-run-store', result: new Promise<unknown>((resolve) => { resolveResult = resolve }), cancel: () => {} }
    },
  }
  const coordinator = new TaskCoordinator({ executor, store })
  const handle = await coordinator.start('review.deep', { skillIds: ['alpha'] }, start)
  const running = store.get(handle.runId)
  assert.equal(running?.status, 'running')
  assert.equal(running?.origin, 'cli')
  assert.equal(running?.sessionId, 'session-root')
  assert.equal(running?.childSessionId, 'child-run-store')
  assert.equal(store.findRunningByChildSession('child-run-store')?.id, handle.runId)
  assert.equal(coordinator.isChildOfRunningRun('child-run-store'), true)
  assert.equal(store.list().length, 1)
  resolveResult({ summary: 'persisted', findings: [] })
  const done = await coordinator.wait(handle.runId)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.result, { summary: 'persisted', findings: [] })
  assert.equal(store.findRunningByChildSession('child-run-store'), null)
  vault.close()
  const reopened = await openVault({ root, io, heldRoot })
  const persisted = new VaultRunLedger(reopened).get(handle.runId)
  assert.equal(persisted?.status, 'completed')
  assert.deepEqual(persisted?.result, { summary: 'persisted', findings: [] })
  assert.equal(persisted?.timeoutAt, done.timeoutAt)
  reopened.close()
  void dir
})

test('VaultRunLedger heartbeat extends timeoutAt only while the run is running', async () => {
  const { vault } = await freshVault()
  const store = new VaultRunLedger(vault)
  const now = Date.now()
  const id = 'run_heartbeat_probe'
  store.insert({ id, kind: 'review.deep', status: 'running', actor: human, origin: 'cli', trigger: 'session-command', sessionId: 's1', input: { skillIds: [] }, createdAt: now, timeoutAt: now - 1 })
  assert.equal(store.heartbeat?.(id, 60_000), true)
  const renewed = store.get(id)!
  assert.ok(renewed.timeoutAt >= now + 59_000)
  assert.equal(store.update(id, { status: 'completed', finishedAt: now }), true)
  const finishedAt = store.get(id)!.timeoutAt
  assert.equal(store.heartbeat?.(id, 90_000), false)
  assert.equal(store.get(id)!.timeoutAt, finishedAt)
  assert.equal(store.update(id, { status: 'aborted', finishedAt: now + 1 }), false, 'a terminal row is never rewritten by a late update')
  assert.equal(store.get(id)!.status, 'completed')
  assert.throws(() => store.heartbeat?.(id, 0), (error: { code?: string }) => error.code === 'INVALID_INPUT')
  assert.equal(vault.db.db.prepare("UPDATE runs SET status = 'interrupted' WHERE id = ?").run(id).changes, 1)
  assert.equal(store.heartbeat?.(id, 90_000), false)
  const interrupted = vault.db.getRun(id)!
  assert.equal(interrupted.status, 'interrupted')
  assert.equal(interrupted.timeoutAt, finishedAt)
  const reaped = store.get(id)
  assert.equal(reaped?.status, 'failed', 'a reaped row is visible as a terminal failed run, not hidden')
  assert.equal(reaped?.error?.code, 'JOB_INTERRUPTED')
  assert.equal(reaped?.error?.params?.reason, 'lease-expired')
  assert.equal(store.update(id, { status: 'completed', result: { summary: 'late', findings: [] } }), false)
  assert.equal(vault.db.getRun(id)!.status, 'interrupted')
  vault.close()
})

test('F2 two coordinators over one VaultRunLedger keep each other\'s live task alive until it completes', async () => {
  const { vault } = await freshVault()
  const store = new VaultRunLedger(vault)
  let settle!: (value: unknown) => void
  const executor: TaskExecutorPort = {
    available: () => true,
    async start() {
      return { childSessionId: 'child-vault-shared', result: new Promise<unknown>((resolve) => { settle = resolve }), cancel: () => {} }
    },
  }
  const reviewRow = new TaskCoordinator({ executor, store, timeoutMsOverride: 60_000 })
  const curatorRow = new TaskCoordinator({ executor, store, timeoutMsOverride: 60_000 })
  const handle = await reviewRow.start('review.deep', { skillIds: ['alpha'] }, start)
  assert.equal(store.get(handle.runId)?.status, 'running')
  assert.equal(curatorRow.isChildOfRunningRun('child-vault-shared'), true)
  await assert.rejects(() => curatorRow.start('review.deep', { skillIds: ['alpha'] }, start), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'busy')
  assert.equal(store.get(handle.runId)?.status, 'running', 'an unrelated row coordinator must not reclassify the live run as an orphan')
  settle({ summary: 'vault shared ok', findings: [] })
  const done = await reviewRow.wait(handle.runId)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.result, { summary: 'vault shared ok', findings: [] })
  vault.close()
})

test('F3 a late task finish never overwrites a row already reaped as interrupted; local wait settles with the stored terminal', async () => {
  const { vault } = await freshVault()
  const store = new VaultRunLedger(vault)
  let settle!: (value: unknown) => void
  let cancelCalls = 0
  const executor: TaskExecutorPort = {
    available: () => true,
    async start() {
      return { childSessionId: 'child-reaped', result: new Promise<unknown>((resolve) => { settle = resolve }), cancel: () => { cancelCalls += 1 } }
    },
  }
  const coordinator = new TaskCoordinator({ executor, store, timeoutMsOverride: 60_000 })
  const handle = await coordinator.start('review.deep', { skillIds: ['alpha'] }, start)
  vault.db.runTransaction(() => { vault.db.updateRun(handle.runId, { status: 'interrupted', finishedAt: Date.now(), error: { reason: 'lease-expired' } }) })
  settle({ summary: 'late result', findings: [] })
  const done = await coordinator.wait(handle.runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_INTERRUPTED')
  assert.equal(done.error?.params?.reason, 'lease-expired')
  assert.equal(isTaskChildSession('child-reaped'), false, 'the reaped run child registration is removed')
  const record = vault.db.getRun(handle.runId)!
  assert.equal(record.status, 'interrupted', 'late completion must not overwrite the reaped terminal row')
  assert.equal(record.result, undefined)
  assert.equal(cancelCalls, 1, 'the local activation is cancelled when the stored row is already terminal')
  assert.equal(store.update(handle.runId, { status: 'completed', result: { summary: 'late result', findings: [] } }), false)
  assert.equal(vault.db.getRun(handle.runId)!.status, 'interrupted')
  vault.close()
})
