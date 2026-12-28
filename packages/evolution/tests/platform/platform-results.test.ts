import assert from 'node:assert/strict'
import test from 'node:test'
import { createCuratorModelPort } from '../../src/platform/curator-model.ts'
import { finishFailure } from '../../src/platform/llm-stream.ts'
import { finishChunk, llmFailure, textStream, toolFailureResult } from '../_support/platform-fixtures.ts'
import { createReviewPorts } from '../../src/platform/review-aux.ts'

const PREFIX = { header: { config: { provider: 'p', model: 'm' } }, messages: [], toolHistory: { tools: [], updates: [] } }

test('WP5 finishFailure interprets real object FinishReason values and rejects error/aborted/max-tokens', () => {
  assert.equal(finishFailure((finishChunk('stop') as { reason?: unknown }).reason), null)
  assert.equal(finishFailure((finishChunk('tool-calls') as { reason?: unknown }).reason), null)
  assert.equal(finishFailure((finishChunk('max-tokens') as { reason?: unknown }).reason)?.kind, 'max-tokens')
  assert.equal(finishFailure((finishChunk('error', llmFailure({ code: 'RATE_LIMITED' })) as { reason?: unknown }).reason)?.code, 'RATE_LIMITED')
  assert.equal(finishFailure((finishChunk('aborted', llmFailure({ code: 'ABORTED' })) as { reason?: unknown }).reason)?.kind, 'aborted')
})

test('WP5 review/curator adapters reject model stream failures/truncation instead of returning partial text', async () => {
  const agent = { model: { current: () => ({ provider: 'p', model: 'm' }) } }
  const config = { get: (key: string) => key === 'curator.curatorProvider' ? 'p' : key === 'curator.curatorModel' ? 'm' : undefined }
  for (const [kind, failure] of [['error', llmFailure({ code: 'UPSTREAM' })], ['aborted', llmFailure({ code: 'ABORTED' })], ['max-tokens', undefined]] as const) {
    const llm = { async *stream() { for (const chunk of textStream('partial', { finish: kind, ...(failure === undefined ? {} : { failure }) })) yield chunk } }
    const review = createReviewPorts(llm, agent)!
    await assert.rejects(() => review.model.next({ boundary: { messages: [], prefix: PREFIX }, conversation: { instruction: 'review', turns: [] }, tools: [], signal: new AbortController().signal }), new RegExp(kind))
    const curator = createCuratorModelPort(config, llm)!
    await assert.rejects(() => curator.complete({ prompt: 'nominate', maxTokens: 64, timeoutMs: 1000 }, { provider: 'p', model: 'm' }), new RegExp(kind))
  }
})

test('WP5 review tool adapter reads real platform error.info.code', async () => {
  const llm = { async *stream() { yield finishChunk('stop') } }
  const agent = { id: 'a', model: { current: () => ({ provider: 'p', model: 'm' }) } }
  const tools = { getAll: () => [], execute: async () => ({ results: [{ callId: 'c1', result: toolFailureResult('REVIEW_DENIED', 'denied') }, { callId: 'c2', result: { isError: true, error: { message: 'old fake shape', code: 'WRONG_LOCATION' }, content: [] } }] }) }
  const review = createReviewPorts(llm, agent, tools)!
  const out = await review.tools.execute({ calls: [{ id: 'c1', name: 'skill', arguments: '{}' }, { id: 'c2', name: 'skill', arguments: '{}' }], signal: new AbortController().signal, boundary: {} })
  assert.equal(out.results[0]?.code, 'REVIEW_DENIED')
  assert.equal(out.results[1]?.code, undefined)
})

test('WP5 review aux accumulates real usage chunks and leaves usage undefined when absent', async () => {
  const agent = { model: { current: () => ({ provider: 'p', model: 'm' }) } }
  const withUsage = { async *stream() { for (const chunk of textStream('ok', { usage: { inputTokens: 120, outputTokens: 24, cacheReadTokens: 6, cacheWriteTokens: 4 } })) yield chunk } }
  const turn = await createReviewPorts(withUsage, agent)!.model.next({ boundary: { messages: [], prefix: PREFIX }, conversation: { instruction: 'review', turns: [] }, tools: [], signal: new AbortController().signal })
  assert.deepEqual(turn.usage, { inputTokens: 120, outputTokens: 24, cacheReadTokens: 6, cacheWriteTokens: 4 })
  const noUsage = { async *stream() { yield { type: 'text-delta', index: 0, text: 'ok' }; yield finishChunk('stop') } }
  const plain = await createReviewPorts(noUsage, agent)!.model.next({ boundary: { messages: [], prefix: PREFIX }, conversation: { instruction: 'review', turns: [] }, tools: [], signal: new AbortController().signal })
  assert.equal(plain.usage, undefined)
})
