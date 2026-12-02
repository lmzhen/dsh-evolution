/**
 * One vocabulary for a unit journal phase (S5-7).
 *
 * The journal stores a phase; recovery and the doctor each need to read it as a
 * different face. Keeping the two mappings here stops the branch table and the
 * diagnostic table from drifting apart.
 */
import type { UnitJournalPhase } from '@deepseek-ai/dsh-evolution-core/write'

/** Recovery branch: A prepared, B target written, C sources archived, D committed. */
export type RecoveryBranch = 'A' | 'B' | 'C' | 'D'

/** Journal face the doctor renders. */
export type JournalFace = 'prepared' | 'committing' | 'committed' | 'rolled-back' | 'failed'

/**
 * The recovery branch for a journal phase.
 * @param phase - persisted unit journal phase.
 * @returns the branch whose recovery path applies.
 */
export function recoveryBranchOf(phase: UnitJournalPhase | string): RecoveryBranch {
  if (phase === 'prepared' || phase === 'target-pending') return 'A'
  if (phase === 'target-written' || phase === 'support-pending' || phase === 'source-archiving') return 'B'
  if (phase === 'sources-archived' || phase === 'unit-written') return 'C'
  if (phase === 'committed') return 'D'
  return 'A'
}

/**
 * The doctor face for a journal phase.
 * @param phase - persisted unit journal phase.
 * @returns the coarse diagnostic state.
 */
export function journalFaceOf(phase: UnitJournalPhase | string): JournalFace {
  if (phase === 'prepared' || phase === 'target-pending') return 'prepared'
  if (phase === 'target-written' || phase === 'sources-archived' || phase === 'support-pending' || phase === 'source-archiving' || phase === 'unit-written') return 'committing'
  if (phase === 'committed') return 'committed'
  if (phase === 'rolled-back') return 'rolled-back'
  return 'failed'
}
