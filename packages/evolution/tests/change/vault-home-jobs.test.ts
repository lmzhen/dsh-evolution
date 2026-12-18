import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { openVault } from '../../src/vault/vault.ts'
import { freshVault } from '../vault/helpers.ts'

test('VaultMemoryHome creates a VaultRunStore for live Jobs and persists runs across reopen', async () => {
  const { vault, root, heldRoot, io } = await freshVault()
  const first = new VaultMemoryHome(vault)
  const store = first.createJobRunStore()
  const run = {
    id: 'job-1', kind: 'review.deep' as const, status: 'running' as const, actor: { kind: 'human' as const, id: 'u1' },
    origin: 'ui' as const, trigger: 'session-command' as const, sessionId: 'session-1', childSessionId: 'child-1',
    input: { skillIds: ['demo'] }, createdAt: 1000, timeoutAt: 2000,
  }
  store.insert(run)
  assert.deepEqual(store.get('job-1'), run)
  assert.equal(store.findRunningByChildSession('child-1')?.id, 'job-1')
  assert.equal(store.list(10)[0]?.id, 'job-1')
  store.update('job-1', { status: 'completed', finishedAt: 1500 })
  assert.equal(store.get('job-1')?.status, 'completed')
  await first.close()
  const reopened = await openVault({ root, heldRoot, io })
  try {
    const second = new VaultMemoryHome(reopened)
    const persisted = second.createJobRunStore().get('job-1')
    assert.equal(persisted?.status, 'completed')
    assert.equal(persisted?.finishedAt, 1500)
  } finally {
    reopened.close()
  }
})
