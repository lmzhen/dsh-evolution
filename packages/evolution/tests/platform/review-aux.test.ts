import assert from 'node:assert/strict'
import test from 'node:test'
import { createReviewPorts } from '../../src/platform/review-aux.ts'

test('review aux ports use live model selection and assemble text/tool calls', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = {
    async *stream(options: Record<string, unknown>) {
      seen.push(options)
      yield { type: 'text-delta', index: 0, text: 'review ' }
      yield { type: 'tool-call-delta', index: 1, id: 'c1', name: 'review_done', argumentsDelta: '{"summary":' }
      yield { type: 'tool-call-delta', index: 1, id: 'c1', argumentsDelta: '"ok"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const agent = { model: { current: () => ({ provider: 'p', model: 'm' }) } }
  const ports = createReviewPorts(llm, agent)
  assert.ok(ports !== undefined)
  const turn = await ports.model.next({
    boundary: { messages: [{ content: [{ type: 'text', text: 'parent text' }] }] },
    conversation: { instruction: 'do review', turns: [] },
    tools: [{ name: 'review_done', description: 'finish', parameters: { type: 'object' } }],
    signal: new AbortController().signal,
  })
  assert.equal(turn.text, 'review ')
  assert.deepEqual(turn.toolCalls, [{ id: 'c1', name: 'review_done', arguments: '{"summary":"ok"}' }])
  assert.equal(seen[0]?.provider, 'p')
  assert.equal(seen[0]?.model, 'm')
  assert.equal(seen[0]?.system, 'do review')
  const executed = await ports.tools.execute({ calls: [{ id: 'c1', name: 'skill', arguments: '{}' }], signal: new AbortController().signal, boundary: {} })
  assert.equal(executed.results[0]?.isError, true)
  assert.equal(executed.results[0]?.code, 'UNKNOWN_ACTION')
  assert.equal(createReviewPorts(llm, { model: { current: () => undefined } }), undefined)
})

test('review aux ports expose and execute parent tools through the platform tools service', async () => {
  const llm = {
    async *stream() {
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const agent = { id: 'agent-1', model: { current: () => ({ provider: 'p', model: 'm' }) } }
  const seen: Array<Record<string, unknown>> = []
  const tools = {
    getAll: (scope: unknown) => {
      assert.equal(scope, agent)
      return [{ name: 'skill_search', description: 'search', parameters: { type: 'object' } }]
    },
    execute: async (input: Record<string, unknown>) => {
      seen.push(input)
      return { results: [{ callId: 'c1', result: { isError: false, content: [{ type: 'text', text: 'found' }] } }] }
    },
  }
  const ports = createReviewPorts(llm, agent, tools)
  assert.ok(ports !== undefined)
  assert.deepEqual(ports.toolsCatalog.map((tool) => tool.name), ['skill_search'])
  const executed = await ports.tools.execute({ calls: [{ id: 'c1', name: 'skill_search', arguments: '{"q":"x"}' }], signal: new AbortController().signal, boundary: {} })
  assert.deepEqual(executed.results, [{ callId: 'c1', isError: false, text: 'found' }])
  assert.equal(seen[0]?.agent, agent)
  assert.equal((seen[0]?.calls as Array<{ type: string }>)[0]?.type, 'tool-call')
})

test('WP7 P2-11: aux parent prefix preserves assistant/user roles and tool-call/tool-result payloads', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = {
    async *stream(options: Record<string, unknown>) {
      seen.push(options)
      yield { type: 'text-delta', index: 0, text: 'ok' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ports = createReviewPorts(llm, { model: { current: () => ({ provider: 'p', model: 'm' }) } })
  assert.ok(ports !== undefined)
  await ports.model.next({
    boundary: { messages: [
      { role: 'user', content: [{ type: 'text', text: 'fix the build' }] },
      { message: { role: 'assistant', content: [{ type: 'text', text: 'inspecting' }, { type: 'tool-call', name: 'read', input: { path: 'a.ts' } }] } },
      { role: 'tool-call', name: 'read', id: 'c1', arguments: '{"path":"a.ts"}' },
      { role: 'tool-result', data: { callId: 'c1', message: { content: [{ type: 'text', text: 'ERROR: missing export' }] } } },
    ] },
    conversation: { instruction: 'review', turns: [] },
    tools: [],
    signal: new AbortController().signal,
  })
  const messages = seen[0]?.messages as Array<{ role: string; content: Array<{ text?: string }> }>
  assert.deepEqual(messages.map(message => message.role), ['user', 'assistant', 'user', 'user'])
  const texts = messages.map(message => message.content.map(block => block.text ?? '').join(''))
  assert.equal(texts[0], 'fix the build')
  assert.ok(texts[1]?.includes('inspecting') && texts[1]?.includes('tool-call'))
  assert.ok(texts[1]?.includes('a.ts'))
  assert.ok(texts[2]?.includes('[tool-call read]') && texts[2]?.includes('a.ts'))
  assert.ok(texts[3]?.includes('[tool-result]') && texts[3]?.includes('ERROR: missing export'))
  assert.equal(texts.some(text => text.includes('[parent ')), false)
})

test('DSH 0.3.0-rc.4 forAdapter contract: assistant prefixes are model messages, user inputs stay request-only', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = {
    async *stream(options: Record<string, unknown>) {
      for (const raw of options.messages as Array<{ role: string; source?: { replayState?: unknown } }>) {
        // Mirrors rc.4 LlmRuntime.forAdapter: assistant messages read source.replayState.
        if (raw.role === 'assistant' && raw.source === undefined) throw new TypeError("Cannot read properties of undefined (reading 'replayState')")
      }
      seen.push(options)
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ports = createReviewPorts(llm, { model: { current: () => ({ provider: 'deepseek-account', model: 'deepseek-flash' }) } })
  assert.ok(ports !== undefined)
  await ports.model.next({
    boundary: { messages: [
      { role: 'user', content: [{ type: 'text', text: 'question' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'answer' }] },
      { message: { role: 'assistant', content: [{ type: 'text', text: 'wrapped answer' }] } },
    ] },
    conversation: { instruction: 'review', turns: [{ text: 'turn', calls: [], results: [] }] },
    tools: [],
    signal: new AbortController().signal,
  })
  const messages = seen[0]?.messages as Array<Record<string, unknown>>
  assert.deepEqual(messages.map((message) => message.role), ['user', 'assistant', 'assistant', 'user'])
  for (const [index, message] of messages.entries()) {
    if (message.role === 'assistant') {
      assert.equal(typeof message.id, 'string')
      assert.equal(message.id !== '', true)
      assert.deepEqual(message.source, { kind: 'model', provider: 'deepseek-account', model: 'deepseek-flash' })
      assert.equal(Object.hasOwn(message.source as object, 'replayState'), false)
    } else {
      assert.equal(Object.hasOwn(message, 'id'), false)
      assert.equal(Object.hasOwn(message, 'source'), false)
      if (index === 3) assert.ok((message.content as Array<{ text?: string }>)[0]?.text?.startsWith('assistant: turn'))
    }
  }
  assert.equal(messages[1]?.id === messages[2]?.id, false)
})
