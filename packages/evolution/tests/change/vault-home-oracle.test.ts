import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { MemoryService } from '../../src/domain/memory/memory-service.ts'
import { makeFixture } from '../domain/write-fixture.ts'
import { freshVault } from '../vault/helpers.ts'

const USER = { type: 'user', id: 'oracle-user' }
const MODEL = { type: 'session', id: 'oracle-session' }

test('VaultMemoryHome oracle: old and Vault MemoryService agree on content and proposal outcome', async () => {
  const legacy = await makeFixture()
  const { vault } = await freshVault()
  try {
    const oldSvc = new MemoryService(legacy.home)
    const newHome = new VaultMemoryHome(vault)
    const newSvc = new MemoryService(newHome as any)
    const step = async (label: string, input: Record<string, unknown>): Promise<void> => {
      const a = await oldSvc.write(input as any)
      const b = await newSvc.write(input as any)
      assert.equal(Boolean(a.receipt), Boolean(b.receipt), label + ' receipt')
      assert.equal(Boolean(a.proposal), Boolean(b.proposal), label + ' proposal')
      assert.equal(a.proposal?.status, b.proposal?.status, label + ' proposal status')
      assert.equal(oldSvc.read('memory').raw, newSvc.read('memory').raw, label + ' content')
    }
    await step('add-one', { target: 'memory', operations: [{ action: 'add', facts: 'fact one' }], actor: USER })
    await step('add-two', { target: 'memory', operations: [{ action: 'add', facts: 'fact two' }], actor: USER })
    const oldView = oldSvc.read('memory')
    const newView = newSvc.read('memory')
    assert.ok(oldView.hash && newView.hash)
    legacy.home.evidence.record(MODEL, 'memory:MEMORY.md', oldView.hash, ['memory/MEMORY.md'], 'memory.inject')
    newHome.evidence.record(MODEL, 'memory:MEMORY.md', newView.hash, ['memory/MEMORY.md'], 'memory.inject')
    await step('replace-two', { target: 'memory', operations: [{ action: 'replace', old_text: 'fact two', content: 'fact two changed' }], actor: MODEL })
    await step('remove-one', { target: 'memory', operations: [{ action: 'remove', old_text: 'fact one' }], actor: USER })
    const a = await oldSvc.write({ target: 'memory', operations: [{ action: 'add', facts: 'fact proposed' }], actor: USER, requiresApproval: true })
    const b = await newSvc.write({ target: 'memory', operations: [{ action: 'add', facts: 'fact proposed' }], actor: USER, requiresApproval: true })
    assert.ok(a.proposal && b.proposal)
    const oldApplied = await legacy.home.decide(a.proposal.proposalId, 'approve', USER)
    const newApplied = await newHome.decide(b.proposal.proposalId, 'approve', USER)
    assert.equal(oldApplied.status, newApplied.status)
    assert.equal(oldSvc.read('memory').raw, newSvc.read('memory').raw)
  } finally {
    vault.close()
    await legacy.close()
  }
})
