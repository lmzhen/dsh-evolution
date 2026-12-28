import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TASK_DEFINITIONS, TASK_SUBMIT_TOOL, createPlatformTaskExecutor,
  JOB_TOKEN_OPTION, OutcomeInjector,
} from '../../src/agency/index.ts'
import type { TaskExecutionRequest } from '../../src/agency/index.ts'
import { LIMITS } from '../../src/shared/limits.ts'
import { createEventBus, createFakeSubmitPlatform, reviewOutput } from '../_support/task-fixtures.ts'

function requestOf(overrides: Partial<TaskExecutionRequest> = {}): TaskExecutionRequest {
  const kind = overrides.kind ?? 'review.deep'
  const input = overrides.input ?? { skillIds: ['alpha'] }
  const definition = TASK_DEFINITIONS[kind]
  return {
    kind, prompt: definition.buildPrompt(input), input, outputSchema: definition.outputSchema,
    signal: new AbortController().signal, sessionId: 'sess-parent', token: 'token-1',
    ...overrides,
  }
}

function servicesOf(platform: { agents: unknown; subagents: unknown }) {
  return (name: string): unknown => name === 'agents' ? platform.agents : name === 'subagents' ? platform.subagents : undefined
}

test('outcome tool exists only in the task child scope and submits the validated result', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit })
  const request = requestOf()
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  assert.equal(executor.available(), true)
  const handle = await executor.start(request)
  const activation = platform.activations[0]!
  assert.equal(handle.childSessionId, 'child-1')
  assert.equal(activation.spec.provider, 'spawn')
  assert.equal(activation.spec.label, 'review.deep')
  assert.equal(activation.spec.delivery, 'caller')
  assert.equal(activation.spec.parent, platform.parent)
  assert.equal('outputSchema' in activation.spec, false, 'the removed platform structured-output protocol is not used')
  assert.deepEqual(activation.spec.agentOptions, { [JOB_TOKEN_OPTION]: 'token-1' })
  const prompt = (activation.spec.prompt as Array<{ text?: string }>)[0]?.text ?? ''
  assert.match(prompt, /Review the supplied skills/)
  assert.match(prompt, /Input JSON/)
  assert.match(prompt, new RegExp(TASK_SUBMIT_TOOL))
  assert.deepEqual(activation.tools.map((tool) => tool.name), [TASK_SUBMIT_TOOL])
  assert.deepEqual(activation.restrictCalls, [{ deny: ['pwsh', 'bash', 'terminal'] }], 'task children deny shell/terminal tools in their own scope')
  const tool = activation.tools[0]!
  assert.equal(tool.parameters, request.outputSchema)
  assert.equal((tool as { host?: unknown }).host, 'independent', 'the in-memory submit tool must not be routed to an exec host')
  assert.equal(typeof tool.execute, 'function')
  assert.equal(JSON.stringify(tool).includes(JOB_TOKEN_OPTION), false, 'the token is internal AgentOptions state, not exposed on the tool')
  assert.equal(JSON.stringify(tool).includes('token-1'), false)

  const output = reviewOutput('one issue')
  const result = await activation.submit(output)
  assert.deepEqual(result, { ok: true })
  assert.equal(activation.concluded(), 1, 'a valid submission concludes the native turn')
  assert.equal(handle.result instanceof Promise, true)
  activation.resolveCompleted()
  assert.deepEqual(await handle.result, output)
  await handle.cancel?.('cancelled')
  assert.equal(activation.disposeCount(), 1)
})

