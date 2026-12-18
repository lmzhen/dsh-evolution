import assert from 'node:assert/strict'
import test from 'node:test'
import { JobManager } from '../../src/jobs/manager.ts'
import { createMergeJobAuthorPort } from '../../src/jobs/merge-author-port.ts'

test('merge Job author port returns the proposalId staged by JobManager proposals port', async () => {
  const drafts: unknown[] = []
  const manager = new JobManager({
    now: () => 1_000,
    newId: () => 'fixed-proposal',
    subagent: {
      available: () => true,
      activate: async () => ({ childSessionId: 'child-job', result: Promise.resolve({ target: 'target', content: '# job merged', sources: ['a', 'b'] }) }),
    } as never,
    proposals: {
      async stageMergeDraft(draft) {
        drafts.push(draft)
        return { proposalId: 'prop-from-job' }
      },
    },
  })
  const port = createMergeJobAuthorPort(manager)
  const result = await port.author({ runId: 'old', prompt: 'PROMPT', target: 'target', pair: { a: 'a', b: 'b' }, actor: { type: 'user' }, childId: 'session-1' })
  assert.equal(result.ok, true)
  assert.equal(result.proposalId, 'prop-from-job')
  assert.equal(drafts.length, 1)
  assert.equal(manager.list()[0]?.proposalIds?.[0], 'prop-from-job')
})

test('merge Job author port runs through JobManager and validates merge.author output', async () => {
  let activated = 0
  const manager = new JobManager({
    now: () => 1_000,
    newId: () => 'fixed',
    subagent: {
      available: () => true,
      activate: async () => {
        activated += 1
        return { childSessionId: 'child-job', result: Promise.resolve({ target: 'target', content: '# job merged', sources: ['a', 'b'] }) }
      },
    } as never,
  })
  const port = createMergeJobAuthorPort(manager)
  const result = await port.author({ runId: 'old', prompt: 'PROMPT', target: 'target', pair: { a: 'a', b: 'b' }, actor: { type: 'session', id: 'session-1' }, childId: 'session-1' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.result, { skillMd: '# job merged' })
  assert.equal(activated, 1)
  assert.equal(manager.list().length, 1)
  assert.equal(manager.list()[0]?.status, 'completed')
})

test('merge Job author port starts merge.author and maps the validated output', async () => {
  const calls: unknown[] = []
  const jobs = {
    available: () => true,
    startJob: async (name: string, input: unknown, options: unknown) => { calls.push({ name, input, options }); return { runId: 'r1', status: 'running' } },
    wait: async () => ({ status: 'completed', result: { target: 'target', content: '# merged', sources: ['a', 'b'], supportFiles: [{ path: 'references/x.md', content: 'x' }] } }),
  }
  const port = createMergeJobAuthorPort(jobs as never)
  const result = await port.author({ runId: 'r0', prompt: 'PROMPT', target: 'target', pair: { a: 'a', b: 'b' }, actor: { type: 'user', id: 'u' }, childId: 's1' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.result, { skillMd: '# merged', supportFiles: [{ path: 'references/x.md', content: 'x' }] })
  const call = calls[0] as { name: string; input: Record<string, unknown>; options: Record<string, unknown> }
  assert.equal(call.name, 'merge.author')
  assert.deepEqual(call.input, { target: 'target', sources: ['a', 'b'], instruction: 'PROMPT' })
  assert.deepEqual(call.options, { actor: { kind: 'human', id: 'u' }, origin: 'ui', sessionId: 's1' })
  const missing = await port.author({ runId: 'r0', prompt: 'P', target: 't', pair: { a: 'a', b: 'b' }, actor: { type: 'user' } })
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'NEEDS_LIVE_SESSION')
})

test('merge Job author port maps failed runs and refuses unavailable jobs', async () => {
  const port = createMergeJobAuthorPort({ available: () => false } as never)
  const unavailable = await port.author({ runId: 'r', prompt: 'P', target: 't', pair: { a: 'a', b: 'b' }, actor: { type: 'session', id: 's' }, childId: 's' })
  assert.equal(unavailable.code, 'NEEDS_LIVE_SESSION')
  const port2 = createMergeJobAuthorPort({
    available: () => true,
    startJob: async () => ({ runId: 'r2', status: 'running' }),
    wait: async () => ({ status: 'failed', error: { code: 'JOB_TIMEOUT' } }),
  } as never)
  const failed = await port2.author({ runId: 'r', prompt: 'P', target: 't', pair: { a: 'a', b: 'b' }, actor: { type: 'session', id: 's' }, childId: 's' })
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'JOB_TIMEOUT')
})
