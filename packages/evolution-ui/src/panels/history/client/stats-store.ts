/**
 * SYS-G13-STATS-STORE: the ONE stats snapshot both client halves read.
 *
 * The workbench builds it from the host loader; the history view projects health chips / error notes
 * from it and the data table renders it, through the same `useSyncExternalStore` subscription. A
 * failed refresh keeps the previous snapshot (the projections stay readable) and records the failure
 * for the two copy positions that already show it.
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client
 */
import { createResourceStore, type ResourceSnapshot, type ResourceStore } from '@deepseek-ai/dsh-evolution-client-kit'
import type { SkillErrorNote, SkillStatsSnapshot } from '@deepseek-ai/dsh-evolution-core/skills'
import type { HealthRow } from './api.ts'

/** The stats read as the shared store sees it: five-state read plus the answer revision. */
export type StatsSnapshot = ResourceSnapshot<SkillStatsSnapshot, string>

/** One shared stats read for the workbench lifetime. */
export type StatsStore = ResourceStore<SkillStatsSnapshot, string>

/**
 * Build the workbench's one stats store.
 * @param read - the host stats route.
 * @returns the shared store; `load()` reads once, `refresh()` re-reads keeping the old table on failure.
 */
export function createSkillStatsStore(read: () => Promise<SkillStatsSnapshot>): StatsStore {
  return createResourceStore(
    read,
    error => error instanceof Error ? error.message : String(error),
    snapshot => snapshot.rows.length === 0,
  )
}

/**
 * Health facts by skill name: a pure projection of one snapshot (no revision, no effects).
 * @param snapshot - the host's typed stats snapshot.
 * @returns the chip facts for every row that measured health.
 */
export function healthByNameOf(snapshot: SkillStatsSnapshot): ReadonlyMap<string, HealthRow> {
  return new Map(snapshot.rows
    .filter(row => row.health !== null)
    .map(row => [row.name, {
      name: row.name,
      verdict: row.health!.verdict,
      bodyChars: row.health!.bodyChars,
      supportFiles: row.health!.supportFiles,
      findings: row.health!.findings,
    }]))
}

/**
 * Error notes by skill name: a pure projection of the same snapshot.
 * @param snapshot - the host's typed stats snapshot.
 * @returns the recorded report notes for every row that has them.
 */
export function errorNotesOf(snapshot: SkillStatsSnapshot): ReadonlyMap<string, readonly SkillErrorNote[]> {
  return new Map(snapshot.rows
    .filter(row => row.errorNotes !== null)
    .map(row => [row.name, row.errorNotes!]))
}
