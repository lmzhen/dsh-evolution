import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { freshVault } from '../vault/helpers.ts'

test('VaultMemoryHome run adapter maps claim/finish/list/get onto E2 runs', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const owner = { instanceId: 'inst-1', pid: 4242 }
    const claimed = await home.run.claim({ kind: 'curator', key: 'curator', owner, ttlMs: 60_000 })
    assert.equal(claimed.claimed, true)
    assert.ok(claimed.runId)
    const busy = await home.run.claim({ kind: 'curator', key: 'curator', owner, ttlMs: 60_000 })
    assert.equal(busy.claimed, false)
    assert.equal(busy.busy, true)
    assert.equal(busy.activeRun?.runId, claimed.runId)
    const running = home.run.get(claimed.runId!)
    assert.equal(running?.status, 'running')
    assert.equal(running?.kind, 'curator')
    assert.equal(running?.key, 'curator')
    assert.equal(running?.ownerInstance, 'inst-1')
    assert.equal(running?.ownerPid, 4242)
    const listed = home.read((reader: any) => reader.listRuns({ kind: 'curator', status: 'running' }))
    assert.equal(listed.length, 1)
    assert.equal(listed[0]?.runId, claimed.runId)
    await assert.rejects(
      () => home.run.finish(claimed.runId!, { instanceId: 'other', pid: 1 }, 'succeeded'),
      (error: { code?: string }) => error.code === 'RUN_NOT_OWNER',
    )
    const finished = await home.run.finish(claimed.runId!, owner, 'succeeded', { status: 'succeeded', at: 1234 })
    assert.equal(finished.status, 'succeeded')
    const after = home.read((reader: any) => reader.getRun(claimed.runId!))
    assert.equal(after?.status, 'succeeded')
    assert.deepEqual(after?.result, { status: 'succeeded', at: 1234 })
    await assert.rejects(
      () => home.run.finish(claimed.runId!, owner, 'failed'),
      (error: { code?: string }) => error.code === 'RUN_NOT_ACTIVE',
    )
    assert.equal(home.read((reader: any) => reader.listRuns({ kind: 'curator', status: 'succeeded' })).length, 1)
    assert.equal(vault.listEvents({ kinds: ['run.finished'] }).length, 1)
  } finally {
    vault.close()
  }
})
