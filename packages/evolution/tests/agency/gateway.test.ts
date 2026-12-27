import assert from 'node:assert/strict'
import test from 'node:test'
import { createAgencyRuntime, createMergeTaskAuthorPort } from '../../src/agency/index.ts'
import type { TaskProposalPort } from '../../src/agency/index.ts'
import { createEventBus, createFakeSubmitPlatform, reviewOutput, mergeOutput } from '../_support/task-fixtures.ts'

function servicesOf(platform: { agents: unknown; subagents: unknown }) {
  return (name: string): unknown => name === 'agents' ? platform.agents : name === 'subagents' ? platform.subagents : undefined
}

test('AgencyRuntime.runTask starts a live-session task and returns the validated outcome', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit, autoSubmit: () => reviewOutput() })
  const runtime = createAgencyRuntime({ get: servicesOf(platform), on: bus.subscribe })
  try {
    assert.equal(runtime.available(), true)
    const outcome = await runtime.runTask('review.deep', { skillIds: ['alpha'] }, { sessionId: 'sess-parent' })
    assert.equal(outcome.ok, true)
    if (outcome.ok) {
      assert.match(outcome.runId, /^run_/)
      assert.deepEqual(outcome.result, reviewOutput())
    }
    const run = runtime.list()[0]!
    assert.equal(run.id, outcome.ok ? outcome.runId : '')
    assert.equal(run.kind, 'review.deep')
    assert.equal(run.status, 'completed')
    assert.equal(run.actor.kind, 'human')
    assert.equal(run.origin, 'cli')
    assert.equal(run.childSessionId, 'child-1')
  } finally { runtime.dispose() }
})

test('AgencyRuntime.runTask maps submission failures to JOB_FAILED and missing live sessions to JOB_UNAVAILABLE', async () => {
  const bus = createEventBus()
  const silent = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit })
  const runtime = createAgencyRuntime({ get: servicesOf(silent), on: bus.subscribe })
  try {
    const pending = runtime.runTask('review.deep', { skillIds: ['alpha'] }, { sessionId: 'sess-parent' })
    silent.activations[0]!.resolveCompleted()
    const failed = await pending
    assert.equal(failed.ok, false)
    if (!failed.ok) {
      assert.equal(failed.code, 'JOB_FAILED')
      assert.equal(failed.params.kind, 'review.deep')
      assert.match(String(failed.params.detail), /without submitting/)
    }
    const missing = await runtime.runTask('review.deep', { skillIds: ['alpha'] }, { sessionId: 'missing-parent' })
    assert.equal(missing.ok, false)
    if (!missing.ok) {
      assert.equal(missing.code, 'JOB_UNAVAILABLE')
      assert.equal(missing.params.reason, 'no-live-session')
    }
  } finally { runtime.dispose() }
})

test('AgencyRuntime rejects invalid input before starting a child', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit })
  const runtime = createAgencyRuntime({ get: servicesOf(platform), on: bus.subscribe })
  try {
    const outcome = await runtime.runTask('review.deep', { extra: true }, { sessionId: 'sess-parent' })
    assert.equal(outcome.ok, false)
    if (!outcome.ok) assert.equal(outcome.code, 'INVALID_INPUT')
    assert.equal(platform.activations.length, 0)
  } finally { runtime.dispose() }
})

test('merge task author port preserves actor/origin mapping, result projection and proposalId', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({
    parentId: 'session-1', emit: bus.emit,
    autoSubmit: () => mergeOutput('target', '# merged\n'),
  })
  const drafts: unknown[] = []
  const proposals: TaskProposalPort = {
    async stageMergeDraft(draft) { drafts.push(draft); return { proposalId: 'prop-from-task' } },
  }
  const runtime = createAgencyRuntime({ get: servicesOf(platform), on: bus.subscribe, proposals })
  try {
    const port = createMergeTaskAuthorPort(runtime)
    assert.equal(port.available(), true)
    const result = await port.author({
      runId: 'old', prompt: 'PROMPT', target: 'target', pair: { a: 'a', b: 'b' },
      actor: { type: 'user', id: 'u1' }, childId: 'session-1',
    })
    assert.equal(result.ok, true)
    if (result.ok) {
      assert.deepEqual(result.result, { skillMd: '# merged\n' })
      assert.equal(result.proposalId, 'prop-from-task')
    }
    assert.equal(drafts.length, 1)
    const spec = platform.activations[0]!.spec
    assert.equal(spec.provider, 'spawn')
    assert.equal(spec.label, 'merge.author')
    assert.equal(spec.delivery, 'caller')
    const request = runtime.list()[0]!
    assert.deepEqual(request.actor, { kind: 'human', id: 'u1' })
    assert.equal(request.origin, 'ui')
    assert.deepEqual(request.input, { target: 'target', sources: ['a', 'b'], instruction: 'PROMPT' })
    assert.deepEqual(request.proposalIds, ['prop-from-task'])
  } finally { runtime.dispose() }
})

test('merge task author port maps unavailable runtime, missing child session and failed runs', async () => {
  const bus = createEventBus()
  const unavailable = createMergeTaskAuthorPort(createAgencyRuntime({ get: () => undefined, on: bus.subscribe }))
  assert.equal(availableCheck(unavailable), false)
  const missing = await unavailable.author({ runId: 'r', prompt: 'P', target: 't', pair: { a: 'a', b: 'b' }, actor: { type: 'session', id: 's' } })
  assert.equal(missing.ok, false)
  if (!missing.ok) assert.equal(missing.code, 'NEEDS_LIVE_SESSION')

  const platform = createFakeSubmitPlatform({
    parentId: 'sess-parent', emit: bus.emit,
    autoSubmit: () => ({ target: 'target', content: '# wrong sources', sources: ['other'] }),
  })
  const runtime = createAgencyRuntime({ get: servicesOf(platform), on: bus.subscribe })
  try {
    const port = createMergeTaskAuthorPort(runtime)
    const failed = await port.author({ runId: 'r', prompt: 'P', target: 'target', pair: { a: 'a', b: 'b' }, actor: { type: 'session', id: 's' }, childId: 'sess-parent' })
    assert.equal(failed.ok, false)
    if (!failed.ok) {
      assert.equal(failed.code, 'JOB_FAILED')
      assert.equal(failed.message, 'JOB_FAILED')
    }
  } finally { runtime.dispose() }
})

function availableCheck(port: { available(): boolean }): boolean {
  return port.available()
}
