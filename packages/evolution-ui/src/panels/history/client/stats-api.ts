/**
 * The host's stats snapshot, consumed as the typed model it already is.
 *
 * P1-11: the host (`stats.ts`) builds a fully normalized `SkillStatsSnapshot`
 * and the UI ships in the same bundle/version, so re-parsing every field in the
 * browser only hid host regressions as silently missing rows. Keep ONE top-level
 * guard (rows is an array of named records) and fail loudly otherwise; the
 * typed payload is rendered as-is.
 *
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client
 */
import { isRecord } from './guards.ts'
import type { SkillStatsSnapshot } from '@deepseek-ai/dsh-evolution-core/skills'

/**
 * Guard and take one stats response body as the host's typed snapshot.
 * @param value - the route's `data` payload.
 * @returns the snapshot the host built.
 * @throws TypeError when the payload is not a snapshot at all.
 */
export function parseSkillStats(value: unknown): SkillStatsSnapshot {
  if (!isRecord(value) || !Array.isArray(value.rows) || !value.rows.every(row => isRecord(row) && typeof row.name === 'string')) {
    throw new TypeError('stats payload is not a SkillStatsSnapshot')
  }
  return value as unknown as SkillStatsSnapshot
}
