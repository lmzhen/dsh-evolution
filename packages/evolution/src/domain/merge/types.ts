/** Shared merge candidate/decision DTOs (no IO, no kernel imports). */
import type { MergeMode } from './identity.ts'

export type MergeMentionRelation = 'none' | 'ab' | 'ba' | 'both'

export interface MergeCandidateFeatures {
  sharedRefs: string[]
  nameOverlap: string[]
  descCosine: number
  bodyCosine: number
  descJaccard: number
  bodyJaccard: number
  mentions: MergeMentionRelation
  commonUmbrellas: string[]
  /** Combined use+view+patch counts (ranking tie-break only; never a decision input). */
  usage: { a: number; b: number }
}

/**
 * One deterministic merge candidate. `a`/`b` are canonical (sorted) names; `pairKey`/`rowId` are
 * the retained identity golden (17 §3.4.2). `reasons` names the accepted rule and `features`
 * carries the measured values for explainability/audit.
 */
export interface MergeCandidate {
  a: string
  b: string
  pairKey: string
  rowId: string
  score: number
  reasons: string[]
  features: MergeCandidateFeatures
  source: 'prescreen'
}

/** Merge modes carried by decisions, target policy and the plan builder. */
export type MergePlanMode = Exclude<MergeMode, 'keep'>
