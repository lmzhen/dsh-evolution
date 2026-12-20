import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JobManager, MemoryRunStore } from '../../src/jobs/manager.ts'
import type { JobProposalPort, SubagentActivationHandle, SubagentActivationRequest, SubagentPort } from '../../src/jobs/types.ts'
import { JOB_SPECS } from '../../src/jobs/specs.ts'
import { isJobChildSession } from '../../src/jobs/active-children.ts'
import { human } from '../vault/helpers.ts'
import { LIMITS } from '../../src/shared/limits.ts'

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const actor = human
const startBase = { actor, origin: 'cli' as const, sessionId: 'session-root' }

function fakePort(options: { childSessionId?: string; onRequest?: (request: SubagentActivationRequest) => void } = {}): {
  port: SubagentPort; requests: SubagentActivationRequest[]; settles: Array<ReturnType<typeof deferred<unknown>>>; cancelled: string[]
} {
  const requests: SubagentActivationRequest[] = []
  const settles: Array<ReturnType<typeof deferred<unknown>>> = []
  const cancelled: string[] = []
  const port: SubagentPort = {
    available: () => true,
    async activate(request) {
      requests.push(request)
      options.onRequest?.(request)
      const settle = deferred<unknown>()
      settles.push(settle)
      const handle: SubagentActivationHandle = {
        ...(options.childSessionId === undefined ? {} : { childSessionId: options.childSessionId }),
        result: settle.promise,
        cancel: (reason?: string) => { cancelled.push(reason ?? '') },
      }
      return handle
    },
  }
  return { port, requests, settles, cancelled }
}

test('jobs require a live session and an available subagent port', async () => {
  const manager = new JobManager()
  await assert.rejects(() => manager.startJob('review.deep', {}, { actor, origin: 'cli', sessionId: 's' }), (error: { code?: string }) => error.code === 'JOB_UNAVAILABLE')
  const withPort = new JobManager({ subagent: fakePort().port })
  await assert.rejects(() => withPort.startJob('review.deep', {}, { actor, origin: 'cli' }), (error: { code?: string }) => error.code === 'SESSION_REQUIRED')
  await assert.rejects(() => withPort.startJob('review.deep', { extra: true }, startBase), (error: { code?: string }) => error.code === 'INVALID_INPUT')
})

test('WP5 active Jobs renew their lease while running and stop after completion', async () => {
  class HeartbeatStore extends MemoryRunStore {
    readonly beats: Array<[string, number]> = []
    heartbeat(id: string, ttlMs: number): boolean { this.beats.push([id, ttlMs]); return this.get(id)?.status === 'running' }
  }
  const store = new HeartbeatStore()
  const fake = fakePort()
  const manager = new JobManager({ subagent: fake.port, store, timeoutMsOverride: 180 })
  const handle = await manager.startJob('review.deep', { skillIds: ['demo'] }, startBase)
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.ok(store.beats.length >= 1, 'a running Job must renew its persisted lease')
  assert.ok(store.beats.every(([id, ttl]) => id === handle.runId && ttl === 180))
  fake.settles[0]!.resolve({ summary: 'ok', findings: [] })
  assert.equal((await manager.wait(handle.runId)).status, 'completed')
  const stopped = store.beats.length
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.equal(store.beats.length, stopped, 'finished Jobs must stop renewing')
})

test('review.deep runs, validates output, binds childSessionId and exposes result', async () => {
  const fake = fakePort({ childSessionId: 'child-1' })
  const manager = new JobManager({ subagent: fake.port })
  const handle = await manager.startJob('review.deep', { skillIds: ['demo'] }, startBase)
  assert.equal(handle.status, 'running')
  assert.equal(handle.childSessionId, 'child-1')
  assert.equal(manager.isChildOfRunningRun('child-1'), true)
  assert.equal(isJobChildSession('child-1'), true)
  assert.equal(fake.requests[0]!.kind, 'review.deep')
  assert.equal(fake.requests[0]!.sessionId, 'session-root')
  assert.ok(fake.requests[0]!.signal instanceof AbortSignal)
  const output = { summary: 'one issue', findings: [{ skillId: 'demo', severity: 'warn', message: 'stale' }] }
  fake.settles[0]!.resolve(output)
  const done = await manager.wait(handle.runId)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.result, output)
  assert.equal(manager.isChildOfRunningRun('child-1'), false)
  assert.equal(isJobChildSession('child-1'), false)
  assert.equal(manager.list().length, 1)
})

