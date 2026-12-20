import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { freshVault } from '../vault/helpers.ts'

const script = '#!/bin/sh\necho hi\n'

test('WP4 legacy TxPlan preserves executable support mode through apply and history projection', async () => {
  const { vault, root } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const actor = { type: 'user', id: 'u1' }
    const path = 'skills/demo/scripts/run.sh'
    const writePlan = (mode: number, expectedBefore: string | null) => ({
      kind: 'skill.update', actor, title: 'mode', rationale: 'mode test', baseRevision: home.revision(),
      ops: [{ op: 'write', path, pathKind: 'support', content: { hash: sha256Hex(script), kind: 'support', text: script, mode }, expectedBefore }],
      events: [], preview: { files: [] }, policy: { requiresApproval: false, pendingOnly: false, reasons: [] },
    })
    const first = await home.apply(writePlan(0o755, null) as never)
    assert.equal(home.read((r) => r.getPath(path))?.mode, 0o755)
    assert.equal(vault.headCommit()?.manifest.entries.find((e) => e.path === path)?.mode, 0o755)
    const firstOps = home.read((r) => r.listTxOps(first.txId))
    assert.equal(firstOps[0]?.afterMode, 0o755)
    assert.equal(firstOps[0]?.beforeMode, 0o644)

    const second = await home.apply(writePlan(0o644, sha256Hex(script)) as never)
    const secondOps = home.read((r) => r.listTxOps(second.txId))
    assert.equal(secondOps[0]?.beforeMode, 0o755)
    assert.equal(secondOps[0]?.afterMode, 0o644)
    // History undo uses beforeMode from the real projection, restoring 0755.
    await home.apply(writePlan(Number(secondOps[0]?.beforeMode ?? 0o644), sha256Hex(script)) as never)
    assert.equal(home.read((r) => r.getPath(path))?.mode, 0o755)

    await assert.rejects(
      () => home.apply(writePlan(0o1000, sha256Hex(script)) as never),
      (error: { code?: string }) => typeof error.code === 'string',
    )
  } finally { vault.close() }
})
