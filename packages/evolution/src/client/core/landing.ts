/**
 * Landing decision, independent of the store and the network (10 §6.10, UI-03).
 *
 * Pending work outranks merge work; `undefined` means "not known yet" (a failed or still-running
 * count), and an unknown count never decides on its own. Merge failing therefore cannot swallow a
 * known pending count, and a known zero never overrides a count that is still unknown.
 */
import type { ApprovalRow, MergeCounts } from '../../shared/contract.ts'
export type LandingView = 'overview' | 'approval' | 'merge'

export interface LandingCounts {
  /** Unexpired pending approvals; `undefined` = not known (read failed or still loading). */
  readonly pending?: number | undefined
  /** Merge rows awaiting a decision; `undefined` = not known. */
  readonly merge?: number | undefined
}

/**
 * Choose the first view from whatever counts are known so far.
 * @param counts - known counts only; unknown ones stay `undefined`.
 * @returns the view to land on, or `undefined` while a count that could still change the answer is unknown.
 */
export function resolveLanding(counts: LandingCounts): LandingView | undefined {
  const pending = counts.pending
  const merge = counts.merge
  if (pending !== undefined && pending > 0) return 'approval'
  if (merge !== undefined && merge > 0) return 'merge'
  if (pending === undefined || merge === undefined) return undefined
  return 'overview'
}

/** Pending, unexpired, applicable approvals (stale/expired not counted; same as overview). */
export function pendingApprovalCount(rows: readonly ApprovalRow[]): number {
  return rows.filter((r) => r.status === 'pending' && r.expired !== true && r.applicable !== false).length
}

/** Count awaiting merge rows from a view payload; a missing counts object is unknown, not zero. */
export function mergeCountOf(counts: MergeCounts | undefined): number | undefined {
  return counts !== undefined && Number.isFinite(counts.pending) && counts.pending >= 0 ? counts.pending : undefined
}

export function mergePendingCount(counts: MergeCounts | undefined): number | undefined { return mergeCountOf(counts) }
