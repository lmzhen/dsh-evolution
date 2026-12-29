import assert from 'node:assert/strict'
import test from 'node:test'
import { captureReviewPrefix, createReviewPorts } from '../../src/platform/review-aux.ts'

const PARENT_TOOLS = [{ name: 'read', description: 'read a file', parameters: { type: 'object' } }]
const PARENT_MESSAGES = [
  { id: 's1', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 'system prompt' }] },
  { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'fix the bug' }] },
  { id: 'a0', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm', replayState: { response: { id: 'r0' }, blocks: [{ signature: 'sig0' }] } }, content: [{ type: 'reasoning', text: 'parent thought' }, { type: 'tool-call', id: 'c0', name: 'read', arguments: '{"path":"a.ts"}' }] },
  { id: 't0', role: 'tool', source: { kind: 'tool', callId: 'c0' }, toolCallId: 'c0', content: [{ type: 'text', text: 'file body' }], isError: false },
  { id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm', replayState: { response: { id: 'r1' }, blocks: [{ signature: 'sig1' }, {}] } }, content: [{ type: 'reasoning', text: 'parent thought 2' }, { type: 'text', text: 'done' }] },
]

function parentPrefix(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    seq: 12,
    header: { config: { provider: 'p', model: 'm', reasoningEffort: 'high', maxTokens: 1000, temperature: 0.2, stop: ['END'] }, tools: PARENT_TOOLS },
    messages: PARENT_MESSAGES,
    toolHistory: { tools: PARENT_TOOLS, updates: [] },
    ...over,
  }
}

function inputOf(prefix: unknown, over: Record<string, unknown> = {}): Parameters<NonNullable<ReturnType<typeof createReviewPorts>>['model']['next']>[0] {
  return {
    boundary: { sessionId: 'sess-1', messages: [], prefix },
    conversation: { instruction: 'do the review', turns: [] },
    tools: PARENT_TOOLS,
    signal: new AbortController().signal,
    ...over,
  }
}

test('captureReviewPrefix freezes header config, tools, messages and tool history synchronously', () => {
  const header = { config: { provider: 'p', model: 'm' }, tools: PARENT_TOOLS }
  const messages = [{ id: 'u1', role: 'user', content: [] }]
  const history = { tools: PARENT_TOOLS, updates: [{ messageId: 'old', additions: [] }] }
  const session = { seq: 7, requestHeader: () => header, deriveMessages: () => messages, toolHistory: () => history }
  const prefix = captureReviewPrefix(session)
  assert.ok(prefix !== undefined)
  assert.equal(prefix.seq, 7)
  assert.deepEqual(prefix.header.config, { provider: 'p', model: 'm' })
  assert.notEqual(prefix.messages, messages)
  assert.equal(prefix.messages[0], messages[0])
  assert.notEqual(prefix.header.tools, PARENT_TOOLS)
  assert.deepEqual(prefix.header.tools?.map((tool) => tool.name), ['read'])
  assert.notEqual(prefix.toolHistory, history)
  assert.notEqual(prefix.toolHistory.tools, PARENT_TOOLS)
  assert.equal(prefix.toolHistory.updates[0]?.messageId, 'old')
  const noHistory = captureReviewPrefix({ seq: 3, requestHeader: () => header, deriveMessages: () => [] })
  assert.deepEqual(noHistory?.toolHistory, { tools: PARENT_TOOLS, updates: [] })
  assert.equal(captureReviewPrefix(null), undefined)
  assert.equal(captureReviewPrefix({}), undefined)
  assert.equal(captureReviewPrefix({ requestHeader: () => undefined, deriveMessages: () => [] }), undefined)
  assert.equal(captureReviewPrefix({ requestHeader: () => ({ config: [] }), deriveMessages: () => [] }), undefined)
  assert.equal(captureReviewPrefix({ requestHeader: () => header, deriveMessages: () => 'nope' }), undefined)
  assert.equal(captureReviewPrefix({ requestHeader: () => { throw new Error('header gone') }, deriveMessages: () => [] }), undefined)
  assert.equal(captureReviewPrefix({ requestHeader: () => header, deriveMessages: () => { throw new Error('SESSION_STATE_UNREGISTERED') } }), undefined)
  assert.equal(captureReviewPrefix({ requestHeader: () => header, deriveMessages: () => [], toolHistory: () => { throw new Error('SESSION_STATE_UNREGISTERED') } }), undefined)
})

