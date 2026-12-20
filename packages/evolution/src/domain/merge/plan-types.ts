/**
 * Merge plan DTOs shared by the builder, the plan handler and the service (no IO).
 *
 * The plan `meta.merge` record carries the derived state that the handler re-checks from the
 * transaction-visible projection: identity, target mode, sources, archive dirs, the target hash
 * and the authored support hashes. Authored bytes travel in ops only (content-addressed).
 */
import type { Actor, TxPlan } from '../../kernel/plan.ts'
import type { HomeReader } from '../../kernel/read.ts'
import type { ConfigPort, DiagnosticsSink } from '../policy/ports.ts'
import type { WriteOrigin } from '../skills/plan-common.ts'
import type { MergeDecision } from './decision.ts'
import type { TargetOnlyBlock } from './target-content.ts'
import type { MergeTargetErrorCode } from './target-policy.ts'

/** Refusal codes returned by `buildMergePlan` (17 target/content expectations + invalid shape). */
export type MergeRefusalCode = 'KEEP' | 'PLAN_INVALID' | MergeTargetErrorCode

export interface MergePlanRefusal {
  ok: false
  code: MergeRefusalCode
  message: string
  /** Target name for target-policy refusals (TARGET_*); absent for non-target refusals. */
  target?: string
  reason?: string
  details?: Record<string, unknown>
}

export interface MergeSupportRef {
  path: string
  hash: string
}

/** Derived merge plan meta (`plan.meta.merge`). */
export interface MergePlanMeta {
  pairKey: string
  rowId: string
  target: string
  mode: 'merge-into-existing' | 'create-umbrella'
  /** Archived pair members, sorted (target excluded when it is one of the pair). */
  sources: string[]
  targetExisted: boolean
  /** sha256 of the final target SKILL.md (whether written or already current). */
  targetHash: string
  /** source name -> archive directory under `archive/`. */
  archiveDirs: Record<string, string>
  archivedAt: number
  /** Authored target support files (path + sha256); existing target support is kept unless updated. */
  mergedSupport: MergeSupportRef[]
  confidence?: number
  /** Authoring run that produced this candidate; recorded on the applied tx for undo --run. */
  runId?: string
}

/** Authoring result supplied to the plan builder: final target SKILL.md + support files. */
export interface MergeAuthoringResult {
  skillMd: string
  supportFiles?: readonly { path: string; content: string }[]
}

export interface MergePlanInput {
  actor: Actor
  origin: WriteOrigin
  decision: MergeDecision
  authoring: MergeAuthoringResult
  pair: { a: string; b: string }
  sessionPolicy?: 'never' | 'ask'
  summary?: string
  /** Clock override for deterministic plans/tests; defaults to `host.now()`. */
  now?: number
}

export interface MergePlanHost {
  readonly home: { read<T>(fn: (reader: HomeReader) => T): T }
  readonly config?: ConfigPort | undefined
  readonly now?: (() => number) | undefined
}

export interface MergePolicyEnv {
  config?: ConfigPort | undefined
  diagnostics?: DiagnosticsSink | undefined
}

export interface MergePlanOk {
  ok: true
  plan: TxPlan
  target: string
  mode: 'merge-into-existing' | 'create-umbrella'
  sources: string[]
  targetExisted: boolean
  pairKey: string
  rowId: string
  targetHash: string
  archiveDirs: Record<string, string>
  targetOnly: TargetOnlyBlock[]
  mergedSupport: MergeSupportRef[]
}

export type MergePlanBuild = MergePlanOk | MergePlanRefusal