test('invalid Job output fails the run with JOB_OUTPUT_INVALID', async () => {
  const fake = fakePort({ childSessionId: 'child-2' })
  const manager = new JobManager({ subagent: fake.port })
  const handle = await manager.startJob('review.deep', {}, startBase)
  fake.settles[0]!.resolve({ summary: 'ok', findings: [{ skillId: 'demo', severity: 'bogus', message: 'bad' }], extra: 1 })
  const done = await manager.wait(handle.runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_OUTPUT_INVALID')
  assert.equal(done.result, undefined)
})

test('F11 Job result exceeding maxRunResultBytes fails without storing the oversized result', async () => {
  const fake = fakePort({ childSessionId: 'child-oversized-result' })
  const manager = new JobManager({ subagent: fake.port })
  const handle = await manager.startJob('review.deep', { skillIds: ['demo'] }, startBase)
  fake.settles[0]!.resolve({ summary: 'x'.repeat(LIMITS.maxRunResultBytes + 100), findings: [] })
  const done = await manager.wait(handle.runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_OUTPUT_INVALID')
  assert.equal(done.error?.params?.reason, 'max-run-result-bytes')
  assert.equal(done.result, undefined)
})

test('merge.author converts its validated output to a proposal draft and never writes directly', async () => {
  const fake = fakePort({ childSessionId: 'child-3' })
  const staged: string[] = []
  const proposals: JobProposalPort = {
    async stageMergeDraft(draft) { staged.push(draft.runId); return { proposalId: 'prop-1' } },
  }
  const manager = new JobManager({ subagent: fake.port, proposals })
  const input = { target: 'target', sources: ['a'] }
  const handle = await manager.startJob('merge.author', input, startBase)
  const output = { target: 'target', content: '---\nname: target\ndescription: merged target skill\n---\n\n# target\n\nbody\n', sources: ['a'] }
  fake.settles[0]!.resolve(output)
  const done = await manager.wait(handle.runId)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.proposalIds, ['prop-1'])
  assert.deepEqual(staged, [handle.runId])
  // Invalid source set is rejected before reaching the proposal port.
  const second = fakePort({ childSessionId: 'child-4' })
  const manager2 = new JobManager({ subagent: second.port, proposals })
  const handle2 = await manager2.startJob('merge.author', input, startBase)
  second.settles[0]!.resolve({ ...output, sources: ['other'] })
  const done2 = await manager2.wait(handle2.runId)
  assert.equal(done2.status, 'failed')
  assert.equal(done2.error?.code, 'JOB_OUTPUT_INVALID')
})

test('a Job timeout aborts the activation and marks the run failed with JOB_TIMEOUT', async () => {
  const fake = fakePort({ childSessionId: 'child-5' })
  const manager = new JobManager({ subagent: fake.port, timeoutMsOverride: 25 })
  const handle = await manager.startJob('curator.nominate', { skillIds: ['demo'] }, startBase)
  assert.equal(fake.requests[0]!.signal.aborted, false)
  const done = await manager.wait(handle.runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_TIMEOUT')
  assert.equal(fake.requests[0]!.signal.aborted, true)
  assert.deepEqual(fake.cancelled, ['timeout'])
})

test('cancelling a running Job is idempotent and marks it aborted', async () => {
  const fake = fakePort({ childSessionId: 'child-6' })
  const manager = new JobManager({ subagent: fake.port })
  const handle = await manager.startJob('review.deep', {}, startBase)
  await manager.cancel(handle.runId)
  await manager.cancel(handle.runId)
  const done = await manager.wait(handle.runId)
  assert.equal(done.status, 'aborted')
  assert.equal(fake.requests[0]!.signal.aborted, true)
  assert.equal(manager.isChildOfRunningRun('child-6'), false)
})

test('one running Job per kind is enforced and spec limits are fixed', async () => {
  const fake = fakePort({ childSessionId: 'child-7' })
  const manager = new JobManager({ subagent: fake.port })
  await manager.startJob('review.deep', {}, startBase)
  await assert.rejects(() => manager.startJob('review.deep', {}, startBase), (error: { code?: string }) => error.code === 'JOB_UNAVAILABLE')
  assert.equal(JOB_SPECS['review.deep'].timeoutMs, 120_000)
  assert.equal(JOB_SPECS['review.deep'].maxSources, 4)
  assert.equal(JOB_SPECS['review.deep'].maxInputBytes, 262_144)
})