test('frozen prefix request: parent messages/tools/toolHistory stay identical, only the instruction is appended, no system override', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = {
    async *stream(options: Record<string, unknown>) {
      seen.push(options)
      yield { type: 'block-start', index: 0, blockType: 'reasoning' }
      yield { type: 'reasoning-delta', index: 0, text: 'pondering' }
      yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'pondering' } }
      yield { type: 'block-start', index: 1, blockType: 'text' }
      yield { type: 'text-delta', index: 1, text: '{"summary":"ok"}' }
      yield { type: 'block-end', index: 1, block: { type: 'text', text: '{"summary":"ok"}' } }
      yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 64, cacheWriteTokens: 2 } }
      yield { type: 'finish', reason: { kind: 'stop' }, replayState: { response: { rid: 'r1' }, blocks: [{ signature: 's0' }, {}] } }
    },
  }
  const prefix = parentPrefix()
  const ports = createReviewPorts(llm, { model: { current: () => ({ provider: 'p', model: 'm' }) } })
  assert.ok(ports !== undefined)
  const turn = await ports.model.next(inputOf(prefix))
  const options = seen[0]!
  assert.equal(options.provider, 'p')
  assert.equal(options.model, 'm')
  assert.equal(options.reasoningEffort, 'high')
  assert.equal(options.maxTokens, 1000)
  assert.equal(options.temperature, 0.2)
  assert.deepEqual(options.stop, ['END'])
  assert.equal(Object.hasOwn(options, 'system'), false, 'the parent system prompt stays in messages; no review system override')
  assert.equal(options.sessionId, 'sess-1')
  const messages = options.messages as Array<Record<string, unknown>>
  assert.deepEqual(messages.map((message) => message.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'user'])
  const parentMessages = (prefix.messages as unknown[])
  for (const [index, message] of parentMessages.entries()) assert.equal(messages[index], message, `parent message ${index} is replayed verbatim`)
  const instruction = messages[parentMessages.length]!
  assert.equal(instruction.source && (instruction.source as { kind?: string }).kind, 'evolution-review')
  assert.deepEqual(instruction.content, [{ type: 'text', text: 'do the review' }])
  assert.deepEqual((options.tools as Array<{ name: string }>).map((tool) => tool.name), ['read'])
  const history = options.toolHistory as { tools: Array<{ name: string }>; updates: Array<{ messageId: string; additions: Array<{ name: string }> }> }
  assert.deepEqual(history.tools.map((tool) => tool.name), ['read'])
  assert.equal(history.updates.length, 0)
  assert.equal(turn.text, '{"summary":"ok"}')
  assert.deepEqual(turn.toolCalls, [])
  assert.deepEqual(turn.usage, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 64, cacheWriteTokens: 2 })
  const assistant = turn.assistant as { id: string; role: string; content: Array<{ type: string }>; source: { kind: string; provider: string; model: string; replayState?: unknown } }
  assert.equal(assistant.role, 'assistant')
  assert.equal(typeof assistant.id, 'string')
  assert.deepEqual(assistant.content.map((block) => block.type), ['reasoning', 'text'])
  assert.equal(assistant.source.kind, 'model')
  assert.equal(assistant.source.provider, 'p')
  assert.equal(assistant.source.model, 'm')
  assert.deepEqual(assistant.source.replayState, { response: { rid: 'r1' }, blocks: [{ signature: 's0' }, {}] })
})

