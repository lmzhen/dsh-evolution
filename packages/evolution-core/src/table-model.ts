/**
 * Browser-safe pure table model shared by the host and the browser half.
 *
 * This module carries NO runtime imports (types only), so the UI bundle can
 * bundle it while every other `@deepseek-ai/*` specifier stays external. The
 * host's `skill-stats.ts` re-exports these functions; there is exactly ONE
 * implementation of ordering/filtering (G06/C2b-05).
 *
 * @module @deepseek-ai/dsh-evolution-core/table-model
 */
import type { SkillStatsFilter, SkillStatsRow, SkillStatsSortKey, SortDirection } from './skill-stats.ts'

/** A verdict that asks the user to act; `healthy` and `unknown` do not. */
export function needsAttention(row: SkillStatsRow): boolean {
  return row.needsAttention
}

/** Severity order for the status column: actionable first, healthy last. */
export function verdictRank(verdict: string | null | undefined): number | null {
  if (verdict === null || verdict === undefined || verdict === '') return null
  if (verdict === 'needs-restructure') return 0
  if (verdict === 'warn') return 1
  if (verdict === 'unreadable') return 2
  if (verdict === 'unknown') return 3
  if (verdict === 'healthy') return 4
  return 5
}

/** Stable name comparison shared by every tie-break. */
function compareNames(left: string, right: string): number {
  return left.localeCompare(right, 'zh-Hans', { numeric: true, sensitivity: 'base' })
}

/** A row's value for one sortable column, or null when that fact was not measured. */
export function sortValue(row: SkillStatsRow, key: SkillStatsSortKey): string | number | null {
  switch (key) {
    case 'name': return row.name
    case 'verdict': return verdictRank(row.health?.verdict)
    case 'bodyChars': return row.health?.bodyChars ?? null
    case 'bodyTokens': return row.health?.bodyTokens ?? null
    case 'supportFiles': return row.health?.supportFiles ?? null
    case 'versions': return row.versions
    case 'useCount': return row.usage?.useCount ?? null
    case 'viewCount': return row.usage?.viewCount ?? null
    case 'viewCount30d': return row.usage?.viewCount30d ?? null
    case 'feedback': return row.feedback
    case 'feedback30d': return row.feedback30d
    case 'negativeFeedback30d': return row.negativeFeedback30d
    case 'feedbackRate30d': return row.feedbackRate30d
    case 'lastAt': return row.lastChangedAt === null ? null : Date.parse(row.lastChangedAt)
  }
}

/**
 * Compare two rows for one column. Nulls always sort last regardless of direction; equal values
 * fall back to the stable name order so pagination-free tables never reshuffle on re-render.
 */
export function compareSkillStats(left: SkillStatsRow, right: SkillStatsRow, key: SkillStatsSortKey, direction: SortDirection): number {
  const a = sortValue(left, key)
  const b = sortValue(right, key)
  const nameCmp = compareNames(left.name, right.name)
  if (a === null && b === null) return nameCmp
  if (a === null) return 1
  if (b === null) return -1
  const cmp = typeof a === 'number' && typeof b === 'number'
    ? a - b
    : compareNames(String(a), String(b))
  if (cmp === 0) return nameCmp
  return direction === 'asc' ? cmp : -cmp
}

/** Return a sorted copy; the snapshot itself is never mutated. */
export function sortSkillStats(rows: readonly SkillStatsRow[], key: SkillStatsSortKey, direction: SortDirection): SkillStatsRow[] {
  return [...rows].sort((left, right) => compareSkillStats(left, right, key, direction))
}

/** Keep only rows matching the header filter. */
export function filterSkillStats(rows: readonly SkillStatsRow[], filter: SkillStatsFilter): SkillStatsRow[] {
  if (filter === 'all') return [...rows]
  if (filter === 'attention') return rows.filter(needsAttention)
  return rows.filter(row => row.recentlyUsed === true)
}
