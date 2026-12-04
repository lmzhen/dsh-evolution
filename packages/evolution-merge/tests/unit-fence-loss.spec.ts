// @tier pre-tag
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { MergeUnitTransactions } from '../src/unit-protocol.ts'
import type { UnitBackend } from '../src/unit-protocol.ts'

it('a fence lost after commit reports degraded success, not a failed unit (M3-04)', async () => {
  const home = await tempRoot('dsh-unit-fence-loss-')
  const io = nodeEvolutionIo()
  const state = { lost: false, target: 'old', source: 'beta' }
  const backend: UnitBackend = {
    async readSkill(name) { return name === 'alpha' ? state.target : name === 'beta' ? state.source : null },
    async readSupportFile() { return null },
    async commit() {
      state.target = 'new'
      // Simulate the fence disappearing after the irreversible write but before
      // the unit's post-commit bookkeeping.
      state.lost = true
      return { ok: true, message: 'merged', archived: ['beta'], mutations: 1 }
    },
    async restoreTarget() {},
    async restoreSource() {},
  }
  const fence = {
    acquire: async () => ({
      lock: { assertHeld: async () => !state.lost },
      release: async () => {},
    }),
  } as unknown as { acquire(): Promise<{ lock: { assertHeld(): Promise<boolean> }; release(): Promise<void> }> }
  const tx = new MergeUnitTransactions({
    io, home, backend, fence: fence as never,
    claim: { async acquire() { return { async release() {} } } }, now: () => 1,
  })
  const prepared = await tx.prepare({
    runId: 'run-1', pairKey: 'alpha', target: 'alpha', targetExists: true, sources: ['beta'],
    body: 'new', supportFiles: [], expectedTargetBody: 'old', expectedSourceBodies: [{ name: 'beta', body: 'beta' }],
    origin: 'foreground', summary: 'fence-loss fixture',
  })
  expect(prepared.ok).toBe(true)
  if (!prepared.ok) return
  const result = await tx.commit(prepared.prepared)
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  if (result.ok) {
    expect(result.degraded).toBe(true)
    expect(result.evidence.target.after).toBe('new')
  }
})
