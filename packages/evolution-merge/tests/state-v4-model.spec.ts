// @tier pre-tag
/**
 * SYS-G8-ROWMODEL S1: the internal/persisted row model is schema4 V4Row.
 * `loadMergeStateV4` is the one loader of that model; the S1 compatibility
 * `loadMergeState` view is projected at the load edge and must be byte-identical
 * to the pre-S1 legacy rows. Sunset 0.67: the compatibility view goes away.
 */
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { makeV4Home, v3Row } from './support/schema4-home.ts'
import { loadMergeState, loadMergeStateV4, rowsOfV4 } from '../src/state.ts'
import { skippedPairKeysV4 } from '../src/skipped.ts'
import { legacyViewOf } from '../src/domain/row-v4.ts'

const decision = { shouldMerge: true, mode: 'merge-into-existing' as const, target: 'a', sources: ['b'], rationale: 'r' }

it('SYS-G8-ROWMODEL S1: loadMergeStateV4 returns V4 rows, not the legacy view', async () => {
  const v4 = await makeV4Home([v3Row({ id: 'p1', state: 'pending', target: 'a', decision } as never)])
  const internal = await loadMergeStateV4(v4.io, v4.home)
  expect(internal.kind).toBe('v4')
  expect(internal.ok).toBe(true)
  expect(internal.state.schemaVersion).toBe(4)
  const row = internal.state.rows[0]!
  // V4-only facts: the versioned row and the string target.
  expect(row.version).toBe(1)
  expect(row.state).toBe('pending')
  expect((row as { target?: unknown }).target).toBe('a')
  // The legacy projection fields do not exist on the internal model.
  expect('queue' in row).toBe(false)
})

it('SYS-G8-ROWMODEL S1: the legacy view is byte-identical to the ONE edge projection', async () => {
  const v4 = await makeV4Home([v3Row({ id: 'p1', state: 'pending', target: 'a', decision } as never)])
  const internal = await loadMergeStateV4(v4.io, v4.home)
  const legacy = await loadMergeState(v4.io, v4.home)
  expect(legacy.ok).toBe(true)
  expect(legacy.state.schemaVersion).toBe(3)
  expect(JSON.stringify(legacy.state.rows)).toBe(JSON.stringify(internal.state.rows.map(legacyViewOf)))
  // Exact pre-S1 legacy shape for the pending row.
  expect(legacy.state.rows[0]).toMatchObject({ id: 'p1', state: 'pending', queue: 'pending', target: { requested: 'a' }, decision })
})

it('SYS-G8-ROWMODEL S1: the pre-v4 read-only bridge is unchanged (absent file reads empty, ok)', async () => {
  const home = await tempRoot('dsh-merge-state-v4-bridge-')
  const loaded = await loadMergeState(nodeEvolutionIo(), home)
  expect(loaded.ok).toBe(true)
  expect(loaded.state.rows).toEqual([])
})

function v4RowFixture(): { readonly state: string; readonly pairKey: string; readonly createdAt: string }[] {
  return [
    { state: 'skipped', pairKey: 'a\u0000b', createdAt: new Date(0).toISOString() },
    { state: 'pending', pairKey: 'c\u0000d', createdAt: new Date(0).toISOString() },
  ]
}

it('SYS-G8-ROWMODEL S2a: rowsOfV4 returns V4 rows (queue derived from state, no legacy shape)', async () => {
  const v4 = await makeV4Home([
    v3Row({ id: 's2a-p1', state: 'pending', target: 'a', decision } as never),
    v3Row({ id: 's2a-s1', state: 'skipped', reason: 'kept' } as never),
  ])
  const all = await rowsOfV4(v4.io, v4.home)
  expect(all.map(row => row.state).sort()).toEqual(['pending', 'skipped'])
  for (const row of all) expect('queue' in row).toBe(false)
  const pending = await rowsOfV4(v4.io, v4.home, 'pending')
  expect(pending.map(row => row.id)).toEqual(['s2a-p1'])
  const checked = v4RowFixture()
  expect(skippedPairKeysV4(checked as never, 0, 1).has('a\u0000b')).toBe(true)
  expect(skippedPairKeysV4(checked as never, 0, 1).has('c\u0000d')).toBe(false)
})
