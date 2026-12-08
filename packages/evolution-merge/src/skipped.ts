/**
 * Skipped filtering: a pair the operator marked as not-worth-merging stays out of automatic
 * screening until mergeSkippedTtlDays expires. Explicit /merge pair ignores this set.
 */
import type { MergeRow } from './contracts.ts'
import type { V4Row } from './domain/row-v4.ts'
import { skippedTtlElapsed } from './domain/skipped-expiry.ts'

export function skippedPairKeys(rows: readonly MergeRow[], ttlDays: number, now: number): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const row of rows) {
    if (row.state !== 'skipped') continue
    if (ttlDays <= 0 || !skippedTtlElapsed(row.createdAt, ttlDays, now)) keys.add(row.pairKey)
  }
  return keys
}


/**
 * The V4 read of the same filter (S2a): same predicate, internal row model.
 * @param rows - internal V4 rows.
 * @param ttlDays - skipped TTL days; <=0 disables expiry.
 * @param now - epoch-ms clock.
 * @returns the pair keys still blocked by a skipped row.
 */
export function skippedPairKeysV4(rows: readonly V4Row[], ttlDays: number, now: number): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const row of rows) {
    if (row.state !== 'skipped') continue
    if (ttlDays <= 0 || !skippedTtlElapsed(row.createdAt, ttlDays, now)) keys.add(row.pairKey)
  }
  return keys
}
