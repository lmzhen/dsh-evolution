/** Batch 2c unit-journal recovery coordinator. UnitTransaction remains the only skill writer. */
import { join } from 'node:path'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { UnitJournal } from '@deepseek-ai/dsh-evolution-core/write'
import type { UnitTransaction } from './unit-protocol.ts'
import { probeList } from '@deepseek-ai/dsh-evolution-core'
import { readUnitEvidence } from '@deepseek-ai/dsh-evolution-core/write'
import { evidenceSha256 } from './domain/evidence-hash.ts'
import { projectRecoveredUnit } from './recovery-projection.ts'
import { readCommitReceipts } from './commit-receipt.ts'
import { readUndoReceipt } from './domain/undo-receipt.ts'

export type { RecoveryBranch } from './phase-view.ts'
export interface RecoveryReport {
  readonly unitId: string
  readonly runId: string
  readonly phase: string
  readonly branch: RecoveryBranch
  readonly action: 'rollback' | 'rollForward' | 'finalize' | 'blocked' | 'none'
  /** Branch D proves the unit committed after the process died; the run was interrupted, not cleanly completed. */
  readonly state?: 'interrupted'
  readonly ok: boolean
  readonly code?: string | undefined
  readonly message?: string | undefined
  readonly evidenceSha256?: string
}
import { recoveryBranchOf, type RecoveryBranch } from './phase-view.ts'

