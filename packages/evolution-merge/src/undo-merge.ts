/**
 * Execute a merge undo from its commit receipt. The receipt names the unit and archived
 * sources; this module resolves versions, plans the cross-skill undo and runs the shared
 * executor. No command/routing logic here.
 */
import type { SkillVersion } from '@deepseek-ai/dsh-evolution-core/skills'
import type { Probe } from '@deepseek-ai/dsh-evolution-core'
import { executeUnitUndo, planUnitUndoAcross, type UnitUndoExecution, type UnitUndoMember, type UnitUndoSink } from '@deepseek-ai/dsh-evolution-core/write'
import type { CommitReceipt } from './commit-receipt.ts'

export interface MergeUndoPort extends UnitUndoSink {
  /** Plain body read used by the merge undo's own commit-receipt preflight. */
  readSkill(skill: string): Promise<string | null>
  listVersions(skill: string): Promise<readonly SkillVersion[]>
  /** Digest of the skill's current support-file set; unknown must stay unknown. */
  readSupportDigest?(skill: string): Promise<Probe<string>>
}

export interface UndoMergeOptions {
  /** The target already holds its pre-commit content (a resumed pass). */
  readonly skipTarget?: boolean
  /** Every source already holds its pre-commit content (a resumed pass). */
  readonly skipSources?: boolean
}

export async function undoMergeReceipt(receipt: CommitReceipt, port: MergeUndoPort, options: UndoMergeOptions = {}): Promise<UnitUndoExecution> {
  const members: UnitUndoMember[] = []
  if (options.skipTarget !== true) {
    const targetVersions = (await port.listVersions(receipt.target)).filter(entry => entry.unitId === receipt.unitId)
    if (targetVersions.length === 0) {
      return { ok: false, message: 'unit ' + receipt.unitId + ' is not in the target history; refusing to guess', reverted: [] }
    }
    members.push({ skill: receipt.target, entries: targetVersions, status: 'live', ...(receipt.create ? { createdInUnit: true } : {}) })
  }
  if (options.skipSources !== true) {
    for (const source of receipt.sources) {
      const live = await port.readSkill(source)
      members.push({
        skill: source,
        entries: (await port.listVersions(source)).filter(entry => entry.unitId === receipt.unitId),
        status: live === null ? 'archived' : 'live',
        ...(live === null ? { archivedPath: 'archive' } : {}),
      })
    }
  }
  if (members.length === 0) return { ok: true, message: 'nothing left to restore', reverted: [] }
  const plan = planUnitUndoAcross(members)
  if (plan.refusals.length > 0) {
    return { ok: false, message: 'merge undo preflight refused: ' + plan.refusals.join('; '), reverted: [] }
  }
  return await executeUnitUndo(plan, port)
}
