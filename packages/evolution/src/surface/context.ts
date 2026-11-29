import type { CurationService } from '../domains/curation/index.ts'
import type { MergeService } from '../domains/merge/index.ts'
import type { SkillService } from '../domains/skills/index.ts'

/** Context an operation may use; runtime provides it structurally. */
export interface EvolutionContext {
  readonly skills: SkillService
  readonly merge: MergeService
  readonly curation: CurationService
}
