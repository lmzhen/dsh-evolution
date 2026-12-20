import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JobManager } from '../../src/jobs/manager.ts'
import { isJobChildSession } from '../../src/jobs/active-children.ts'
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

test('VaultRunStore heartbeat extends timeoutAt only while the Job run is running', async () => {
  const { vault } = await freshVault()
  const store = new VaultRunStore(vault)
  const now = Date.now()
  const id = 'run_heartbeat_probe'
  store.insert({ id, kind: 'review.deep', status: 'running', actor: human, origin: 'cli', trigger: 'session-command', sessionId: 's1', input: { skillIds: [] }, createdAt: now, timeoutAt: now - 1 })
  assert.equal(store.heartbeat?.(id, 60_000), true)
  const renewed = store.get(id)!
  assert.ok(renewed.timeoutAt >= now + 59_000)
  assert.equal(store.update(id, { status: 'completed', finishedAt: now }), true)
  const finishedAt = store.get(id)!.timeoutAt
  assert.equal(store.heartbeat?.(id, 90_000), false)
  assert.equal(store.get(id)!.timeoutAt, finishedAt)
  assert.equal(store.update(id, { status: 'aborted', finishedAt: now + 1 }), false, 'a terminal Job row is never rewritten by a late Job update')
  assert.equal(store.get(id)!.status, 'completed')
  assert.throws(() => store.heartbeat?.(id, 0), (error: { code?: string }) => error.code === 'INVALID_INPUT')
  // A row finished by another writer (e.g. takeoverExpired marking it interrupted) is never resurrected or rewritten by a late heartbeat.
  assert.equal(vault.db.db.prepare("UPDATE runs SET status = 'interrupted' WHERE id = ?").run(id).changes, 1)
  assert.equal(store.heartbeat?.(id, 90_000), false)
  const interrupted = vault.db.getRun(id)!
  assert.equal(interrupted.status, 'interrupted')
  assert.equal(interrupted.timeoutAt, finishedAt)
  const reaped = store.get(id)
  assert.equal(reaped?.status, 'failed', 'a reaped Job row is visible as a terminal failed run, not hidden')
  assert.equal(reaped?.error?.code, 'JOB_INTERRUPTED')
  assert.equal(reaped?.error?.params?.reason, 'lease-expired')
  assert.equal(store.update(id, { status: 'completed', result: { summary: 'late', findings: [] } }), false)
  assert.equal(vault.db.getRun(id)!.status, 'interrupted')
  vault.close()
})

test('F2 two JobManagers over one VaultRunStore keep each other\'s live Job alive until it completes', async () => {
  const { vault } = await freshVault()
  const store = new VaultRunStore(vault)
  let settle!: (value: unknown) => void
  const subagent: SubagentPort = {
    available: () => true,
    async activate() {
      return { childSessionId: 'child-vault-shared', result: new Promise<unknown>((resolve) => { settle = resolve }), cancel: () => {} }
    },
  }
  const reviewRow = new JobManager({ subagent, store, timeoutMsOverride: 60_000 })
  const curatorRow = new JobManager({ subagent, store, timeoutMsOverride: 60_000 })
  const handle = await reviewRow.startJob('review.deep', { skillIds: ['alpha'] }, { actor: human, origin: 'cli', sessionId: 'session-root' })
  assert.equal(store.get(handle.runId)?.status, 'running')
  assert.equal(curatorRow.isChildOfRunningRun('child-vault-shared'), true)
  await assert.rejects(() => curatorRow.startJob('review.deep', { skillIds: ['alpha'] }, { actor: human, origin: 'cli', sessionId: 'session-root' }), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'busy')
  assert.equal(store.get(handle.runId)?.status, 'running', 'an unrelated row manager must not reclassify the live run as an orphan')
  settle({ summary: 'vault shared ok', findings: [] })
  const done = await reviewRow.wait(handle.runId)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.result, { summary: 'vault shared ok', findings: [] })
  vault.close()
})

test('F3 a late Job finish never overwrites a row already reaped as interrupted; local wait settles with the stored terminal', async () => {
  const { vault } = await freshVault()
  const store = new VaultRunStore(vault)
  let settle!: (value: unknown) => void
  let cancelCalls = 0
  const subagent: SubagentPort = {
    available: () => true,
    async activate() {
      return { childSessionId: 'child-reaped', result: new Promise<unknown>((resolve) => { settle = resolve }), cancel: () => { cancelCalls += 1 } }
    },
  }
  const manager = new JobManager({ subagent, store, timeoutMsOverride: 60_000 })
  const handle = await manager.startJob('review.deep', { skillIds: ['alpha'] }, { actor: human, origin: 'cli', sessionId: 'session-root' })
  // Simulate VaultRunService.takeoverExpired/claim reaping the expired row before the Job result arrives.
  vault.db.runTransaction(() => { vault.db.updateRun(handle.runId, { status: 'interrupted', finishedAt: Date.now(), error: { reason: 'lease-expired' } }) })
  settle({ summary: 'late result', findings: [] })
  const done = await manager.wait(handle.runId)
  assert.equal(done.status, 'failed')
  assert.equal(done.error?.code, 'JOB_INTERRUPTED')
  assert.equal(done.error?.params?.reason, 'lease-expired')
  assert.equal(isJobChildSession('child-reaped'), false, 'the reaped run child registration is removed')
  const record = vault.db.getRun(handle.runId)!
  assert.equal(record.status, 'interrupted', 'late Job completion must not overwrite the reaped terminal row')
  assert.equal(record.result, undefined)
  assert.equal(cancelCalls, 1, 'the local activation is cancelled when the stored row is already terminal')
  assert.equal(store.update(handle.runId, { status: 'completed', result: { summary: 'late result', findings: [] } }), false)
  assert.equal(vault.db.getRun(handle.runId)!.status, 'interrupted')
  vault.close()
})
