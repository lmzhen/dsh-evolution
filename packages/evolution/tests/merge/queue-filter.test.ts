import assert from 'node:assert/strict'
import test from 'node:test'
import { buildMergeRows, buildMergeView } from '../../src/domain/merge/view.ts'
import type { HomeReader } from '../../src/kernel/read.ts'

test('WP8 merge view pushes kind filtering and full limit down to proposal reader instead of pre-truncating all kinds', () => {
  const seen: Array<{ kind?: string; limit?: number; status?: string }> = []
  const reader = {
    listProposals(query: { kind?: string; limit?: number; status?: string } = {}) {
      seen.push(query)
      return []
    },
  } as unknown as Pick<HomeReader, 'listProposals'>
  buildMergeView(reader, undefined, 1000)
  buildMergeRows(reader, undefined, { queue: 'pending', limit: 10 }, 1000)
  assert.equal(seen.length, 2)
  for (const query of seen) {
    assert.equal(query.kind, 'merge')
    assert.ok((query.limit ?? 0) >= 1_000_000, 'must not pre-truncate at 500 across all proposal kinds')
  }
})
