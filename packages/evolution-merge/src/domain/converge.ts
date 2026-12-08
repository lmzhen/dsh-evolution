/**
 * SYS-G8-CONVERGE (P1-14): the ONE state-convergence body.
 *
 * Startup used to inline the sequence `readV4Readiness -> cleanupStage ->
 * pending?cards:[] -> liveInputsOf -> reconcileMergeState`, and the reconcile
 * command re-implemented the middle/last steps with its own guard order. Both
 * callers now run this function:
 *
 * 1. read the schema4 readiness ONCE and hand it to both stage cleanup and
 *    reconcile (reconcile used to re-read the same state file);
 * 2. run stage cleanup against that same snapshot;
 * 3. resolve the live library through {@link liveInputsOf} — the single
 *    empty/unreadable-library guard — and reconcile the rows.
 *
 * The NFR-05 startup ORDER (runs.load/recovery before convergence) stays in the
 * caller: this function is the state half only. The two callers differ in one
 * declared way: the command path also sweeps rows whose sources left the live
 * library (`sweepSources`), while startup stays conservative.
 */
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { SkillCard } from '../skill-card.ts'
import { liveInputsOf } from './live-facts.ts'
import { cleanupStage, type StageCleanupResult } from './stage-aggregate.ts'
import { readV4Readiness, type V4Readiness } from './schema4.ts'
import { reconcileMergeState, type ReconcileReport } from './reconcile.ts'

export interface ConvergeMergeStateOptions {
  readonly io: EvolutionIoLike
  readonly home: string
  readonly now: () => number
  /** Skipped-row TTL for reconcile (`mergeSkippedTtlDays`). */
  readonly ttlDays: number
  /** Live library read; the caller owns the read failure policy. */
  readonly cards: () => Promise<readonly SkillCard[] | undefined>
  /** Command-only arm: also remove rows whose sources left the live library. */
  readonly sweepSources?: boolean
}

export type ConvergeMergeStateResult =
  | { readonly ok: false; readonly readiness: Extract<V4Readiness, { ok: false }> }
  | {
    readonly ok: true
    readonly readiness: Extract<V4Readiness, { ok: true }>
    readonly cleanup: StageCleanupResult
    readonly reconcile: ReconcileReport
  }

/** Converge the merge row/stage layer once. A blocked state converges nothing. */
export async function convergeMergeState(options: ConvergeMergeStateOptions): Promise<ConvergeMergeStateResult> {
  const readiness = await readV4Readiness(options.io, options.home)
  if (!readiness.ok) return { ok: false, readiness }
  const now = options.now()
  // Stage cleanup and reconcile consume the SAME readiness snapshot: the old
  // startup read it once for cleanup while reconcile read the file again.
  const cleanup = await cleanupStage(options.io, options.home, now, new Map(readiness.state.rows.map(row => [row.id, { state: row.state }] as const)))
  // SYS-G8-CONVERGE: the ONE library guard. `liveInputsOf` withholds every
  // source-gone authorization for an empty/unreadable list, so no caller may
  // derive `managed`/`live` itself.
  const needsLibrary = options.sweepSources === true || readiness.state.rows.some(row => row.state === 'pending')
  const inputs = needsLibrary ? liveInputsOf(await options.cards().catch(() => undefined)) : {}
  const reconcile = await reconcileMergeState({
    io: options.io,
    home: options.home,
    now: options.now,
    ttlDays: options.ttlDays,
    readiness,
    ...(inputs.live === undefined ? {} : { live: inputs.live }),
    ...(options.sweepSources === true && inputs.managed !== undefined ? { managed: inputs.managed } : {}),
  })
  return { ok: true, readiness, cleanup, reconcile }
}
