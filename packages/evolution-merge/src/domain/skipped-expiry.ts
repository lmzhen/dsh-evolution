/** Pure skipped-TTL planning. Reconcile owns the durable write. */
import type { V4Row } from './row-v4.ts'

/** The one skipped-TTL predicate: elapsed means `now - createdAt >= ttlDays` (a zero/negative TTL disables expiry). */
export function skippedTtlElapsed(createdAt: string, ttlDays: number, now: number): boolean {
  if (ttlDays <= 0) return false
  const created = Date.parse(createdAt)
  return Number.isFinite(created) && now - created >= ttlDays * 86_400_000
}

/** Row ids whose skipped TTL has elapsed at `now`; the caller applies one transition each. */
export function planSkippedExpiry(rows: readonly V4Row[], ttlDays: number, now: number): readonly string[] {
  if (ttlDays <= 0) return []
  const ids: string[] = []
  for (const row of rows) {
    if (row.state !== 'skipped' || row.expiredAt !== undefined) continue
    if (!skippedTtlElapsed(row.createdAt, ttlDays, now)) continue
    ids.push(row.id)
  }
  return ids
}
