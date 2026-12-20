import assert from 'node:assert/strict'
import test from 'node:test'
import { JobManager } from '../../src/jobs/manager.ts'
import type { SubagentActivationHandle, SubagentPort } from '../../src/jobs/types.ts'
import { human } from '../vault/helpers.ts'

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const start = { actor: human, origin: 'cli' as const, sessionId: 'session-root' }
const tick = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function hangingPort(): { port: SubagentPort; activation: ReturnType<typeof deferred<SubagentActivationHandle>>; cancelled: string[]; signals: AbortSignal[] } {
  const activation = deferred<SubagentActivationHandle>()
  const cancelled: string[] = []
  const signals: AbortSignal[] = []
  const port: SubagentPort = { available: () => true, activate: async (request) => { signals.push(request.signal); return activation.promise } }
  const resolveHandle = (): void => { activation.resolve({ childSessionId: 'late-child', result: new Promise(() => {}), cancel: (reason?: string) => { cancelled.push(reason ?? '') } }) }
  return { port, activation: { ...activation, resolve: () => resolveHandle() } as never, cancelled, signals }
}

test('WP5 timeout covers a hanging activation window and cancels the late handle', async () => {
  const fake = hangingPort()
  const manager = new JobManager({ subagent: fake.port, timeoutMsOverride: 25 })
  const starting = manager.startJob('review.deep', {}, start)
  await tick(60)
  const runId = manager.list()[0]!.id
  assert.equal(fake.signals[0]?.aborted, true)
  const done = await manager.wait(runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_TIMEOUT')
  fake.activation.resolve()
  const handle = await starting
  assert.equal(handle.status, 'failed')
  assert.deepEqual(fake.cancelled, ['timeout'])
  assert.equal(manager.runForChildSession('late-child'), null)
})

test('WP5 cancel during activation settles the run immediately and cancels the handle once it arrives', async () => {
  const fake = hangingPort()
  const manager = new JobManager({ subagent: fake.port })
  const starting = manager.startJob('review.deep', {}, start)
  await tick()
  const runId = manager.list()[0]!.id
  await manager.cancel(runId)
  assert.equal((await manager.wait(runId)).status, 'aborted')
  fake.activation.resolve()
  const handle = await starting
  assert.equal(handle.status, 'aborted')
  assert.deepEqual(fake.cancelled, ['cancelled'])
  assert.equal(manager.runForChildSession('late-child'), null)
})

test('WP5 parent abort during activation settles the run aborted and cancels the late handle', async () => {
  const fake = hangingPort()
  const manager = new JobManager({ subagent: fake.port })
  const parent = new AbortController()
  const starting = manager.startJob('review.deep', {}, { ...start, parentSignal: parent.signal })
  await tick()
  const runId = manager.list()[0]!.id
  parent.abort()
  const done = await manager.wait(runId)
  assert.equal(done.status, 'aborted')
  fake.activation.resolve()
  const handle = await starting
  assert.equal(handle.status, 'aborted')
  assert.deepEqual(fake.cancelled, ['cancelled'])
})
