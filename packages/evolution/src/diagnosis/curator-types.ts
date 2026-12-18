import type { EntryAttrs } from '../shared/model.ts'
import type { MergeCandidate, UsageObservedState } from './types.ts'

export type CuratorCandidateKind = 'archive' | 'stale' | 'low-quality' | 'low-demand' | 'consolidate'
export type CuratorCandidateAction = 'archive' | 'mark-stale' | 'review-quality' | 'retire-support' | 'consolidate'
export interface CuratorCandidate {
  readonly kind: CuratorCandidateKind; readonly action: CuratorCandidateAction; readonly skillIds: readonly string[]
  readonly pairKey?: string; readonly score?: number; readonly reasons: readonly string[]
  readonly evidence: Readonly<Record<string, unknown>>; readonly suggestedIntent?: 'curator.apply' | 'merge.apply'
  readonly requiresProposal: true
}
export type CuratorSkipReason = 'protected' | 'excluded' | 'referenced' | 'suppressed' | 'unmanaged' | 'builtin-protected'
export interface CuratorSkipped { readonly skillId: string; readonly reason: CuratorSkipReason; readonly detail?: string }
export interface CuratorScopeConfig {
  readonly staleAfterDays: number; readonly archiveAfterDays: number; readonly qualityWarnStaleAfterDays: number
  readonly manageUnmanaged: boolean; readonly pruneBuiltins: boolean; readonly excludeSkillNames: readonly string[]
  readonly referencedSkillNames: readonly string[]; readonly protectedSkillNames: readonly string[]
}
export interface CuratorSkillInput {
  readonly skillId: string; readonly attrs?: EntryAttrs; readonly idleDays: number; readonly reads: number; readonly writes: number
  readonly qualityWarn: boolean; readonly qualityScore?: number | null; readonly feedbackWarn: boolean
  readonly feedbackScore?: number | null; readonly supportFiles: readonly string[]
  readonly coldSupportFiles: readonly string[]; readonly usageObserved: UsageObservedState
}
export interface CuratorPlanInput {
  readonly skills: readonly CuratorSkillInput[]; readonly config: CuratorScopeConfig
  readonly suppressions?: readonly string[]; readonly now: number
  readonly mergeCandidates?: readonly MergeCandidate[]; readonly duplicateGroups?: readonly (readonly string[])[]
}
export interface CuratorPlan {
  readonly at: number; readonly candidates: readonly CuratorCandidate[]; readonly suppressed: readonly string[]
  readonly skipped: readonly CuratorSkipped[]
  readonly scope: { readonly eligible: readonly string[]; readonly excluded: readonly CuratorSkipped[] }
  readonly thresholds: { readonly staleAfterDays: number; readonly archiveAfterDays: number; readonly qualityWarnStaleAfterDays: number }
}
