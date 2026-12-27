import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { openVault } from '../../src/vault/vault.ts'
import { VaultRunService } from '../../src/vault/run-service.ts'
import { VaultRunLedger } from '../../src/vault/run-ledger.ts'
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
    assert.deepEqual(new VaultRunLedger(vault).list(), [])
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

test('F3 expired reaper never overwrites a run completed or renewed after listing; only actually reaped rows are returned and emit events', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-vault-runs-expiry-'))
  let now = 2_000_000
  const base = createNodeVaultIo()
  const vault = await openVault({ root: join(dir, 'evolution'), heldRoot: join(dir, 'held'), io: { ...base, now: () => now } })
  try {
    const service = new VaultRunService(vault)
    const done = await service.claim({ kind: 'review', key: 'done', ttlMs: 100 })
    const renewed = await service.claim({ kind: 'review', key: 'renewed', ttlMs: 100 })
    const expired = await service.claim({ kind: 'review', key: 'expired', ttlMs: 100 })
    assert.equal(done.claimed && renewed.claimed && expired.claimed, true)
    now += 1_000
    // A stale listing taken before completion/renewal still contains all three rows (the old reaper overwrote from this list).
    const stale = vault.db.listRuns(1_000_000).filter((record) => record.status === 'running' && record.timeoutAt !== undefined && record.timeoutAt < now)
    assert.deepEqual(new Set(stale.map((record) => record.id)), new Set([done.runId, renewed.runId, expired.runId]))
    assert.equal((await service.finish(done.runId!, 'succeeded', { reportId: 'rpt-race', status: 'succeeded' })).status, 'succeeded')
    assert.equal(await service.heartbeat(renewed.runId!, 5_000), true)
    // Guarded transition: only the still-running, still-expired row changes; the finished and renewed rows reject it.
    const changed = vault.db.runTransaction(() => stale.map((record) => vault.db.interruptRunIfExpired(record.id, now)).filter((record): record is NonNullable<typeof record> => record !== null))
    assert.deepEqual(changed.map((record) => record.id), [expired.runId])
    assert.equal(changed[0]?.status, 'interrupted')
    assert.equal(changed[0]?.finishedAt, now)
    assert.deepEqual(changed[0]?.error, { reason: 'lease-expired' })
    assert.equal(vault.db.interruptRunIfExpired('run_missing', now), null)
    const completedAfter = service.get(done.runId!)
    assert.equal(completedAfter?.status, 'succeeded', 'a completed run is never overwritten by a stale expiry candidate')
    assert.equal(completedAfter?.result?.reportId, 'rpt-race')
    assert.equal(service.get(renewed.runId!)?.status, 'running', 'a renewed lease is never reaped')
    assert.equal(service.get(expired.runId!)?.status, 'interrupted')

    // A real sweep reaps only rows still running and expired, returns only those, and emits run.finished only for them.
    const late = await service.claim({ kind: 'review', key: 'late', ttlMs: 100 })
    const direct = await service.claim({ kind: 'review', key: 'direct', ttlMs: 100 })
    const stale2 = await service.claim({ kind: 'review', key: 'stale2', ttlMs: 100 })
    assert.equal(late.claimed && direct.claimed && stale2.claimed, true)
    now += 1_000
    assert.equal((await service.finish(late.runId!, 'succeeded', { reportId: 'rpt-late', status: 'succeeded' })).status, 'succeeded')
    const directReap = vault.db.runTransaction(() => vault.db.interruptRunIfExpired(direct.runId!, now))
    assert.equal(directReap?.status, 'interrupted')
    const eventsBefore = vault.listEvents({ kinds: ['run.finished'] }).length
    const reaped = await service.takeoverExpired(now)
    assert.deepEqual(reaped.map((run) => run.runId), [stale2.runId], 'the sweep returns only rows it actually transitioned')
    assert.equal(reaped[0]?.status, 'interrupted')
    assert.equal(service.get(late.runId!)?.status, 'succeeded')
    assert.equal(service.get(late.runId!)?.result?.reportId, 'rpt-late')
    assert.equal(service.get(direct.runId!)?.status, 'interrupted')
    const events = vault.listEvents({ kinds: ['run.finished'] })
    assert.equal(events.length, eventsBefore + 1, 'run.finished is emitted only for the row actually reaped by the sweep')
    assert.equal(events.at(-1)?.payload.runId, stale2.runId)
    assert.equal(events.at(-1)?.payload.status, 'interrupted')
    assert.deepEqual(await service.takeoverExpired(now), [], 'a second sweep reaps nothing')
    assert.equal(vault.listEvents({ kinds: ['run.finished'] }).length, eventsBefore + 1)
  } finally {
    vault.close()
  }
})
