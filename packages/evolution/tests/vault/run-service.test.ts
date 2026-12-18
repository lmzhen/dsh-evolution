import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { openVault } from '../../src/vault/vault.ts'
import { VaultRunService } from '../../src/vault/run-service.ts'
import { VaultRunStore } from '../../src/vault/run-store.ts'
import { freshVault, human } from './helpers.ts'

test('VaultRunService single-flight, timeout takeover and lifecycle events', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-vault-runs-'))
  let now = 1_000_000
  const base = createNodeVaultIo()
  const vault = await openVault({ root: join(dir, 'evolution'), heldRoot: join(dir, 'held'), io: { ...base, now: () => now } })
  try {
    const service = new VaultRunService(vault)
    const first = await service.claim({ kind: 'maintain', key: 'maintain', ttlMs: 100, actor: human })
    assert.equal(first.claimed, true)
    assert.match(first.runId ?? '', /^run_[0-9a-f]+$/)
    assert.equal(first.activeRun?.status, 'running')
    const busy = await service.claim({ kind: 'maintain', key: 'maintain', ttlMs: 1000 })
    assert.equal(busy.claimed, false)
    assert.equal(busy.busy, true)
    assert.equal(busy.activeRun?.runId, first.runId)
    const other = await service.claim({ kind: 'maintain', key: 'other', ttlMs: 1000 })
    assert.equal(other.claimed, true)
    assert.equal(await service.heartbeat(first.runId!, 500), true)
    assert.equal(await service.heartbeat('run_missing', 500), false)
    assert.equal(service.get(first.runId!)?.timeoutAt, now + 500)

    const finished = await service.finish(first.runId!, 'succeeded', { reportId: 'rpt-1', status: 'succeeded' })
    assert.equal(finished.status, 'succeeded')
    assert.equal(service.get(first.runId!)?.status, 'succeeded')
    assert.equal(service.get(first.runId!)?.result?.reportId, 'rpt-1')
    await assert.rejects(() => service.finish(first.runId!, 'failed'), (error: { code?: string }) => error.code === 'INVALID_STATE')
    await assert.rejects(() => service.finish('run_missing', 'failed'), (error: { code?: string }) => error.code === 'NOT_FOUND')
    const finishedEvent = vault.listEvents({ kinds: ['run.finished'] }).at(-1)
    assert.equal(finishedEvent?.payload.status, 'succeeded')
    assert.equal(finishedEvent?.payload.reportId, 'rpt-1')
    assert.equal(finishedEvent?.payload.runId, first.runId)
    assert.deepEqual(vault.listEvents({ kinds: ['run.started'] })[0]?.actor, human)
    assert.equal(vault.headSeq(), 0)
    assert.equal(vault.listEvents({ kinds: ['run.started'] }).length, 2)

    now += 2_000
    const takeover = await service.claim({ kind: 'maintain', key: 'other', ttlMs: 1_000 })
    assert.equal(takeover.claimed, true)
    assert.notEqual(takeover.runId, other.runId)
    assert.equal(service.get(other.runId!)?.status, 'interrupted')
    assert.deepEqual(service.list({ kind: 'maintain', key: 'other' }).map((run) => run.status), ['running', 'interrupted'])
    const interrupted = vault.listEvents({ kinds: ['run.finished'] }).filter((event) => event.payload.status === 'interrupted')
    assert.equal(interrupted.length, 1)
    assert.equal(interrupted[0]?.payload.runId, other.runId)
    assert.deepEqual(new VaultRunStore(vault).list(), [])
  } finally {
    vault.close()
  }
})

test('VaultRunService takeoverExpired reports stale runs and finish rejects wrong states', async () => {
  const { vault } = await freshVault()
  try {
    const service = new VaultRunService(vault)
    const claim = await service.claim({ kind: 'review', key: 'session:skill', ttlMs: 1_000 })
    assert.equal(claim.claimed, true)
    const expired = await service.takeoverExpired(Date.now() + 60_000)
    assert.equal(expired.length, 1)
    assert.equal(expired[0]?.runId, claim.runId)
    assert.equal(expired[0]?.status, 'interrupted')
    assert.equal(await service.heartbeat(claim.runId!, 1_000), false)
  } finally {
    vault.close()
  }
})
