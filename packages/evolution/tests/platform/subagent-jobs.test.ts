import assert from 'node:assert/strict'
import test from 'node:test'
import { createPlatformSubagentJobPort } from '../../src/jobs/subagent-jobs.ts'

test('platform subagent Job port rejects a missing parent and falls back to JSON output text', async () => {
  const port = createPlatformSubagentJobPort((name) => name === 'agents' ? { get: () => undefined } : name === 'subagents' ? {
    startActivation: async () => ({ childId: 'c', result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '{"content":"fallback"}' }] }), dispose: async () => {} }),
  } : undefined)
  assert.ok(port)
  await assert.rejects(
    () => port.activate({ kind: 'review.deep', prompt: 'review', input: { skillIds: [] }, outputSchema: { type: 'object' }, signal: new AbortController().signal, sessionId: 'missing' }),
    (error: { code?: string }) => error.code === 'JOB_UNAVAILABLE',
  )
  const port2 = createPlatformSubagentJobPort((name) => name === 'agents' ? { get: () => ({ id: 's' }) } : name === 'subagents' ? {
    startActivation: async () => ({ childId: 'c', result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '{"content":"fallback"}' }] }), dispose: async () => {} }),
  } : undefined)
  assert.ok(port2)
  const handle = await port2.activate({ kind: 'merge.author', prompt: 'merge', input: { target: 't' }, outputSchema: { type: 'object' }, signal: new AbortController().signal, sessionId: 's' })
  assert.deepEqual(await handle.result, { content: 'fallback' })
})

test('platform subagent Job port starts a live spawn and resolves structured output', async () => {
  const missing = createPlatformSubagentJobPort(() => undefined)
  assert.equal(missing.available?.(), false)
  await assert.rejects(() => missing.activate({ kind: 'review.deep', prompt: 'review', input: {}, outputSchema: {}, signal: new AbortController().signal, sessionId: 's' }),
    (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'no-subagent')
  let disposed = 0
  let spec: Record<string, unknown> | undefined
  const controller = new AbortController()
  const port = createPlatformSubagentJobPort((name) => name === 'agents' ? { get: (id: string) => id === 's1' ? { id } : undefined } : name === 'subagents' ? {
    startActivation: async (value: Record<string, unknown>) => {
      spec = value
      return { childId: 'child-1', result: Promise.resolve({ stopReason: 'completed', structured: { content: 'ok' } }), dispose: async () => { disposed += 1 } }
    },
  } : undefined)
  assert.ok(port)
  assert.equal(port.available?.(), true)
  const handle = await port.activate({ kind: 'merge.author', prompt: 'author', input: { target: 't' }, outputSchema: { type: 'object' }, signal: controller.signal, sessionId: 's1' })
  assert.equal(handle.childSessionId, 'child-1')
  assert.deepEqual(await handle.result, { content: 'ok' })
  assert.equal(spec?.provider, 'spawn')
  assert.equal(spec?.delivery, 'caller')
  assert.equal(spec?.label, 'merge.author')
  const prompt = spec?.prompt as Array<{ text: string }>
  assert.equal(prompt[0]!.text.startsWith('author'), true); assert.equal(prompt[0]!.text.includes('Input JSON'), true)
  await handle.cancel?.('cancelled')
  assert.equal(disposed, 1)
})

test('WP5 F13 platform subagent Job port resolves late-mounted and replaced services per call', async () => {
  const services = new Map<string, unknown>()
  const port = createPlatformSubagentJobPort((name) => services.get(name))
  const request = { kind: 'review.deep', prompt: 'review', input: {}, outputSchema: {}, signal: new AbortController().signal, sessionId: 's-live' }
  assert.equal(port.available?.(), false)
  await assert.rejects(() => port.activate(request), (error: { code?: string }) => error.code === 'JOB_UNAVAILABLE')
  services.set('agents', { get: (id: string) => ({ id }) })
  services.set('subagents', { startActivation: async () => ({ childId: 'first', result: Promise.resolve({ stopReason: 'completed', structured: { version: 1 } }) }) })
  assert.equal(port.available?.(), true)
  assert.deepEqual(await (await port.activate(request)).result, { version: 1 })
  let seenParent: unknown
  services.set('agents', { get: (id: string) => ({ id: id + '@replaced' }) })
  services.set('subagents', { startActivation: async (spec: Record<string, unknown>) => { seenParent = spec.parent; return { childId: 'second', result: Promise.resolve({ stopReason: 'completed', structured: { version: 2 } }) } } })
  const second = await port.activate(request)
  assert.equal(second.childSessionId, 'second')
  assert.deepEqual(await second.result, { version: 2 })
  assert.deepEqual(seenParent, { id: 's-live@replaced' })
})
