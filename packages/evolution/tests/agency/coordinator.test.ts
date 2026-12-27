import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TaskCoordinator, MemoryRunLedger, TASK_LIMITS, TASK_DEFINITIONS } from '../../src/agency/index.ts'
import { isTaskChildSession } from '../../src/agency/index.ts'
import type { TaskExecutionHandle, TaskExecutorPort, TaskProposalPort } from '../../src/agency/index.ts'
import { EvolutionError } from '../../src/shared/error.ts'
import { LIMITS } from '../../src/shared/limits.ts'
import { human } from '../vault/helpers.ts'
import { createFakeExecutor, deferred } from '../_support/task-fixtures.ts'

const actor = human
const startBase = { actor, origin: 'cli' as const, sessionId: 'session-root' }

function outputOf(): { summary: string; findings: Array<{ skillId: string; severity: 'warn'; message: string }> } {
  return { summary: 'one issue', findings: [{ skillId: 'demo', severity: 'warn', message: 'stale' }] }
}

test('coordinator requires a live session, an available executor and valid input', async () => {
  const empty = new TaskCoordinator()
  await assert.rejects(() => empty.start('review.deep', {}, { actor, origin: 'cli', sessionId: 's' }), (error: { code?: string }) => error.code === 'JOB_UNAVAILABLE')
  const fake = createFakeExecutor()
  const withExecutor = new TaskCoordinator({ executor: fake.port })
  await assert.rejects(() => withExecutor.start('review.deep', {}, { actor, origin: 'cli' }), (error: { code?: string }) => error.code === 'SESSION_REQUIRED')
  await assert.rejects(() => withExecutor.start('review.deep', { extra: true }, startBase), (error: { code?: string }) => error.code === 'INVALID_INPUT')
  await assert.rejects(() => withExecutor.start('unknown.job', {}, startBase), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'unknown-job')
})

test('WP5 active tasks renew their lease while running and stop after completion', async () => {
  class HeartbeatLedger extends MemoryRunLedger {
    readonly beats: Array<[string, number]> = []
    heartbeat(id: string, ttlMs: number): boolean { this.beats.push([id, ttlMs]); return this.get(id)?.status === 'running' }
  }
  const store = new HeartbeatLedger()
  const fake = createFakeExecutor()
  const coordinator = new TaskCoordinator({ executor: fake.port, store, timeoutMsOverride: 180 })
  const handle = await coordinator.start('review.deep', { skillIds: ['demo'] }, startBase)
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.ok(store.beats.length >= 1, 'a running task must renew its persisted lease')
  assert.ok(store.beats.every(([id, ttl]) => id === handle.runId && ttl === 180))
  fake.settle(0, outputOf())
  assert.equal((await coordinator.wait(handle.runId)).status, 'completed')
  const stopped = store.beats.length
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(store.beats.length, stopped, 'finished tasks must stop renewing')
})

test('review.deep runs, validates the submitted outcome, binds childSessionId and exposes the result', async () => {
  const fake = createFakeExecutor({ childSessionId: 'child-1' })
  const coordinator = new TaskCoordinator({ executor: fake.port })
  const handle = await coordinator.start('review.deep', { skillIds: ['demo'] }, startBase)
  assert.equal(handle.status, 'running')
  assert.equal(handle.childSessionId, 'child-1')
  assert.equal(coordinator.isChildOfRunningRun('child-1'), true)
  assert.equal(isTaskChildSession('child-1'), true)
  assert.equal(fake.requests[0]!.kind, 'review.deep')
  assert.equal(fake.requests[0]!.sessionId, 'session-root')
  assert.ok(fake.requests[0]!.signal instanceof AbortSignal)
  assert.match(fake.requests[0]!.prompt, /Input JSON/)
  assert.match(fake.requests[0]!.prompt, /evolution_job_submit/)
  const output = outputOf()
  fake.settle(0, output)
  const done = await coordinator.wait(handle.runId)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.result, output)
  assert.equal(coordinator.isChildOfRunningRun('child-1'), false)
  assert.equal(isTaskChildSession('child-1'), false)
  assert.equal(coordinator.list().length, 1)
})

