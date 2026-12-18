import assert from 'node:assert/strict'
import test from 'node:test'
import { createReviewPorts } from '../../src/jobs/review-aux.ts'

test('review aux ports use live model selection and assemble text/tool calls', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = {
    async *stream(options: Record<string, unknown>) {
      seen.push(options)
      yield { type: 'text-delta', index: 0, text: 'review ' }
      yield { type: 'tool-call-delta', index: 1, id: 'c1', name: 'review_done', argumentsDelta: '{"summary":' }
      yield { type: 'tool-call-delta', index: 1, id: 'c1', argumentsDelta: '"ok"}' }
      yield { type: 'finish', reason: 'stop' }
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
      yield { type: 'finish', reason: 'stop' }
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