test('outcome tool rejects invalid/out-of-scope/oversized submissions without accepting them, then accepts a corrected result', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit })
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  const handle = await executor.start(requestOf())
  const activation = platform.activations[0]!
  await assert.rejects(() => activation.submit({ summary: 'x', findings: [{ skillId: 'alpha', severity: 'bogus', message: 'bad' }] }), /JOB_OUTPUT_INVALID/)
  await assert.rejects(() => activation.submit({ summary: 'x', findings: [{ skillId: 'beta', severity: 'warn', message: 'out of scope' }] }), /out-of-scope/)
  await assert.rejects(() => activation.submit({ summary: 'x'.repeat(LIMITS.maxRunResultBytes + 10), findings: [] }), /max-run-result-bytes/)
  assert.equal(activation.concluded(), 0)
  const good = reviewOutput('fixed')
  assert.deepEqual(await activation.submit(good), { ok: true })
  await assert.rejects(() => activation.submit(reviewOutput('second')), /already submitted/)
  activation.resolveCompleted()
  assert.deepEqual(await handle.result, good)
})

test('a completed turn without a valid submission fails; a non-completed turn fails even after submission', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit })
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  const missing = await executor.start(requestOf())
  platform.activations[0]!.resolveCompleted()
  await assert.rejects(() => missing.result, /without submitting a task result/)

  const second = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit })
  const executor2 = createPlatformTaskExecutor(servicesOf(second), bus.subscribe)
  const handle2 = await executor2.start(requestOf())
  const activation2 = second.activations[0]!
  assert.deepEqual(await activation2.submit(reviewOutput()), { ok: true })
  activation2.resolve('error', 'stopped early')
  await assert.rejects(() => handle2.result, /stopped without completing \(error\): stopped early/)
})

test('missing services, missing parent, missing event subscription and non-subagent children fail closed', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit })
  const missing = createPlatformTaskExecutor(() => undefined, bus.subscribe)
  assert.equal(missing.available(), false)
  await assert.rejects(() => missing.start(requestOf()), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'no-subagent')
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  await assert.rejects(() => executor.start(requestOf({ sessionId: 'missing-parent' })), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'no-live-session')

  const noSubscribe = createPlatformTaskExecutor(servicesOf(platform), undefined)
  await assert.rejects(() => noSubscribe.start(requestOf()), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'submit-tool-unavailable')

  const wrongOrigin = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit, origin: 'user' })
  const executor2 = createPlatformTaskExecutor(servicesOf(wrongOrigin), bus.subscribe)
  await assert.rejects(() => executor2.start(requestOf()), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'submit-tool-unavailable')
  assert.equal(wrongOrigin.activations[0]?.tools.length, 0)
  assert.equal(wrongOrigin.disposed.length, 1, 'a child without the submit tool is disposed rather than left running')
})

test('unrelated agent/created events are ignored and the submit tool is never registered globally', async () => {
  const bus = createEventBus()
  const platform = createFakeSubmitPlatform({ parentId: 'sess-parent', emit: bus.emit })
  const executor = createPlatformTaskExecutor(servicesOf(platform), bus.subscribe)
  const handle = await executor.start(requestOf())
  // A normal user agent and a subagent from another task carry no matching token.
  bus.emit('agent/created', { agent: { id: 'user-agent', options: {}, session: { header: { id: 'user-agent', origin: 'user' } }, ctx: { inject: () => { throw new Error('must not inject') } } } })
  bus.emit('agent/created', { agent: { id: 'other-child', options: { [JOB_TOKEN_OPTION]: 'token-other' }, session: { header: { id: 'other-child', origin: 'subagent' } }, ctx: { inject: () => { throw new Error('must not inject') } } } })
  assert.equal(platform.activations[0]!.tools.length, 1)
  assert.equal(bus.listenerCount('agent/created'), 1)
  const activation = platform.activations[0]!
  assert.deepEqual(await activation.submit(reviewOutput()), { ok: true })
  activation.resolveCompleted()
  assert.deepEqual(await handle.result, reviewOutput())
  executor.dispose()
  assert.equal(bus.listenerCount('agent/created'), 0, 'the global listener is released with the executor')
})