test('invalid task outcome fails the run with JOB_OUTPUT_INVALID', async () => {
  const fake = createFakeExecutor({ childSessionId: 'child-2' })
  const coordinator = new TaskCoordinator({ executor: fake.port })
  const handle = await coordinator.start('review.deep', {}, startBase)
  fake.settle(0, { summary: 'ok', findings: [{ skillId: 'demo', severity: 'bogus', message: 'bad' }], extra: 1 })
  const done = await coordinator.wait(handle.runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_OUTPUT_INVALID')
  assert.equal(done.result, undefined)
})

test('F11 oversized task result fails without storing the result', async () => {
  const fake = createFakeExecutor({ childSessionId: 'child-oversized-result' })
  const coordinator = new TaskCoordinator({ executor: fake.port })
  const handle = await coordinator.start('review.deep', { skillIds: ['demo'] }, startBase)
  fake.settle(0, { summary: 'x'.repeat(LIMITS.maxRunResultBytes + 100), findings: [] })
  const done = await coordinator.wait(handle.runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_OUTPUT_INVALID')
  assert.equal(done.error?.params?.reason, 'max-run-result-bytes')
  assert.equal(done.result, undefined)
})

test('merge.author converts its validated outcome to a proposal draft and never writes directly', async () => {
  const fake = createFakeExecutor({ childSessionId: 'child-3' })
  const staged: string[] = []
  const proposals: TaskProposalPort = {
    async stageMergeDraft(draft) { staged.push(draft.runId); return { proposalId: 'prop-1' } },
  }
  const coordinator = new TaskCoordinator({ executor: fake.port, proposals })
  const input = { target: 'target', sources: ['a'] }
  const handle = await coordinator.start('merge.author', input, startBase)
  const output = { target: 'target', content: '---\nname: target\ndescription: merged target skill\n---\n\n# target\n\nbody\n', sources: ['a'] }
  fake.settle(0, output)
  const done = await coordinator.wait(handle.runId)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.proposalIds, ['prop-1'])
  assert.deepEqual(staged, [handle.runId])
  // Invalid source set is rejected before reaching the proposal port.
  const second = createFakeExecutor({ childSessionId: 'child-4' })
  const coordinator2 = new TaskCoordinator({ executor: second.port, proposals })
  const handle2 = await coordinator2.start('merge.author', input, startBase)
  second.settle(0, { ...output, sources: ['other'] })
  const done2 = await coordinator2.wait(handle2.runId)
  assert.equal(done2.status, 'failed')
  assert.equal(done2.error?.code, 'JOB_OUTPUT_INVALID')
})

test('a task timeout aborts the execution and marks the run failed with JOB_TIMEOUT', async () => {
  const fake = createFakeExecutor({ childSessionId: 'child-5' })
  const coordinator = new TaskCoordinator({ executor: fake.port, timeoutMsOverride: 25 })
  const handle = await coordinator.start('curator.nominate', { skillIds: ['demo'] }, startBase)
  assert.equal(fake.requests[0]!.signal.aborted, false)
  const done = await coordinator.wait(handle.runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_TIMEOUT')
  assert.equal(fake.requests[0]!.signal.aborted, true)
  assert.deepEqual(fake.cancelled, ['timeout'])
})

test('cancelling a running task is idempotent and marks it aborted', async () => {
  const fake = createFakeExecutor({ childSessionId: 'child-6' })
  const coordinator = new TaskCoordinator({ executor: fake.port })
  const handle = await coordinator.start('review.deep', {}, startBase)
  await coordinator.cancel(handle.runId)
  await coordinator.cancel(handle.runId)
  const done = await coordinator.wait(handle.runId)
  assert.equal(done.status, 'aborted')
  assert.equal(fake.requests[0]!.signal.aborted, true)
  assert.equal(coordinator.isChildOfRunningRun('child-6'), false)
})

test('one running task per kind is enforced and definition limits stay frozen', async () => {
  const fake = createFakeExecutor({ childSessionId: 'child-7' })
  const coordinator = new TaskCoordinator({ executor: fake.port })
  await coordinator.start('review.deep', {}, startBase)
  await assert.rejects(() => coordinator.start('review.deep', {}, startBase), (error: { code?: string }) => error.code === 'JOB_UNAVAILABLE')
  assert.equal(TASK_DEFINITIONS['review.deep'].timeoutMs, 120_000)
  assert.equal(TASK_DEFINITIONS['review.deep'].maxSources, 4)
  assert.equal(TASK_DEFINITIONS['review.deep'].maxInputBytes, 262_144)
  assert.deepEqual(TASK_LIMITS, { maxSources: 4, maxInputBytes: 262_144, timeoutMs: 120_000, maxConcurrent: 1 })
})

test('executor start failure marks the run failed and rethrows the typed error', async () => {
  const fake = createFakeExecutor()
  fake.failNext(new EvolutionError('JOB_UNAVAILABLE', { kind: 'review.deep', reason: 'no-live-session', sessionId: 'session-root' }))
  const coordinator = new TaskCoordinator({ executor: fake.port })
  await assert.rejects(() => coordinator.start('review.deep', {}, startBase), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'no-live-session')
  const [run] = coordinator.list()
  assert.equal(run?.status, 'failed')
  assert.equal(run?.error?.code, 'JOB_UNAVAILABLE')
})

test('platform-coded non-Evolution start errors normalize to JOB_UNAVAILABLE in both the thrown error and the run row', async () => {
  const fake = createFakeExecutor()
  fake.failNext(Object.assign(new Error('subagent capacity reached'), { code: 'ACTIVATION_LIMIT_REACHED' }))
  const coordinator = new TaskCoordinator({ executor: fake.port })
  await assert.rejects(
    () => coordinator.start('review.deep', {}, startBase),
    (error: { code?: string; params?: { kind?: string; reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.kind === 'review.deep' && /subagent capacity reached/.test(String(error.params?.reason)),
  )
  const [run] = coordinator.list()
  assert.equal(run?.status, 'failed')
  assert.equal(run?.error?.code, 'JOB_UNAVAILABLE')
  assert.equal(run?.error?.params?.kind, 'review.deep')
  assert.match(String(run?.error?.params?.reason), /subagent capacity reached/)
})

/* ── activation-window lifecycle ─────────────────────────────────────────────────────────────── */

function hangingExecutor(): { port: TaskExecutorPort; activation: ReturnType<typeof deferred<TaskExecutionHandle>>; cancelled: string[]; signals: AbortSignal[] } {
  const activation = deferred<TaskExecutionHandle>()
  const cancelled: string[] = []
  const signals: AbortSignal[] = []
  const port: TaskExecutorPort = {
    available: () => true,
    async start(request) {
      signals.push(request.signal)
      return activation.promise
    },
  }
  return { port, activation, cancelled, signals }
}
const tick = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

test('WP5 timeout covers a hanging activation window and cancels the late handle', async () => {
  const fake = hangingExecutor()
  const coordinator = new TaskCoordinator({ executor: fake.port, timeoutMsOverride: 25 })
  const starting = coordinator.start('review.deep', {}, startBase)
  await tick(60)
  const runId = coordinator.list()[0]!.id
  assert.equal(fake.signals[0]?.aborted, true)
  const done = await coordinator.wait(runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_TIMEOUT')
  fake.activation.resolve({ childSessionId: 'late-child', result: new Promise(() => {}), cancel: (reason?: string) => { fake.cancelled.push(reason ?? '') } })
  const handle = await starting
  assert.equal(handle.status, 'failed')
  assert.deepEqual(fake.cancelled, ['timeout'])
  assert.equal(coordinator.runForChildSession('late-child'), null)
})

test('WP5 cancel during activation settles the run immediately and cancels the handle once it arrives', async () => {
  const fake = hangingExecutor()
  const coordinator = new TaskCoordinator({ executor: fake.port })
  const starting = coordinator.start('review.deep', {}, startBase)
  await tick()
  const runId = coordinator.list()[0]!.id
  await coordinator.cancel(runId)
  assert.equal((await coordinator.wait(runId)).status, 'aborted')
  fake.activation.resolve({ childSessionId: 'late-child', result: new Promise(() => {}), cancel: (reason?: string) => { fake.cancelled.push(reason ?? '') } })
  const handle = await starting
  assert.equal(handle.status, 'aborted')
  assert.deepEqual(fake.cancelled, ['cancelled'])
  assert.equal(coordinator.runForChildSession('late-child'), null)
})

test('WP5 parent abort during activation settles the run aborted and cancels the late handle', async () => {
  const fake = hangingExecutor()
  const coordinator = new TaskCoordinator({ executor: fake.port })
  const parent = new AbortController()
  const starting = coordinator.start('review.deep', {}, { ...startBase, parentSignal: parent.signal })
  await tick()
  const runId = coordinator.list()[0]!.id
  parent.abort()
  const done = await coordinator.wait(runId)
  assert.equal(done.status, 'aborted')
  fake.activation.resolve({ childSessionId: 'late-child', result: new Promise(() => {}), cancel: (reason?: string) => { fake.cancelled.push(reason ?? '') } })
  const handle = await starting
  assert.equal(handle.status, 'aborted')
  assert.deepEqual(fake.cancelled, ['cancelled'])
})

/* ── run-store failure containment ───────────────────────────────────────────────────────────── */

class ClosingLedger extends MemoryRunLedger {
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
  override update(id: string, patch: Parameters<MemoryRunLedger['update']>[1]): boolean {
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

test('coordinator lease renewal and timeout abort stay contained when the run store becomes unavailable', async () => {
  const store = new ClosingLedger()
  let signal: AbortSignal | undefined
  const executor: TaskExecutorPort = {
    available: () => true,
    async start(request) {
      signal = request.signal
      return { result: new Promise<unknown>((_, reject) => { request.signal.addEventListener('abort', () => reject(new Error('aborted'))) }) }
    },
  }
  const coordinator = new TaskCoordinator({ executor, store, timeoutMsOverride: 60 })
  const handle = await coordinator.start('review.deep', { skillIds: ['alpha'] }, { actor: human, origin: 'cli', sessionId: 'session-lease' })
  store.closed = true
  const done = await Promise.race([
    coordinator.wait(handle.runId),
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

test('a run-store update failure settles local waiters instead of hanging and releases the child fence', async () => {
  class UpdateFailingLedger extends MemoryRunLedger {
    failUpdates = false
    override update(id: string, patch: Parameters<MemoryRunLedger['update']>[1]): boolean {
      if (this.failUpdates) throw new Error('update unavailable')
      return super.update(id, patch)
    }
  }
  const store = new UpdateFailingLedger()
  const fake = createFakeExecutor({ childSessionId: 'child-update-fail' })
  const coordinator = new TaskCoordinator({ executor: fake.port, store })
  const handle = await coordinator.start('review.deep', {}, startBase)
  assert.equal(isTaskChildSession('child-update-fail'), true)
  store.failUpdates = true
  const waiting = coordinator.wait(handle.runId)
  fake.settle(0, outputOf())
  const done = await Promise.race([waiting, new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))])
  assert.notEqual(done, null, 'wait settles instead of hanging when only the terminal update fails')
  assert.equal(done?.status, 'failed')
  assert.equal(done?.error?.code, 'JOB_UNAVAILABLE')
  assert.equal(done?.error?.params?.reason, 'store-unavailable')
  assert.equal(isTaskChildSession('child-update-fail'), false, 'active-child registration is released on local settlement')
})