const branchOf = recoveryBranchOf
export async function recoverCommitUnits(options: {
  readonly io: EvolutionIoLike
  readonly home: string
  readonly unit: UnitTransaction
  readonly now: () => number
  readonly isActive?: (runId: string) => boolean
  readonly runs?: {
    settle(id: string, outcome: { state: 'succeeded' | 'failed' | 'cancelled'; resultRef?: string; failure?: string }): Promise<void>
    settleRecovered?(id: string, outcome: { state: 'succeeded' | 'failed' | 'cancelled'; resultRef?: string; failure?: string }): Promise<boolean>
  }
  readonly onProjectionPhase?: (phase: string) => void | Promise<void>
}): Promise<readonly RecoveryReport[]> {
  const dir = join(options.home, 'merge', 'unit-journals')
  const listed = await probeList(options.io, dir)
  if (listed.kind !== 'present') return []
  const files: string[] = listed.value.filter(name => name.endsWith('.json'))
  // M2-09: read the receipt list once per boot, not once per journal (a full
  // domain read per file made startup O(n²)).
  let receipts: Awaited<ReturnType<typeof readCommitReceipts>> = []
  try { receipts = await readCommitReceipts(options.io, options.home) } catch { receipts = [] }
  const reports: RecoveryReport[] = []
  for (const file of files.sort()) {
   try {
    let journal: UnitJournal | null = null
    try { journal = JSON.parse(await options.io.readText(join(dir, file)) ?? '') as UnitJournal } catch { journal = null }
    if (journal === null || typeof journal.unitId !== 'string') continue
    const dropJournal = async (): Promise<void> => { try { await options.io.remove(join(dir, file)) } catch {} }
    // P1-4: legacy tree-change journals may still sit in the merge directory; they are ordinary
    // skill units, never merge runs. Never finalize/rollback/project them as a merge.
    if (journal.kind === 'tree-change' || (journal.kind === undefined && journal.runId === journal.unitId)) { reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch: branchOf(journal.phase as string), action: 'none', ok: true, code: 'skill-unit-skipped' }); continue }
    if (options.isActive?.(journal.runId) === true) { reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch: branchOf(journal.phase as string), action: 'none', ok: true, code: 'skipped-active-run' }); continue }
    const evidence = await readUnitEvidence(options.io, options.home, journal.unitId)
    // An undo is the newest durable fact. Recovery must not re-project a committed unit
    // over an undo receipt (that would re-archive the source and reset pair-index to merged).
    const receipt = receipts.find(item => item.unitId === journal.unitId)
    const undoRunId = receipt?.parentRunId ?? journal.runId
    if (receipt?.pairKey !== undefined && await readUndoReceipt(options.io, options.home, undoRunId, receipt.pairKey) !== null) {
      reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch: branchOf(journal.phase), action: 'none', ok: true, code: 'undo-recorded' })
      continue
    }
    const branch = branchOf(journal.phase)
    if (journal.phase as string === 'committed' || evidence !== null || journal.phase as string === 'unit-written' || journal.phase as string === 'sources-archived') {
      const result = await options.unit.finalize(journal.unitId)
      if (result.ok) {
        let projection: Awaited<ReturnType<typeof projectRecoveredUnit>>
        try { projection = await projectRecoveredUnit({ io: options.io, home: options.home, runId: journal.runId, unitId: journal.unitId, evidence: result.evidence, unitTarget: journal.target, now: options.now, ...(branch === 'D' ? { interrupted: true } : {}), ...(options.runs === undefined ? {} : { runs: options.runs }), ...(options.onProjectionPhase === undefined ? {} : { onPhase: options.onProjectionPhase }) }) } catch (error) { projection = { ok: false, action: 'projection-threw', message: error instanceof Error ? error.message : String(error) } }
        if (!projection.ok) reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch, action: 'blocked', ok: false, code: 'projection-failed', message: projection.message, ...(branch === 'D' ? { state: 'interrupted' as const } : {}) })
        else { reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch, action: 'finalize', ok: true, evidenceSha256: evidenceSha256(result.evidence), ...(branch === 'D' ? { state: 'interrupted' as const } : {}) }); await dropJournal() }
        continue
      }
      reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch, action: 'finalize', ok: false, code: result.code, message: result.message, ...(branch === 'D' ? { state: 'interrupted' as const } : {}) })
      continue
    }
    if (branch === 'A') {
      const result = await options.unit.rollback({ unitId: journal.unitId, reason: 'startup recovery branch A' })
      reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch, action: 'rollback', ok: result.ok, ...(result.ok ? {} : { code: result.code, message: result.message }) })
      if (result.ok) await dropJournal()
      continue
    }
    if (branch === 'B') {
      const forward = await options.unit.rollForward(journal.unitId)
      if (forward.ok) {
        let projection: Awaited<ReturnType<typeof projectRecoveredUnit>>
        try { projection = await projectRecoveredUnit({ io: options.io, home: options.home, runId: journal.runId, unitId: journal.unitId, evidence: forward.evidence, unitTarget: journal.target, now: options.now, ...(options.runs === undefined ? {} : { runs: options.runs }), ...(options.onProjectionPhase === undefined ? {} : { onPhase: options.onProjectionPhase }) }) } catch (error) { projection = { ok: false, action: 'projection-threw', message: error instanceof Error ? error.message : String(error) } }
        reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch, action: projection.ok ? 'rollForward' : 'blocked', ok: projection.ok, ...(projection.ok ? { evidenceSha256: evidenceSha256(forward.evidence) } : { code: 'projection-failed', message: projection.message }) })
        if (projection.ok) await dropJournal()
        continue
      }
      // C1: a target-written unit whose source checkpoints are incomplete cannot roll forward
      // by construction. The same journal state rolls back; leaving it blocked would pin the
      // target under busyTarget forever and let resume re-absorb an already-merged target.
      const back = await options.unit.rollback({ unitId: journal.unitId, reason: 'startup recovery branch B: rollForward failed: ' + forward.code + ' ' + forward.message })
      if (back.ok) { reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch, action: 'rollback', ok: true }); await dropJournal() }
      else reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch, action: 'blocked', ok: false, code: back.code, message: back.message + '; rollForward: ' + forward.code + ' ' + forward.message })
      continue
    }
    reports.push({ unitId: journal.unitId, runId: journal.runId, phase: journal.phase, branch, action: 'blocked', ok: false, code: 'unit-recovery-blocked' })
   } catch (error) {
    // M2-09: one faulting unit must not abort the rest of startup recovery.
    reports.push({ unitId: file, runId: '', phase: 'unknown', branch: '?' as unknown as RecoveryBranch, action: 'blocked', ok: false, code: 'recovery-threw', message: error instanceof Error ? error.message : String(error) })
   }
  }
  return reports
}
