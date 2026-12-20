import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { MemoryService } from '../../src/domain/memory/memory-service.ts'
import { MergeService } from '../../src/domain/merge/service.ts'
import { makeFixture } from '../domain/write-fixture.ts'
import { freshVault } from '../vault/helpers.ts'

const USER = { type: 'user', id: 'u1' }
const MODEL = { type: 'session', id: 'untrusted-session' }

test('WP8 decide rejects non-operator actors before idempotent state return, TTL side effects and reject/cancel', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const svc = new MemoryService(home as never)
    const proposed = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'approval guard fact' }], actor: USER, requiresApproval: true })
    const id = proposed.proposal!.proposalId
    const eventsBefore = vault.listEvents({}).length
    await assert.rejects(() => home.decide(id, 'approve', MODEL, { now: Date.now() + 100_000 }), (error: { code?: string }) => error.code === 'PROTECTED')
    assert.equal(vault.getProposal(id)?.state, 'pending', 'session actor must not trigger TTL-expired rejection')
    assert.equal(vault.listEvents({}).length, eventsBefore)
    for (const action of ['reject', 'cancel'] as const) {
      await assert.rejects(() => home.decide(id, action, MODEL), (error: { code?: string }) => error.code === 'PROTECTED')
      await assert.rejects(() => home.decide(id, action, { type: 'agent', id: 'm1' }), (error: { code?: string }) => error.code === 'PROTECTED')
    }
    assert.equal(vault.getProposal(id)?.state, 'pending')
    const applied = await home.decide(id, 'approve', USER)
    assert.equal(applied.status, 'applied')
    await assert.rejects(() => home.decide(id, 'approve', MODEL), (error: { code?: string }) => error.code === 'PROTECTED')
  } finally { vault.close() }
})

test('WP8 merge decision requires a trusted live operator session verifier, not a self-reported sessionId', async () => {
  const f = await makeFixture()
  try {
    const denied = new MergeService(f.host, { verifyOperatorSession: () => false })
    const blocked = await denied.decision({ rowId: 'missing', verb: 'approve', sessionId: 'arbitrary-body-id' })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.code, 'PROTECTED')
    const missing = new MergeService(f.host, {})
    const unconfigured = await missing.decision({ rowId: 'missing', verb: 'approve', sessionId: 'arbitrary-body-id' })
    assert.equal(unconfigured.code, 'PROTECTED', 'no verifier is fail-closed')
    const live = new MergeService(f.host, { verifyOperatorSession: (id) => id === 'live-session' })
    const allowed = await live.decision({ rowId: 'missing', verb: 'approve', sessionId: 'live-session' })
    assert.equal(allowed.code, 'PROPOSAL_NOT_FOUND', 'a verified live session proceeds to the normal proposal lookup')
  } finally { await f.close() }
})
