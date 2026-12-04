/**
 * G3a: the newest unit id the curator's index carries.
 *
 * The undo planner itself lives in core (`planUnitUndoAcross`); this module owns
 * only the single query the curator needs before it resolves members.
 */
import { type SkillVersion } from '@deepseek-ai/dsh-evolution-core/skills'

/** The newest unit the index carries, or undefined when no entry has a unit id yet. */
export function newestUnitId(versions: SkillVersion[]): string | undefined {
  for (let i = versions.length - 1; i >= 0; i -= 1) {
    const unit = versions[i]?.unitId
    if (unit !== undefined) return unit
  }
  return undefined
}
