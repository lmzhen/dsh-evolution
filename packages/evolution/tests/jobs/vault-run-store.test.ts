import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JobManager } from '../../src/jobs/manager.ts'
import type { SubagentPort } from '../../src/jobs/types.ts'
import { VaultRunStore } from '../../src/vault/run-store.ts'
import { openVault } from '../../src/vault/vault.ts'
import { freshVault, human } from '../vault/helpers.ts'

test('VaultRunStore persists Job runs, child-session binding and results across reopen', async () => {
  const { dir, io, vault, root, heldRoot } = await freshVault()
  let resolveResult!: (value: unknown) => void
  let childId: string | undefined
  const subagent: SubagentPort = {
    available: () => true,
    async activate() {
      childId = 'child-run-store'
      return {
        childSessionId: childId,
        result: new Promise<unknown>((resolve) => { resolveResult = resolve }),
        cancel: () => {},
      }
    },
  }
  const store = new VaultRunStore(vault)
  const manager = new JobManager({ subagent, store })
  const handle = await manager.startJob('review.deep', { skillIds: ['alpha'] }, { actor: human, origin: 'cli', sessionId: 'session-root' })
  const running = store.get(handle.runId)
  assert.equal(running?.status, 'running')
  assert.equal(running?.origin, 'cli')
  assert.equal(running?.sessionId, 'session-root')
  assert.equal(running?.childSessionId, childId)
  assert.equal(store.findRunningByChildSession('child-run-store')?.id, handle.runId)
  assert.equal(manager.isChildOfRunningRun('child-run-store'), true)
  assert.equal(store.list().length, 1)
  resolveResult({ summary: 'persisted', findings: [] })
  const done = await manager.wait(handle.runId)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.result, { summary: 'persisted', findings: [] })
  assert.equal(store.findRunningByChildSession('child-run-store'), null)
  vault.close()
  const reopened = await openVault({ root, io, heldRoot })
  const persisted = new VaultRunStore(reopened).get(handle.runId)
  assert.equal(persisted?.status, 'completed')
  assert.deepEqual(persisted?.result, { summary: 'persisted', findings: [] })
  assert.equal(persisted?.timeoutAt, done.timeoutAt)
  reopened.close()
  void dir
})

