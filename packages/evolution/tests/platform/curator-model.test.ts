import assert from 'node:assert/strict'
import test from 'node:test'
import { createCuratorModelPort } from '../../src/platform/curator-model.ts'

test('curator model port uses configured provider/model and collects text deltas', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = {
    async *stream(options: Record<string, unknown>) {
      seen.push(options)
      yield { type: 'text-delta', index: 0, text: '{"prunings":' }
      yield { type: 'text-delta', index: 0, text: '[]}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const config = { get: (key: string) => key === 'curator.curatorProvider' ? 'p1' : key === 'curator.curatorModel' ? 'm1' : undefined }
  const port = createCuratorModelPort(config, llm)
  assert.ok(port !== undefined)
  const out = await port.complete({ prompt: 'nominate', maxTokens: 64, timeoutMs: 1_000 })
  assert.equal(out.text, '{"prunings":[]}')
  assert.equal(seen[0]?.provider, 'p1')
  assert.equal(seen[0]?.model, 'm1')
  assert.equal(seen[0]?.maxTokens, 64)
  assert.equal(createCuratorModelPort(config, undefined), undefined)
})
