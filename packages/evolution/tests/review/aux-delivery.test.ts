import assert from 'node:assert/strict'
import test from 'node:test'
import { deliverAuxReview } from '../../src/domain/review/aux-delivery.ts'
import { isReviewResultNotice, reviewNoticeText, type DeliveryPlan } from '../../src/domain/review/model.ts'
import { readWhitelist } from '../../src/domain/model-whitelist/snapshot.ts'

const PLAN: DeliveryPlan = { mode: 'aux', trigger: 'cadence', kind: 'memory', tasks: ['memory'], prompt: '', summary: '', channel: 'aux', oneShot: 'cadence-debt' }
const PREFIX = {
  seq: 9,
  header: { config: { provider: 'p', model: 'm' }, tools: [] },
  messages: [{ id: 'm1', role: 'user', content: [] }],
  toolHistory: { tools: [], updates: [] },
}
const PORTS = { model: { next: async () => ({ toolCalls: [] }) }, tools: { execute: async () => ({ results: [] }) }, toolsCatalog: [] }

function failedRun(error = 'review model stream failed: error (INVALID_REQUEST): content[].thinking is required'): Record<string, unknown> {
  return {
    ok: false, runId: 'run_1', reportId: 'review-run_1', resultRef: 'artifact:review-run_1', status: 'failed', event: 'review.failed',
    kind: 'memory', sessionId: 's', findings: [], report: {}, message: 'failed',
    execution: { status: 'failed', finalText: '', actions: [], requests: 1, toolCalls: 0, done: false, hitRoundLimit: false, error, trace: [], cacheMiss: false },
  }
}

function completedRun(): Record<string, unknown> {
  return {
    ok: true, runId: 'run_2', reportId: 'review-run_2', resultRef: 'artifact:review-run_2', status: 'completed', event: 'review.completed',
    kind: 'memory', sessionId: 's', findings: [], report: {}, message: 'done',
    execution: { status: 'completed', finalText: 'done', actions: [], requests: 1, toolCalls: 1, done: true, hitRoundLimit: false, report: { summary: 'ok', memoryChanged: false, skillsChanged: [], unresolved: [] }, trace: [], cacheMiss: false },
  }
}

function harness(run: Record<string, unknown> = failedRun(), settingsOver: Record<string, unknown> = {}) {
  const calls: { ack: boolean[]; notices: Array<{ channel: string; message: Record<string, unknown> }>; diagnostics: Array<{ code: string; detail: string }>; boundaries: Array<Record<string, unknown>>; ports: number } = { ack: [], notices: [], diagnostics: [], boundaries: [], ports: 0 }
  const agent = {
    model: { current: () => ({ provider: 'p', model: 'm' }) },
    followup: (message: Record<string, unknown>) => { calls.notices.push({ channel: 'followup', message }) },
    inject: (message: Record<string, unknown>) => { calls.notices.push({ channel: 'inject', message }) },
  }
  const review = {
    settings: () => ({ reviewMode: 'aux', reviewEnabled: true, reviewNotice: 'errors', reviewWakeInject: true, ...settingsOver }),
    ackDelivery: (_sid: string, _plan: DeliveryPlan, accepted: boolean) => { calls.ack.push(accepted) },
    run: async (input: { boundary: Record<string, unknown> }) => { calls.boundaries.push(input.boundary); return run },
  }
  const get = (name: string): unknown => name === 'agents' ? { get: () => agent } : name === 'llm' ? {} : name === 'tools' ? {} : undefined
  const diagnostics = (code: string, detail: string) => { calls.diagnostics.push({ code, detail }) }
  const createPorts = () => { calls.ports += 1; return PORTS as never }
  return { calls, review, get, diagnostics, createPorts }
}

function deliver(h: ReturnType<typeof harness>, over: Record<string, unknown> = {}): Promise<void> {
  return deliverAuxReview({
    review: h.review as never, plan: PLAN, sessionId: 's', turn: 2, messages: [], get: h.get, diagnostics: h.diagnostics,
    createPorts: h.createPorts, ...over,
  })
}

test('review notice helpers: result notices are classified separately and error text is clipped and direct', () => {
  assert.equal(isReviewResultNotice({ id: 'n', source: { kind: 'evolution-review', form: 'notice', summary: 'self-improvement review' } }), true)
  assert.equal(isReviewResultNotice({ id: 'n', source: { kind: 'evolution-review', form: 'notice', summary: 'auto-review:memory' } }), false)
  assert.equal(isReviewResultNotice({ id: 'n', source: { kind: 'evolution-review', summary: 'self-improvement review' } }), false)
  assert.equal(reviewNoticeText('memory', 'completed'), 'self-improvement review (memory): completed.')
  assert.equal(reviewNoticeText('memory', 'timeout', 'timeout'), 'self-improvement review (memory): timeout.')
  const clipped = reviewNoticeText('memory', 'failed', `INVALID_REQUEST\n  ${'x'.repeat(400)}`)
  assert.ok(clipped.startsWith('self-improvement review (memory): failed — INVALID_REQUEST '))
  assert.equal(clipped.includes('\n'), false)
  assert.equal(clipped.endsWith('...'), true)
  assert.ok(clipped.length < 230)
})

