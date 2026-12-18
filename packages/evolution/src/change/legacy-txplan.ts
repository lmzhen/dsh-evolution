/** Pure old TxPlan → E2 ChangeSet conversion for the G4a façade (writes/deletes; moves later). */
import type { Change, ChangeSet } from '../shared/model.ts'
import { decodeBase64Strict } from '../shared/content.ts'
import { utf8 } from '../shared/codec.ts'

export interface LegacyPlanOp {
  readonly op: 'write' | 'delete'
  readonly path: string
  readonly pathKind?: string
  readonly skillId?: string
  readonly content?: { readonly hash: string; readonly kind?: string; readonly text?: string; readonly bytesBase64?: string; readonly mode?: number }
  readonly expectedBefore?: string | null
  readonly mode?: number
}

export interface LegacyTxPlan {
  readonly kind: string
  readonly baseRevision: number
  readonly ops: readonly LegacyPlanOp[]
  readonly title: string
  readonly rationale: string
  readonly summary?: string
}

export interface PlanBlob {
  readonly blob: string
  readonly bytes: Uint8Array
}

/** Content bytes the façade must putBlob before commit, in plan op order. */
export function txPlanBlobs(plan: LegacyTxPlan): PlanBlob[] {
  const blobs: PlanBlob[] = []
  for (const op of plan.ops) {
    if (op.op !== 'write' || op.content === undefined) continue
    const bytes = op.content.text !== undefined
      ? utf8(op.content.text)
      : op.content.bytesBase64 !== undefined ? decodeBase64Strict(op.content.bytesBase64) : undefined
    if (bytes === undefined) continue
    blobs.push({ blob: op.content.hash, bytes })
  }
  return blobs
}

/** Convert write/delete ops to E2 changes; expectedBefore/CAS stays a façade pre-check. */
export function txPlanToChangeSet(plan: LegacyTxPlan): ChangeSet {
  const changes: Change[] = plan.ops.map((op): Change => op.op === 'write'
    ? { op: 'put', path: op.path, blob: op.content?.hash ?? '' }
    : { op: 'delete', path: op.path })
  return {
    base: plan.baseRevision,
    intent: plan.kind,
    changes,
    summary: plan.summary ?? plan.title,
    reason: plan.rationale,
  }
}
