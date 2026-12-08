// @tier pre-tag
// SYS-G8-PREDICATES: the legacy MergeRow count/status/queue formatters were
// deleted; every production read face formats RowFacts (the snapshot wire) and
// the counts are computed once by the snapshot. This spec holds the surviving
// formatting vocabulary.
import { expect, it } from 'vitest'
import { formatSnapshotQueue, formatSnapshotStatus } from '../src/status.ts'
import type { RowFact } from '../src/wire.ts'

const row = (a: string, b: string, state: RowFact['state'], queue: RowFact['queue'], reason?: string): RowFact => ({ id: 'mr_' + a, a, b, state, queue, actions: [], createdAt: 1, updatedAt: 1, ...(reason === undefined ? {} : { reason }) })

it('formats the snapshot four queues without re-deriving the counts', () => {
  const rows = [row('a', 'b', 'verify', 'verify'), row('c', 'd', 'pending', 'pending'), row('e', 'f', 'fuse', 'fuse'), row('g', 'h', 'skipped', 'skipped', 'kept')]
  const text = formatSnapshotStatus(rows)
  expect(text).toContain('merge: verify 1, pending 1, fuse 1, skipped 1')
  expect(text).toContain('g + h')
  expect(text).toContain('门禁判定保留，不合并。')
  expect(formatSnapshotQueue(rows, 'pending')).toContain('c + d')
  expect(formatSnapshotQueue(rows, 'verify')).toContain('a + b')
  expect(formatSnapshotQueue([], 'skipped')).toBe('merge skipped: empty')
  // One-row status keeps the list shape ("merge: …" header plus that row).
  expect(formatSnapshotStatus([row('i', 'j', 'pending', 'pending')])).toContain('i + j')
})
