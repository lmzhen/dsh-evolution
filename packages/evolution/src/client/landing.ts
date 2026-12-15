/**
 * Landing decision, independent of the store and the network (10 §6.10, UI-03).
 *
 * Pending work outranks merge work; `undefined` means "not known yet" (a failed or still-running
 * count), and an unknown count never decides on its own. Merge failing therefore cannot swallow a
 * known pending count, and a known zero never overrides a count that is still unknown.
 */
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

/** Count rows from a pending/list payload: a missing or non-array list is unknown, not zero. */
export function pendingCountOf(rows: readonly unknown[] | undefined): number | undefined {
  return Array.isArray(rows) ? rows.length : undefined
}

/** Count awaiting merge rows from a view payload; a missing counts object is unknown, not zero. */
export function mergeCountOf(counts: Record<string, unknown> | undefined): number | undefined {
  if (counts === undefined || counts === null || typeof counts !== 'object') return undefined
  const value = counts.pending
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}