test('aux failure notice is one short followup carrying the failure code/detail and the frozen boundary reaches review.run', async () => {
  const h = harness()
  await deliver(h, { prefix: PREFIX, parentCacheReadTokens: 640 })
  assert.equal(h.calls.ports, 1)
  assert.equal(h.calls.boundaries.length, 1)
  assert.equal(h.calls.boundaries[0]?.prefix, PREFIX)
  assert.equal(h.calls.boundaries[0]?.boundarySeq, 9)
  assert.equal(h.calls.boundaries[0]?.messages, PREFIX.messages)
  assert.equal(h.calls.boundaries[0]?.parentCacheReadTokens, 640)
  assert.deepEqual(h.calls.boundaries[0]?.toolAllow, [])
  assert.equal(h.calls.notices.length, 1)
  assert.equal(h.calls.notices[0]?.channel, 'followup')
  const message = h.calls.notices[0]!.message
  assert.equal(message.role, 'user')
  assert.deepEqual(message.source, { kind: 'evolution-review', form: 'notice', summary: 'self-improvement review' })
  const text = (message.content as Array<{ text: string }>)[0]!.text
  assert.match(text, /^self-improvement review \(memory\): failed — review model stream failed: error \(INVALID_REQUEST\)/)
  assert.ok(text.includes('content[].thinking is required'))
  const diagnostic = h.calls.diagnostics.find((item) => item.code === 'aux-review-failed')
  assert.ok(diagnostic?.detail.includes('INVALID_REQUEST'))
})

test('notice mode errors suppresses completed runs; all delivers a completed notice; reviewWakeInject=false injects instead of waking', async () => {
  const errors = harness(completedRun())
  await deliver(errors, { prefix: PREFIX })
  assert.equal(errors.calls.notices.length, 0)
  const all = harness(completedRun(), { reviewNotice: 'all' })
  await deliver(all, { prefix: PREFIX })
  assert.equal(all.calls.notices.length, 1)
  assert.equal(all.calls.notices[0]?.channel, 'followup')
  assert.equal((all.calls.notices[0]!.message.content as Array<{ text: string }>)[0]?.text, 'self-improvement review (memory): completed.')
  const injected = harness(failedRun(), { reviewWakeInject: false })
  await deliver(injected, { prefix: PREFIX })
  assert.equal(injected.calls.notices.length, 1)
  assert.equal(injected.calls.notices[0]?.channel, 'inject')
})

test('missing frozen prefix skips before creating ports and acknowledges the delivery as not accepted', async () => {
  const h = harness()
  await deliver(h)
  assert.equal(h.calls.ports, 0)
  assert.equal(h.calls.boundaries.length, 0)
  assert.deepEqual(h.calls.ack, [false])
  assert.equal(h.calls.diagnostics[0]?.code, 'aux-review-unavailable')
  assert.match(h.calls.diagnostics[0]?.detail ?? '', /FROZEN_PREFIX/)
  const invalid = harness()
  await deliver(invalid, { prefix: { header: { config: {} }, messages: 'bad' } })
  assert.equal(invalid.calls.ports, 0)
  assert.deepEqual(invalid.calls.ack, [false])
})

test('whitelist keeps pinned-route enforcement: not-allowed and prefix-route mismatch skip; matching route proceeds', async () => {
  const allowed = { provider: 'p', model: 'm' }
  const onList = readWhitelist({ get: (key) => key === 'review.modelWhitelistMode' ? true : key === 'review.modelWhitelist' ? [allowed] : undefined, isReviewActive: () => true })
  const notAllowed = harness()
  await deliver(notAllowed, { prefix: PREFIX, model: { provider: 'q', model: 'other' }, readWhitelist: () => onList })
  assert.equal(notAllowed.calls.ports, 0)
  assert.deepEqual(notAllowed.calls.ack, [false])
  assert.equal(JSON.parse(notAllowed.calls.diagnostics[0]?.detail ?? '{}').reason, 'not-allowed')
  const mismatched = harness()
  await deliver(mismatched, { prefix: { ...PREFIX, header: { config: { provider: 'q', model: 'other' }, tools: [] } }, model: allowed, readWhitelist: () => onList })
  assert.equal(mismatched.calls.ports, 0)
  assert.deepEqual(mismatched.calls.ack, [false])
  assert.equal(JSON.parse(mismatched.calls.diagnostics[0]?.detail ?? '{}').reason, 'route-mismatch')
  const noRoute = harness()
  await deliver(noRoute, { prefix: { ...PREFIX, header: { config: {}, tools: [] } }, model: allowed, readWhitelist: () => onList })
  assert.equal(noRoute.calls.ports, 0)
  assert.deepEqual(noRoute.calls.ack, [false])
  assert.equal(JSON.parse(noRoute.calls.diagnostics[0]?.detail ?? '{}').reason, 'route-unavailable')
  const ok = harness()
  await deliver(ok, { prefix: PREFIX, model: allowed, readWhitelist: () => onList })
  assert.equal(ok.calls.ports, 1)
  assert.equal(ok.calls.boundaries.length, 1)
  assert.equal(ok.calls.notices.length, 1)
})
