import type { SkillService } from '../domains/skills/index.ts'

/** Minimal context an operation may use; runtime provides it structurally. */
export interface SkillRuntimeContext {
  readonly skills: SkillService
}
