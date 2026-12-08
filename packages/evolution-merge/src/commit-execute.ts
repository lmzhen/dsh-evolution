/**
 * Execute one staged merge: assemble the plan, call the host commit port, then
 * project the receipt from the committed unit's own durable facts.
 *
 * DCR-36 batch A: unit evidence/receipt/journal are the ONLY durable owner of
 * "this unit committed"; this module writes no receipt of its own. The returned
 * receipt is the same projection `readCommitReceipts` derives from disk, so a
 * caller that keeps the in-memory result and a later reader agree by construction.
 */
import type { EvolutionIoLike, SkillLimits } from '@deepseek-ai/dsh-evolution-core'
import type { CommitMergePlan, CommitMergeResult } from '@deepseek-ai/dsh-evolution-core/skills'
import { assembleStagedCommit, type CommitAssemblyPort } from './commit-assembly.ts'
import type { CommitReceipt } from './commit-receipt.ts'
import { pairKey } from './contracts.ts'
import { evidenceSha256 as digestEvidence } from './domain/evidence-hash.ts'
import type { UnitErrorCode, UnitTransaction } from './unit-protocol.ts'
import type { UnitPlan } from './unit-protocol.ts'

export interface CommitPort extends CommitAssemblyPort {
  /** Transitional G2: when set, commit-execute prefers this over commitMerge. */
  unit?: UnitTransaction
  commitMerge?(plan: CommitMergePlan): Promise<CommitMergeResult>
  readSupportFiles?(name: string): Promise<readonly { readonly path: string; readonly content: string }[]>
}

export interface CommitStagedOptions {
  readonly origin: CommitMergePlan['origin']
  readonly summary: string
  readonly now: () => number
  readonly isBlocked?: (name: string) => boolean | Promise<boolean>
  readonly limits?: SkillLimits
  readonly validationPlan?: import('./contracts.ts').MergeValidationPlanRef
  readonly targetRevision?: import('./contracts.ts').RevisionRef
  readonly sourceRevisions?: Readonly<Record<string, import('./contracts.ts').RevisionRef>>
  readonly supportDigest?: string
  /** The run that started this child; absent means the receipt itself is the root run. */
  readonly parentRunId?: string
  /** Aborts a commit before its durable point; a landed commit still gets a receipt. */
  readonly signal?: AbortSignal
  /** G2 transitional: when present, commit through core UnitTransaction. */
  readonly unit?: UnitTransaction
}

export type CommitStagedResult =
  | {
    readonly ok: true
    readonly plan: CommitMergePlan
    readonly result: CommitMergeResult
    readonly receipt?: CommitReceipt
    readonly warning?: string
  }
  | { readonly ok: false; readonly message: string; readonly plan?: CommitMergePlan; readonly code?: CommitMergeResult['code'] | UnitErrorCode }

/** The ledger's natural pair key for this plan (M2-03). */
function pairKeyOfPlan(plan: CommitMergePlan): string {
  const first = plan.sources[0] ?? plan.target
  // create-umbrella: the ledger row is pairKey(a,b), not pairKey(newTarget,a).
  if (!plan.targetExists && plan.sources[1] !== undefined) return pairKey(plan.sources[0] ?? plan.target, plan.sources[1])
  return pairKey(plan.target, first)
}