test('later rounds replay the original assistant message (reasoning + replay state) followed by tool results', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = { async *stream(options: Record<string, unknown>) { seen.push(options); yield { type: 'text-delta', index: 0, text: 'done' }; yield { type: 'finish', reason: { kind: 'stop' } } } }
  const assistant = {
    id: 'round-1-assistant', role: 'assistant',
    source: { kind: 'model', provider: 'p', model: 'm', replayState: { response: { rid: 'round1' }, blocks: [{ signature: 'rs' }] } },
    content: [{ type: 'reasoning', text: 'why' }, { type: 'tool-call', id: 'c1', name: 'memory', arguments: '{}' }],
  }
  const oldDeveloper = { id: 'u-old', role: 'developer', source: { kind: 'evolution-review' }, content: [{ type: 'text', text: 'old update' }] }
  const parentMessages = [...PARENT_MESSAGES, oldDeveloper]
  const prefix = parentPrefix({ messages: parentMessages, toolHistory: { tools: PARENT_TOOLS, updates: [{ messageId: 'u-old', additions: [] }] } })
  const ports = createReviewPorts(llm, { model: { current: () => ({ provider: 'p', model: 'm' }) } })
  assert.ok(ports !== undefined)
  await ports.model.next(inputOf(prefix, {
    conversation: {
      instruction: 'do the review',
      turns: [{
        text: '',
        assistant,
        calls: [{ id: 'c1', name: 'memory', arguments: '{}' }, { id: 'c2', name: 'bash', arguments: '{}' }, { id: 'c3', name: 'skill_search', arguments: '{}' }],
        results: [{ callId: 'c1', isError: false, text: 'saved' }, { callId: 'c2', isError: true, text: 'not allowed' }],
      }],
    },
  }))
  const options = seen[0]!
  const messages = options.messages as Array<Record<string, unknown>>
  assert.deepEqual(messages.slice(0, parentMessages.length), parentMessages)
  assert.equal(messages[parentMessages.length]?.role, 'user')
  assert.equal(messages[parentMessages.length + 1], assistant, 'assistant message object is replayed verbatim with replay state and reasoning blocks')
  const toolMessages = messages.slice(parentMessages.length + 2)
  assert.deepEqual(toolMessages.map((message) => message.role), ['tool', 'tool', 'tool'])
  assert.deepEqual(toolMessages.map((message) => message.toolCallId), ['c1', 'c2', 'c3'])
  assert.deepEqual(toolMessages[0]?.source, { kind: 'tool', callId: 'c1' })
  assert.deepEqual(toolMessages[0]?.content, [{ type: 'text', text: 'saved' }])
  assert.equal(toolMessages[0]?.isError, false)
  assert.equal(toolMessages[1]?.isError, true)
  assert.deepEqual(toolMessages[1]?.content, [{ type: 'text', text: 'not allowed' }])
  assert.equal(toolMessages[2]?.isError, true)
  assert.deepEqual(toolMessages[2]?.content, [{ type: 'text', text: 'tool returned no result' }])
  const history = options.toolHistory as { updates: Array<{ messageId: string }> }
  assert.equal(history.updates.length, 1)
  assert.equal(history.updates[0]?.messageId, 'u-old')
})

test('an invalid final reply replays its assistant message and the correction user message without touching tools', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = { async *stream(options: Record<string, unknown>) { seen.push(options); yield { type: 'text-delta', index: 0, text: '{"summary":"fixed"}' }; yield { type: 'finish', reason: { kind: 'stop' } } } }
  const assistant = { id: 'bad-assistant', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: 'not json' }] }
  const prefix = parentPrefix()
  const ports = createReviewPorts(llm, { model: { current: () => ({ provider: 'p', model: 'm' }) } })
  assert.ok(ports !== undefined)
  await ports.model.next(inputOf(prefix, {
    conversation: {
      instruction: 'do the review',
      turns: [{ text: 'not json', assistant, calls: [], results: [], correction: 'your previous reply did not contain the required final JSON report' }],
    },
  }))
  const options = seen[0]!
  const messages = options.messages as Array<Record<string, unknown>>
  const parentMessages = prefix.messages as unknown[]
  assert.equal(messages.length, parentMessages.length + 3)
  assert.equal(messages[parentMessages.length]?.role, 'user')
  assert.equal(messages[parentMessages.length + 1], assistant)
  const correction = messages[parentMessages.length + 2]!
  assert.equal(correction.role, 'user')
  assert.deepEqual(correction.source, { kind: 'evolution-review' })
  assert.deepEqual(correction.content, [{ type: 'text', text: 'your previous reply did not contain the required final JSON report' }])
  assert.deepEqual((options.tools as Array<{ name: string }>).map((tool) => tool.name), ['read'])
  const history = options.toolHistory as { tools: Array<{ name: string }>; updates: unknown[] }
  assert.deepEqual(history.tools.map((tool) => tool.name), ['read'])
  assert.equal(history.updates.length, 0)
})

