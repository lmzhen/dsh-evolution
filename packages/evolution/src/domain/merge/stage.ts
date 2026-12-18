/**
 * In-memory merge authoring stage + child-scoped registry (10 §6.5-6.6, DCR-G3-2).
 *
 * 1.0 keeps no persistent staging tree or pair ledger: the stage is lightweight authoring metadata
 * over read-only DB snapshots held in the authoring inputs. Once the authoring result is turned into a `TxPlan` the stage is discarded; a crash loses only the
 * in-flight authoring, which can be re-run. The final merged bytes are returned through the
 * merge.author Job output schema.
 */
import { pairKey, rowIdOf } from '../../diagnosis/merge-scan.ts'
import type { MergeAuthoringInputs } from './authoring.ts'

export interface MergeStageData {
  readonly runId: string
  readonly pairKey: string
  readonly rowId: string
  readonly pair: { a: string; b: string }
  readonly target: string
  readonly mode: 'merge-into-existing' | 'create-umbrella'
  readonly targetExisted: boolean
}

/** Build the in-memory stage from collected authoring inputs (read-only snapshots). */
export function createMergeStage(inputs: MergeAuthoringInputs, runId: string): MergeStageData {
  const key = pairKey(inputs.pair.a, inputs.pair.b)
  return {
    runId,
    pairKey: key,
    rowId: rowIdOf(key),
    pair: { a: inputs.pair.a, b: inputs.pair.b },
    target: inputs.target.name,
    mode: inputs.target.mode,
    targetExisted: inputs.target.exists,
  }
}
