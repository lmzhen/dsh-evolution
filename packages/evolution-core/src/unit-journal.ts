/** G2 unit journal: intent/phase/checkpoint only, never evidence bodies. */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { transactIo, type EvolutionIoLike } from './io.ts'

export const UNIT_JOURNAL_SCHEMA_VERSION = 1

export const UNIT_JOURNAL_PHASES = [
  'prepared',
  'target-pending',
  'target-written',
  'source-archiving',
  'support-pending',
  'sources-archived',
  'unit-written',
  'committed',
  'failed',
  'rolled-back',
] as const

export type UnitJournalPhase = typeof UNIT_JOURNAL_PHASES[number]

export interface UnitJournalCheckpoint {
  readonly source: string
  readonly phase: 'archived'
  readonly hash: string
  readonly at: number
}

export interface UnitJournal {
  readonly schemaVersion: typeof UNIT_JOURNAL_SCHEMA_VERSION
  readonly unitId: string
  /** Nested journal key; unitId stays the user-visible identity. */
  readonly journalId?: string
  readonly runId: string
  readonly planDigest: string
  readonly target: string
  readonly sources: readonly string[]
  readonly phase: UnitJournalPhase
  readonly storageKey: string
  readonly snapshotSha256: string
  readonly checkpoints?: readonly UnitJournalCheckpoint[]
  readonly kind?: 'merge' | 'tree-change'
  readonly updatedAt: number
}

export type UnitJournalScope = 'merge' | 'skill'

export function unitJournalPath(home: string, unitId: string, scope: UnitJournalScope = 'merge'): string {
  const hash = createHash('sha256').update(unitId).digest('hex')
  return scope === 'merge'
    ? join(home, 'merge', 'unit-journals', hash + '.json')
    : join(home, '.unit-journal-' + hash + '.json')
}

export function unitJournalPhaseRank(phase: UnitJournalPhase): number {
  return UNIT_JOURNAL_PHASES.indexOf(phase)
}

export function assertUnitJournalTransition(from: UnitJournalPhase, to: UnitJournalPhase): void {
  if (from === to) return
  // A committed unit is final: a late failure must never rewrite its journal.
  if (from === 'committed' && to !== 'rolled-back') throw new Error('unit-journal-terminal:' + from)
  if (to === 'failed' || to === 'rolled-back') return
  if (from === 'failed' || from === 'rolled-back') throw new Error('unit-journal-terminal:' + from)
  if (unitJournalPhaseRank(to) <= unitJournalPhaseRank(from)) throw new Error('unit-journal-nonmonotonic:' + from + '->' + to)
}

function parseUnitJournal(raw: string | null): UnitJournal | null {
  if (raw === null) return null
  try { return JSON.parse(raw) as UnitJournal } catch { return null }
}

export async function writeUnitJournal(io: EvolutionIoLike, home: string, journal: UnitJournal, scope: UnitJournalScope = 'merge'): Promise<string> {
  const key = journal.journalId ?? journal.unitId
  const path = unitJournalPath(home, key, scope)
  const content = JSON.stringify(journal, null, 2) + '\n'
  // The read and the monotonicity assertion share the write's critical section; reading them
  // outside transact left a window where two writers both validated the old phase and the
  // slower one silently overwrote a committed journal.
  await transactIo(io, path, (current) => {
    const existing = parseUnitJournal(current)
    if (existing !== null) assertUnitJournalTransition(existing.phase, journal.phase)
    return content
  })
  return path
}

export async function readUnitJournal(io: EvolutionIoLike, home: string, unitId: string, scope: UnitJournalScope = 'merge'): Promise<UnitJournal | null> {
  return parseUnitJournal(await io.readText(unitJournalPath(home, unitId, scope)))
}