test('stream finish failures reject with the platform code and detail; missing prefix rejects explicitly', async () => {
  const failing = {
    async *stream() {
      yield { type: 'block-start', index: 0, blockType: 'reasoning' }
      yield { type: 'reasoning-delta', index: 0, text: 'partial' }
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'INVALID_REQUEST', message: 'content[].thinking is required' } } }
    },
  }
  const ports = createReviewPorts(failing, { model: { current: () => ({ provider: 'p', model: 'm' }) } })
  assert.ok(ports !== undefined)
  await assert.rejects(() => ports.model.next(inputOf(parentPrefix())), /INVALID_REQUEST.*content\[\]\.thinking/)
  await assert.rejects(() => ports.model.next(inputOf(undefined)), /frozen parent prefix is unavailable/)
  await assert.rejects(() => ports.model.next(inputOf(parentPrefix({ header: { config: { provider: '' }, tools: [] } }))), /no model route/)
})

test('review aux ports keep live selection requirement, parent tool catalog and platform tool result mapping', async () => {
  const llm = { async *stream() { yield { type: 'finish', reason: { kind: 'stop' } } } }
  const agent = { id: 'agent-1', model: { current: () => ({ provider: 'p', model: 'm' }) } }
  const executedInputs: Array<Record<string, unknown>> = []
  const tools = {
    getAll: (scope: unknown) => {
      assert.equal(scope, agent)
      return [{ name: 'skill_search', description: 'search', parameters: { type: 'object' } }]
    },
    execute: async (input: Record<string, unknown>) => {
      executedInputs.push(input)
      return { results: [{ callId: 'c1', result: { isError: false, content: [{ type: 'text', text: 'found' }] } }, { callId: 'c2', result: { isError: true, content: [], error: { message: 'denied', info: { code: 'REVIEW_DENIED' } } } }] }
    },
  }
  const ports = createReviewPorts(llm, agent, tools)
  assert.ok(ports !== undefined)
  assert.deepEqual(ports.toolsCatalog.map((tool) => tool.name), ['skill_search'])
  const executed = await ports.tools.execute({ calls: [{ id: 'c1', name: 'skill_search', arguments: '{"q":"x"}' }, { id: 'c2', name: 'skill_search', arguments: '{}' }], signal: new AbortController().signal, boundary: {} })
  assert.deepEqual(executed.results, [{ callId: 'c1', isError: false, text: 'found' }, { callId: 'c2', isError: true, text: '', code: 'REVIEW_DENIED' }])
  assert.equal(executedInputs[0]?.agent, agent)
  assert.equal((executedInputs[0]?.calls as Array<{ type: string }>)[0]?.type, 'tool-call')
  const bare = createReviewPorts(llm, agent)
  assert.ok(bare !== undefined)
  const noTools = await bare.tools.execute({ calls: [{ id: 'c1', name: 'skill', arguments: '{}' }], signal: new AbortController().signal, boundary: {} })
  assert.equal(noTools.results[0]?.isError, true)
  assert.equal(noTools.results[0]?.code, 'UNKNOWN_ACTION')
  assert.equal(createReviewPorts(llm, { model: { current: () => undefined } }), undefined)
  assert.ok(createReviewPorts(llm, {}, undefined, { provider: 'p', model: 'm' }) !== undefined, 'explicit selection works without agent.model.current')
  const failingTools = createReviewPorts(llm, agent, { getAll: () => [], execute: async () => { throw new Error('tool down') } })
  const failed = await failingTools!.tools.execute({ calls: [{ id: 'c1', name: 'skill_search', arguments: '{}' }], signal: new AbortController().signal, boundary: {} })
  assert.equal(failed.results[0]?.isError, true)
  assert.match(failed.results[0]?.text ?? '', /tool down/)
})
