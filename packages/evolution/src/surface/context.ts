import type { ActivityService } from '../domains/activity/index.ts'
import type { CurationService } from '../domains/curation/index.ts'
import type { MemoryService } from '../domains/memory/index.ts'
import type { MergeService } from '../domains/merge/index.ts'
import type { SkillService } from '../domains/skills/index.ts'
import type { UsageService } from '../domains/usage/index.ts'

/** Context an operation may use; runtime provides it structurally. */
export interface EvolutionContext {
  readonly skills: SkillService
  readonly merge: MergeService
  readonly curation: CurationService
  readonly activity: ActivityService
  readonly memory: MemoryService
  readonly usage: UsageService
}
