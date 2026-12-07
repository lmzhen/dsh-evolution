/**
 * Skipped filtering: a pair the operator marked as not-worth-merging stays out of automatic
 * screening until mergeSkippedTtlDays expires. Explicit /merge pair ignores this set.
 */
import type { MergeRow } from './contracts.ts'
import { skippedTtlElapsed } from './domain/skipped-expiry.ts'

export function skippedPairKeys(rows: readonly MergeRow[], ttlDays: number, now: number): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const row of rows) {
    if (row.state !== 'skipped') continue
    if (ttlDays <= 0 || !skippedTtlElapsed(row.createdAt, ttlDays, now)) keys.add(row.pairKey)
  }
  return keys
}

