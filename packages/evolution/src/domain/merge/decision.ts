/** Merge author output shape (typed Job output model). */
export type MergeMode = 'merge-into-existing' | 'create-umbrella' | 'keep'

export interface MergeDecision {
  shouldMerge: boolean
  mode: MergeMode
  target: string
  sources: string[]
  rationale: string
  confidence?: number
  aSummary?: string
  bSummary?: string
}
