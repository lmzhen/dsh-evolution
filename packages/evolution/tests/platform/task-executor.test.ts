import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TASK_DEFINITIONS, TASK_SUBMIT_TOOL, TASK_CHILD_PRESET, createPlatformTaskExecutor, JOB_TOKEN_OPTION,
} from '../../src/agency/index.ts'
import type { TaskExecutionRequest } from '../../src/agency/index.ts'
import { createEventBus, createFakeSubmitPlatform, reviewOutput } from '../_support/task-fixtures.ts'

function requestOf(overrides: Partial<TaskExecutionRequest> = {}): TaskExecutionRequest {
  const kind = overrides.kind ?? 'review.deep'
  const input = overrides.input ?? { skillIds: ['alpha'] }
  const definition = TASK_DEFINITIONS[kind]
  return {
    kind, prompt: definition.buildPrompt(input), input, outputSchema: definition.outputSchema,
    signal: new AbortController().signal, sessionId: 's1', token: 'token-platform',
    ...overrides,
  }
}

function servicesOf(platform: { agents: unknown; subagents: unknown }) {
  return (name: string): unknown => name === 'agents' ? platform.agents : name === 'subagents' ? platform.subagents : undefined
}

test('platform task executor starts a real spawn subagent without outputSchema and resolves the submitted outcome', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 's1', emit: bus.emit })
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  assert.equal(executor.available(), true)
  const handle = await executor.start(requestOf({ kind: 'merge.author', input: { target: 'target', sources: ['a', 'b'] }, sessionId: 's1' }))
  const activation = platform.activations[0]!
  assert.equal(handle.childSessionId, 'child-1')
  assert.equal(activation.spec.provider, 'spawn')
  assert.equal(activation.spec.agentPreset, TASK_CHILD_PRESET)
  assert.equal(TASK_CHILD_PRESET, 'standard')
  assert.equal(activation.spec.delivery, 'caller')
  assert.equal(activation.spec.label, 'merge.author')
  assert.equal('outputSchema' in activation.spec, false)
  assert.deepEqual(activation.spec.agentOptions, { [JOB_TOKEN_OPTION]: 'token-platform' })
  const prompt = (activation.spec.prompt as Array<{ text?: string }>)[0]?.text ?? ''
  assert.match(prompt, /Input JSON/)
  assert.match(prompt, /evolution_job_submit/)
  assert.deepEqual(activation.tools.map((tool) => tool.name), [TASK_SUBMIT_TOOL])
  const output = { target: 'target', content: '# merged', sources: ['a', 'b'] }
  assert.deepEqual(await activation.submit(output), { ok: true })
  activation.resolveCompleted()
  assert.deepEqual(await handle.result, output)
  await handle.cancel?.('cancelled')
  assert.equal(activation.disposeCount(), 1)
})

test('platform task executor rejects missing parents/services and ignores a structured field that has no submitted outcome', async () => {
  const bus = createEventBus()
  const missing = createPlatformTaskExecutor(() => undefined, bus.subscribe)
  assert.equal(missing.available(), false)
  await assert.rejects(() => missing.start(requestOf()), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'no-subagent')

  const platform = createFakeSubmitPlatform({ parentId: 's1', emit: bus.emit })
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  await assert.rejects(() => executor.start(requestOf({ sessionId: 'missing' })), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'no-live-session')

  // 0.4 removed `structured`; a legacy-shaped result without a submit-tool call must not be accepted or parsed.
  const handle = await executor.start(requestOf())
  platform.activations[0]!.result.resolve({ stopReason: 'completed', structured: { summary: 'legacy', findings: [] }, output: [{ type: 'text', text: '{"summary":"text-json","findings":[]}' }] })
  await assert.rejects(() => handle.result, /without submitting a task result/)
})

test('platform task executor rejects non-completed stop reasons even after a valid submission', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 's1', emit: bus.emit })
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  for (const stopReason of ['error', 'aborted', 'max-tokens', 'refusal'] as const) {
    const handle = await executor.start(requestOf())
    const activation = platform.activations.at(-1)!
    assert.deepEqual(await activation.submit(reviewOutput()), { ok: true })
    activation.resolve(stopReason, 'stopped early')
    await assert.rejects(() => handle.result, new RegExp(`${stopReason}.*stopped early`))
  }
  const missingReason = createFakeSubmitPlatform({ parentId: 's1', emit: bus.emit })
  const executor2 = createPlatformTaskExecutor(servicesOf(missingReason), bus.subscribe)
  const handle = await executor2.start(requestOf())
  missingReason.activations[0]!.result.resolve({ output: [] })
  await assert.rejects(() => handle.result, /missing stopReason/)
})

test('platform task executor fails closed when the child scope cannot deny shell tools', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 's1', emit: bus.emit, restrictThrows: true })
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  await assert.rejects(
    () => executor.start(requestOf()),
    (error: { code?: string; params?: { reason?: string; detail?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'submit-tool-unavailable' && /restrict unavailable/.test(String(error.params?.detail)),
  )
  assert.equal(platform.activations[0]?.disposeCount(), 1, 'the child is disposed when hardening fails before it can run')
  assert.equal(platform.activations[0]?.tools.length, 1, 'the submit tool was registered before hardening; no task turn was allowed to start')
})

test('platform task executor resolves late-mounted and replaced services per call', async () => {
  const bus = createEventBus()
  const services = new Map<string, unknown>()
  const parents: unknown[] = []
  const makeActivation = (childId: string) => async (spec: Record<string, unknown>) => {
    parents.push(spec.parent)
    const tools: Array<{ execute(args: unknown, exec?: unknown): Promise<unknown> }> = []
    bus.emit('agent/created', { agent: { id: childId, options: spec.agentOptions as Record<string, unknown>, session: { header: { id: childId, origin: 'subagent' } }, ctx: { tools: { restrict() {} }, inject: (_deps: string[], cb: (scope: { tools: { register(tool: unknown): void } }) => void) => cb({ tools: { register: (tool: unknown) => { tools.push(tool as { execute(args: unknown, exec?: unknown): Promise<unknown> }) } } }) } } })
    await tools[0]!.execute(reviewOutput())
    return { childId, result: Promise.resolve({ stopReason: 'completed', output: [] }), dispose: async () => {} }
  }
  const executor = createPlatformTaskExecutor((name) => services.get(name), bus.subscribe)
  assert.equal(executor.available(), false)
  await assert.rejects(() => executor.start(requestOf()), (error: { code?: string }) => error.code === 'JOB_UNAVAILABLE')
  services.set('agents', { get: (id: string) => ({ id }) })
  services.set('subagents', { startActivation: makeActivation('first') })
  assert.equal(executor.available(), true)
  const first = await executor.start(requestOf())
  assert.deepEqual(await first.result, reviewOutput())
  services.set('agents', { get: (id: string) => ({ id: id + '@replaced' }) })
  services.set('subagents', { startActivation: makeActivation('second') })
  const second = await executor.start(requestOf())
  assert.equal(second.childSessionId, 'second')
  assert.deepEqual(await second.result, reviewOutput())
  assert.deepEqual(parents, [{ id: 's1' }, { id: 's1@replaced' }])
  executor.dispose()
})