export async function commitStagedRun(
  io: EvolutionIoLike,
  home: string,
  runId: string,
  port: CommitPort,
  options: CommitStagedOptions,
): Promise<CommitStagedResult> {
  const assembled = await assembleStagedCommit(io, home, runId, port, {
    origin: options.origin,
    summary: options.summary,
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    ...(options.targetRevision === undefined ? {} : { targetRevision: options.targetRevision }),
    ...(options.sourceRevisions === undefined ? {} : { sourceRevisions: options.sourceRevisions }),
    ...(options.supportDigest === undefined ? {} : { supportDigest: options.supportDigest }),
  })
  if (!assembled.ok) return { ok: false, message: assembled.message, ...(assembled.code === undefined ? {} : { code: assembled.code }) }
  if (await options.isBlocked?.(assembled.plan.target) === true) {
    return { ok: false, message: 'target is blocked by curator: ' + assembled.plan.target, plan: assembled.plan }
  }
  let result: CommitMergeResult
  let evidenceSha256: string | undefined
  let warning: string | undefined
  const transaction = options.unit ?? port.unit
  if (transaction === undefined) return { ok: false, message: 'commit port missing: UnitTransaction or commitMerge required', plan: assembled.plan }
  const planPairKey = pairKeyOfPlan(assembled.plan)
  {
    // P1-6: the unit's run identity is the canonical parent run, not the stage key.
    const unitRunId = options.parentRunId ?? runId
    const unitPlan: UnitPlan = { runId: unitRunId, pairKey: planPairKey, target: assembled.plan.target, targetExists: assembled.plan.targetExists, sources: assembled.plan.sources, body: assembled.plan.body, supportFiles: assembled.plan.supportFiles, expectedTargetBody: assembled.plan.expectedTargetBody, expectedSourceBodies: assembled.plan.expectedSourceBodies, origin: options.origin, summary: options.summary, ...(options.limits === undefined ? {} : { skillLimits: options.limits }), ...(options.validationPlan === undefined ? {} : { validationPlan: options.validationPlan }), ...(options.targetRevision === undefined ? {} : { targetRevision: options.targetRevision }), ...(options.sourceRevisions === undefined ? {} : { sourceRevisions: options.sourceRevisions }), ...(options.supportDigest === undefined ? {} : { supportDigest: options.supportDigest }) }
    const prepared = await transaction.prepare(unitPlan)
    if (!prepared.ok) return { ok: false, message: prepared.message, plan: assembled.plan }
    const committed = await transaction.commit(prepared.prepared, options.signal === undefined ? undefined : { signal: options.signal })
    if (!committed.ok) return { ok: false, message: committed.message, plan: assembled.plan, code: committed.code }
    const unitId = committed.evidence.unitId
    if (committed.evidence.unitId !== prepared.prepared.unitId && !prepared.prepared.unitId.startsWith('legacy:')) return { ok: false, message: 'unit evidence does not match prepared unitId', plan: assembled.plan }
    const finalize = (transaction as { finalize?: (unitId: string) => Promise<{ ok: true; evidence: import('@deepseek-ai/dsh-evolution-core/write').UnitEvidenceRecord } | { ok: false; message: string }> }).finalize
    if (finalize !== undefined) {
      const finalized = await finalize.call(transaction, unitId)
      // The tree is already committed. Finalize is post-commit bookkeeping; failing
      // it must not turn a landed merge into a failed run — the receipt is derived
      // from the unit facts at read time, so only a warning is owed.
      if (!finalized.ok) warning = 'commit landed but finalize failed: ' + finalized.message
    }
    evidenceSha256 = digestEvidence(committed.evidence)
    result = { ok: true, message: 'merged', unitId, archived: committed.evidence.sources.filter(source => source.archived).map(source => source.name), mutations: committed.evidence.mutations, ...(committed.degraded === true ? { degraded: true } : {}) }
  }
  if (!result.ok) {
    return { ok: false, message: result.message, plan: assembled.plan }
  }
  if (result.unitId === undefined) return { ok: true, plan: assembled.plan, result, warning: 'commit landed without a unitId; the receipt cannot be projected' }
  // The same projection `readCommitReceipts` derives from the unit facts: the
  // canonical run id (never the staging address), the unit's evidence digest and
  // the caller clock. Nothing is written here.
  const canonicalRunId = options.parentRunId ?? runId
  const receipt: CommitReceipt = {
    runId: canonicalRunId,
    ...(evidenceSha256 === undefined ? {} : { evidenceSha256 }),
    ...(options.validationPlan === undefined ? {} : { validationPlan: options.validationPlan }),
    unitId: result.unitId,
    target: assembled.plan.target,
    create: !assembled.plan.targetExists,
    sources: assembled.plan.sources,
    pairKey: planPairKey,
    ...(result.degraded === true ? { degraded: true } : {}),
    archived: result.archived ?? [],
    at: options.now(),
    parentRunId: canonicalRunId,
  }
  return { ok: true, plan: assembled.plan, result, receipt, ...(warning === undefined ? {} : { warning }) }
}

