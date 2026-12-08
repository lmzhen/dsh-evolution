/** Durable staging index for v3 pending/approved rows (rowId-keyed). */
import { join } from 'node:path'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { probeText } from '@deepseek-ai/dsh-evolution-core'

export interface StagingEntry {
  readonly rowId: string
  readonly pairKey: string
  readonly ref: string
  readonly expiresAt: number
  readonly runId?: string
  readonly createdAt: number
  readonly state?: 'reserved' | 'present' | 'expired' | 'lost'
}

export function stagingIndexPath(home: string, rowId: string): string {
  return join(home, 'merge', 'staging-index', encodeURIComponent(rowId) + '.json')
}

/**
 * SYS-G8-PREDICATES: the ONE stage-TTL predicate. A stage is expired when its
 * `expiresAt` instant is not in the future — inclusive, the semantics every
 * call site already spelled inline (read-time derivation, staging-index read,
 * stage cleanup, reconcile, the authoring TTL check).
 */
export function isStageExpired(expiresAt: number, now: number): boolean {
  return expiresAt <= now
}

/** The ONE three-state reader of the staging index; callers map the exits. */
export type StageEntryProbe =
  | { readonly kind: 'present'; readonly entry: StagingEntry }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown'; readonly reason: string }
  | { readonly kind: 'corrupt'; readonly reason: 'parse' | 'shape' }

export async function probeStagingEntry(io: EvolutionIoLike, home: string, rowId: string): Promise<StageEntryProbe> {
  const probe = await probeText(io, stagingIndexPath(home, rowId))
  if (probe.kind === 'unknown') return { kind: 'unknown', reason: probe.reason }
  if (probe.kind === 'absent') return { kind: 'absent' }
  let entry: Partial<StagingEntry> | null
  try { entry = JSON.parse(probe.value) as Partial<StagingEntry> | null } catch { return { kind: 'corrupt', reason: 'parse' } }
  if (entry === null || entry.rowId !== rowId || typeof entry.ref !== 'string' || typeof entry.expiresAt !== 'number') return { kind: 'corrupt', reason: 'shape' }
  return { kind: 'present', entry: entry as StagingEntry }
}

export async function readStagingIndex(io: EvolutionIoLike, home: string, rowId: string, now = Date.now()): Promise<StagingEntry | null> {
  const probe = await probeStagingEntry(io, home, rowId)
  if (probe.kind !== 'present') return null
  return isStageExpired(probe.entry.expiresAt, now) ? null : probe.entry
}
export async function writeStagingIndex(io: EvolutionIoLike, home: string, entry: StagingEntry): Promise<void> {
  const text = JSON.stringify(entry, null, 2) + '\n'
  if (io.transact !== undefined) await io.transact(stagingIndexPath(home, entry.rowId), () => text)
  else await io.writeText(stagingIndexPath(home, entry.rowId), text)
}

export async function deleteStagingIndex(io: EvolutionIoLike, home: string, rowId: string): Promise<void> {
  try { await io.remove(stagingIndexPath(home, rowId)) } catch { /* missing/already removed */ }
}
