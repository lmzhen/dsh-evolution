/** Pure health reading shape: issues first, normal items folded behind a summary. */
import type { HealthRow } from './Panel.ts'

/** Kinds in the order the summary reads them. */
export const HEALTH_KINDS = ['healthy', 'warn', 'needs-restructure', 'error', 'unreadable'] as const

/** Severity order: the worst verdict has the smallest index. */
export const HEALTH_VERDICT_ORDER = ['error', 'needs-restructure', 'warn', 'unreadable', 'healthy'] as const

/** UI tone per verdict; the CSS keys are ok/warn/error/unreadable. */
export const HEALTH_TONE: Readonly<Record<HealthRow['verdict'], string>> = Object.freeze({
  healthy: 'ok',
  warn: 'warn',
  'needs-restructure': 'warn',
  error: 'error',
  unreadable: 'unreadable',
})

/** Rules that have a translated label; an unknown rule keeps its raw id. */
export const HEALTH_RULE_KEYS = new Set(['unreadable-skill', 'body-oversize-2x', 'body-oversize', 'stamp-density', 'body-without-support', 'references-sprawl', 'scope-overloaded', 'write-ghost'])

/** Rules whose count is not a comparable unit. */
export const HEALTH_COUNT_UNIT: Readonly<Record<string, string>> = { 'stamp-density': 'count.unit.stamps', 'references-sprawl': 'count.unit.files' }

/** The split the health page renders from; counts remain the caller's whole-row facts. */
export interface HealthViewModel {
  readonly issues: readonly HealthRow[]
  readonly normal: readonly HealthRow[]
  readonly hasIssues: boolean
}

/**
 * Split rows without dropping or inventing a verdict. Unreadable is an issue, never normal.
 * @param rows - all rows in the current projection.
 * @returns issues in severity order and the normal remainder.
 */
export function healthViewModel(rows: readonly HealthRow[]): HealthViewModel {
  const sorted = [...rows].sort((a, b) => HEALTH_VERDICT_ORDER.indexOf(a.verdict) - HEALTH_VERDICT_ORDER.indexOf(b.verdict) || a.name.localeCompare(b.name))
  const issues = sorted.filter(row => row.verdict !== 'healthy')
  return { issues, normal: sorted.filter(row => row.verdict === 'healthy'), hasIssues: issues.length > 0 }
}
