import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONFIG_FORM_MUTATE_RETURN, FINISH_KINDS, INBOX_EVENT_KINDS, SUBAGENT_STOP_REASONS,
  configFormMutateResult, finishChunk, finishReason, llmFailure, subagentResult, textStream, toolCallStream,
  toolFailureResult, usageChunk,
} from '../_support/platform-fixtures.ts'

test('WP0 platform fixtures use real discriminated FinishReason objects', () => {
  for (const kind of FINISH_KINDS) {
    const reason = finishReason(kind, kind === 'error' || kind === 'aborted' ? llmFailure() : undefined)
    assert.equal(typeof reason, 'object')
    assert.equal(reason.kind, kind)
    if (kind === 'error' || kind === 'aborted') {
      assert.equal(reason.failure.code, 'PROVIDER_ERROR')
      assert.equal(reason.failure.message, 'mock provider failure')
    }
    const chunk = finishChunk(kind, kind === 'error' || kind === 'aborted' ? llmFailure() : undefined)
    assert.deepEqual(chunk, { type: 'finish', reason })
  }
  assert.throws(() => finishReason('error'), /requires a LlmFailure/)
  assert.throws(() => finishReason('aborted'), /requires a LlmFailure/)
})

test('WP0 stream fixtures carry real usage before finish and raw tool-call argument deltas', () => {
  const text = textStream('review ok', { finish: 'max-tokens' })
  assert.deepEqual(text.map((chunk) => chunk.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
  const usage = text.find((chunk) => chunk.type === 'usage')
  assert.equal(usage?.usage.inputTokens, 120)
  assert.equal(usage?.usage.outputTokens, 24)
  assert.equal(text.at(-1)?.type, 'finish')
  assert.equal(text.at(-1)?.type === 'finish' && text.at(-1)?.reason.kind, 'max-tokens')
  const tool = toolCallStream('call-1', 'review_done', '{"summary":"ok"}')
  const delta = tool.find((chunk) => chunk.type === 'tool-call-delta')
  assert.equal(delta?.type === 'tool-call-delta' && delta.name, 'review_done')
  assert.equal(delta?.type === 'tool-call-delta' && delta.argumentsDelta, '{"summary":"ok"}')
  assert.equal(tool.at(-1)?.type === 'finish' && tool.at(-1)?.reason.kind, 'tool-calls')
  assert.equal(usageChunk().type, 'usage')
})

test('WP0 tool failure fixture puts the routing code at error.info.code', () => {
  const result = toolFailureResult('UNKNOWN_ACTION', 'no such action')
  assert.equal(result.isError, true)
  assert.equal(result.error.info?.code, 'UNKNOWN_ACTION')
  assert.equal('code' in result.error, false)
  assert.deepEqual(result.content, [{ type: 'text', text: 'no such action' }])
})

test('WP0 SubagentResult fixture carries platform stopReason and output without the removed structured field', () => {
  for (const stopReason of SUBAGENT_STOP_REASONS) {
    const result = subagentResult(stopReason, { output: [{ type: 'text', text: 'partial' }], diagnostic: stopReason === 'completed' ? undefined : 'stopped' })
    assert.equal(result.stopReason, stopReason)
    assert.ok(Array.isArray(result.output))
    assert.equal('structured' in result, false)
    if (stopReason !== 'completed') assert.ok(result.stopReason !== 'completed')
  }
  assert.equal(subagentResult('error', { output: [{ type: 'text', text: 'partial' }] }).stopReason, 'error')
})

test('WP0 ConfigForm.mutate and inbox fixtures retain boolean/event-kind contracts', async () => {
  assert.equal(CONFIG_FORM_MUTATE_RETURN, 'Promise<boolean>')
  assert.equal(await configFormMutateResult(true), true)
  assert.equal(await configFormMutateResult(false), false)
  assert.deepEqual(INBOX_EVENT_KINDS, ['inserted', 'claimed', 'discarded'])
})
