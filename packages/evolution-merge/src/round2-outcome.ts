/**
 * Shared round2 outcome recorder for approve and resume: one place decides whether the
 * row is dropped (commit landed) or kept in fuse with a failure. No report/registry logic.
 */
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { MergeFailure, MergeReportPair, MergeRow } from './contracts.ts'
import { pairLedger } from './domain/pair-ledger.ts'
import { dropStage } from './domain/stage-aggregate.ts'
import { applyFailureOutcome } from './failure-outcome.ts'
import type { ScanRound2Outcome } from './scan-run.ts'

export interface Round2Record {
  readonly pair: MergeReportPair
  readonly merged: boolean
  readonly finalize?: () => Promise<void>
}

export async function recordRound2Outcome(
  io: EvolutionIoLike,
  home: string,
  now: () => number,
  row: MergeRow,
  outcome: ScanRound2Outcome,
  deferProjection = false,
  fence?: { run<T>(body: () => Promise<T>): Promise<T> },
): Promise<Round2Record> {
  void now
  const reportExtra: Partial<MergeReportPair> = {
    ...(outcome.manifestFiles === undefined ? {} : { manifestFiles: outcome.manifestFiles }),
    ...(outcome.criteria === undefined ? {} : { criteria: outcome.criteria }),
    ...(outcome.validationIssues === undefined ? {} : { validation: { issues: outcome.validationIssues } }),
  }
  const pair = (outcomeName: MergeReportPair['outcome'], extra: Partial<MergeReportPair> = {}, withDecision = true): MergeReportPair => ({
    id: row.id, pairKey: row.pairKey, a: row.a, b: row.b, queue: row.queue,
    ...(withDecision && row.decision !== undefined ? { decision: row.decision } : {}),
    outcome: outcomeName, archived: [], ...extra,
  })
  if (outcome.kind === 'merged') {
    const unitRef = { unitId: outcome.unitId ?? 'unknown', evidenceSha256: outcome.evidenceSha256 ?? 'unknown' }
    const finalize = async (): Promise<void> => {
      const removed = await pairLedger(io, home, fence).transact(tx => {
        const current = tx.rows().find(item => item.id === row.id)
        return current === undefined ? { ok: false as const, code: 'row-not-found' as const, message: 'row not found' } : tx.remove(row.id, 'committed', unitRef, current.version)
      })
      if (!removed.ok) throw new Error('row changed before commit record: ' + row.id)
      await dropStage(io, home, row.id)
    }
    if (deferProjection) return { merged: true, finalize, pair: pair('merged', { ...(outcome.lengths === undefined ? {} : { lengths: outcome.lengths }), ...(outcome.unitId === undefined ? {} : { unitId: outcome.unitId }), ...(outcome.target === undefined ? {} : { target: outcome.target }), ...reportExtra }) }
    await finalize()
    return {
      merged: true,
      pair: pair('merged', {
        ...(outcome.archived === undefined ? {} : { archived: outcome.archived }),
        ...(outcome.lengths === undefined ? {} : { lengths: outcome.lengths }),
        ...reportExtra,
        ...(outcome.unitId === undefined ? {} : { unitId: outcome.unitId }),
        ...(outcome.target === undefined ? {} : { target: outcome.target }),
        ...(outcome.validationPlan === undefined ? {} : { validationPlan: outcome.validationPlan }),
      }),
    }
  }
  const failure: MergeFailure = outcome.failure ?? { stage: 'author', code: 'merge-failed', message: 'round2 failed', retryable: true, retryFrom: 'agent2' }
  const result = await applyFailureOutcome(io, home, row, failure, fence)
  if (result.route === 'record' && result.recordedRow === undefined) {
    return { merged: false, pair: pair('failed', { failure: { ...failure, code: 'row-changed', message: 'row changed before failure record' }, ...reportExtra }, false) }
  }
  return { merged: false, pair: pair('failed', { failure: result.failure, ...reportExtra }, result.route !== 'remove') }
}