test('WP5 F13 platform executor resolves late-mounted and replaced services per call', async () => {
  const bus = createEventBus()
  const services = new Map<string, unknown>()
  let firstParent: unknown
  let secondParent: unknown
  const emitChild = (agentOptions: Record<string, unknown>, childId: string): Array<{ execute(args: unknown, exec?: unknown): Promise<unknown> }> => {
    const tools: Array<{ execute(args: unknown, exec?: unknown): Promise<unknown> }> = []
    bus.emit('agent/created', { agent: { id: childId, options: agentOptions, session: { header: { id: childId, origin: 'subagent' } }, ctx: { tools: { restrict() {} }, inject: (_deps: string[], cb: (scope: { tools: { register(tool: unknown): void } }) => void) => cb({ tools: { register: (tool: unknown) => { tools.push(tool as { execute(args: unknown, exec?: unknown): Promise<unknown> }) } } }) } } })
    return tools
  }
  const makeActivation = (childId: string, parent: unknown) => async (spec: Record<string, unknown>) => {
    if (childId === 'first') firstParent = spec.parent
    else secondParent = spec.parent
    const tools = emitChild(spec.agentOptions as Record<string, unknown>, childId)
    await tools[0]!.execute(reviewOutput())
    return { childId, result: Promise.resolve({ stopReason: 'completed', output: [] }), dispose: async () => {} }
  }
  const executor = createPlatformTaskExecutor((name) => services.get(name), bus.subscribe)
  assert.equal(executor.available(), false)
  await assert.rejects(() => executor.start(requestOf()), (error: { code?: string }) => error.code === 'JOB_UNAVAILABLE')
  services.set('agents', { get: (id: string) => ({ id }) })
  services.set('subagents', { startActivation: makeActivation('first', null) })
  assert.equal(executor.available(), true)
  const first = await executor.start(requestOf())
  assert.deepEqual(await first.result, reviewOutput())
  services.set('agents', { get: (id: string) => ({ id: id + '@replaced' }) })
  services.set('subagents', { startActivation: makeActivation('second', null) })
  const second = await executor.start(requestOf())
  assert.equal(second.childSessionId, 'second')
  assert.deepEqual(await second.result, reviewOutput())
  assert.deepEqual(secondParent, { id: 'sess-parent@replaced' })
  void firstParent
})

test('OutcomeInjector registers only for a matching token and disposes cleanly', () => {
  const bus = createEventBus()
  const injector = new OutcomeInjector(bus.subscribe)
  const state = injector.expect(requestOf({ token: 'tok' }), TASK_DEFINITIONS['review.deep'])
  assert.equal(state.toolRegistered, false)
  let registered: unknown
  bus.emit('agent/created', { agent: { id: 'c1', options: { [JOB_TOKEN_OPTION]: 'tok' }, session: { header: { id: 'c1', origin: 'subagent' } }, ctx: { tools: { restrict() {} }, inject: (_deps: string[], cb: (scope: { tools: { register(tool: unknown): void } }) => void) => cb({ tools: { register: (tool: unknown) => { registered = tool } } }) } } })
  assert.equal(state.toolRegistered, true)
  assert.equal((registered as { name?: string }).name, TASK_SUBMIT_TOOL)
  injector.release('tok')
  assert.equal(injector.stateOf('tok'), undefined)
  injector.dispose()
  assert.equal(bus.listenerCount('agent/created'), 0)
})

test('OutcomeInjector records an error and does not consider the tool usable when shell hardening is unavailable', () => {
  const bus = createEventBus()
  const injector = new OutcomeInjector(bus.subscribe)
  const state = injector.expect(requestOf({ token: 'tok-no-restrict' }), TASK_DEFINITIONS['review.deep'])
  bus.emit('agent/created', { agent: { id: 'c2', options: { [JOB_TOKEN_OPTION]: 'tok-no-restrict' }, session: { header: { id: 'c2', origin: 'subagent' } }, ctx: { inject: (_deps: string[], cb: (scope: { tools: { register(tool: unknown): void } }) => void) => cb({ tools: { register() {} } }) } } })
  assert.equal(state.toolRegistered, true)
  assert.equal(state.error instanceof Error, true)
  assert.match((state.error as Error).message, /tools\.restrict/)
  injector.release('tok-no-restrict')
  injector.dispose()
})
