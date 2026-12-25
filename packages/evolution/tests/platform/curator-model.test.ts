import assert from 'node:assert/strict'
import test from 'node:test'
import { createCuratorModelPort, readGovernanceRoute } from '../../src/platform/curator-model.ts'

test('curator model port: available needs a live stream; complete uses the given route; legacy keeps fallback defaults', async () => {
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
  assert.equal(port.available(), true)
  const out = await port.complete({ prompt: 'nominate', maxTokens: 64, timeoutMs: 1_000 }, { provider: 'explicit', model: 'route' })
  assert.equal(out.text, '{"prunings":[]}')
  assert.equal(seen[0]?.provider, 'explicit')
  assert.equal(seen[0]?.model, 'route')
  assert.equal(seen[0]?.maxTokens, 64)
  await port.completeLegacy({ prompt: 'nominate', maxTokens: 64, timeoutMs: 1_000 })
  assert.equal(seen[1]?.provider, 'p1')
  assert.equal(seen[1]?.model, 'm1')
  assert.equal(createCuratorModelPort(config, undefined).available(), false)
  const empty = { get: () => undefined }
  assert.deepEqual(readGovernanceRoute(empty), { provider: 'deepseek-official', model: 'deepseek-v4-pro' })
  assert.deepEqual(readGovernanceRoute({ get: (key: string) => key.endsWith('Provider') ? '' : 42 }), { provider: 'deepseek-official', model: 'deepseek-v4-pro' })
})
