import assert from 'node:assert/strict'
import test from 'node:test'
import { limitFor, readMemoryLimits, tokenLimitFor } from '../../src/domain/memory/memory-model.ts'
import { MemoryService } from '../../src/domain/memory/memory-service.ts'
import { USER, makeFixture } from './write-fixture.ts'

test('memory budget defaults to 800/500 tokens unless chars are explicit', () => {
  const defaults = readMemoryLimits(undefined)
  assert.equal(tokenLimitFor('memory', defaults), 800)
  assert.equal(tokenLimitFor('user', defaults), 500)
  const chars = readMemoryLimits({ get: (key: string) => key === 'memory.memoryChars' ? 2_200 : undefined } as never)
  assert.equal(tokenLimitFor('memory', chars), undefined)
  assert.equal(limitFor('memory', chars), 2_200)
})

test('M-01 default token budget is honored by commit and approval revalidates a lowered live token budget', async () => {
  const f = await makeFixture()
  try {
    const svc = new MemoryService(f.host.home as never, { config: f.host.config, now: f.host.now })
    const large = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'a'.repeat(2300) }], actor: USER })
    assert.equal(large.ok, true)
    assert.equal(svc.read('memory').raw?.length, 2301)
    const proposed = await svc.write({ target: 'user', operations: [{ action: 'add', facts: 'b'.repeat(1000) }], actor: USER, requiresApproval: true })
    assert.ok(proposed.proposal)
    f.config['memory.userTokens'] = 10
    await assert.rejects(() => f.home.decide(proposed.proposal!.proposalId, 'approve', USER), (error: { code?: string; params?: { code?: string } }) => error.code === 'PROPOSAL_STALE' && error.params?.code === 'BUDGET_EXCEEDED')
    assert.equal(svc.read('user').raw, null)
  } finally {
    await f.close()
  }
})
