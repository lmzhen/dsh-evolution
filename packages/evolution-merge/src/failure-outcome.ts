/**
 * P1-04: the ONE executor for the five failure-route actions. scan-run and
 * round2-outcome spelled the same transition/remove/dropStage sequence twice;
 * only the report-pair assembly differs and stays at each caller.
 */
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { MergeFailure, MergeRow } from './contracts.ts'
import { failureRouteOf } from './domain/failure-route.ts'
import { pairLedger } from './domain/pair-ledger.ts'
import { legacyViewOf } from './domain/row-v4.ts'
import { dropStage } from './domain/stage-aggregate.ts'

export interface FailureOutcome {
  /** The route the failure took (callers use it to pick report extras). */
  readonly route: 'skip-limit' | 'terminal' | 'remove' | 'report-only' | 'record'
  /** The failure the report carries AFTER the route's code rewrite. */
  readonly failure: MergeFailure
  /** Present only for the 'record' route when the row survived the transition. */
  readonly recordedRow?: MergeRow
}

export async function applyFailureOutcome(
  io: EvolutionIoLike,
  home: string,
  row: { readonly id: string; readonly stagingRef?: string | undefined },
  failure: MergeFailure,
  fence?: { run<T>(body: () => Promise<T>): Promise<T> },
): Promise<FailureOutcome> {
  const route = failureRouteOf(failure.code)
  if (route.kind === 'skip-limit') {
    const skipped = await pairLedger(io, home, fence).transact(tx => {
      const current = tx.rows().find(item => item.id === row.id)
      return current === undefined ? false : tx.transition(row.id, { type: 'skipped', reason: 'merge-over-limit', origin: 'system', skipSource: 'system' }, current.version).ok
    })
    if (skipped) await dropStage(io, home, row.id)
    return { route: 'skip-limit', failure }
  }
  if (route.kind === 'terminal') {
    const terminalFailure = { ...failure, code: route.code, retryable: false, retryFrom: 'none' as const }
    await pairLedger(io, home, fence).transact(tx => {
      const current = tx.rows().find(item => item.id === row.id)
      if (current === undefined) return false
      return tx.transition(row.id, { type: 'failed', failure: terminalFailure }, current.version).ok
    })
    await dropStage(io, home, row.id)
    return { route: 'terminal', failure: terminalFailure }
  }
  if (route.kind === 'remove') {
    const removedFailure = { ...failure, code: route.code, retryable: false, retryFrom: 'none' as const }
    const dropped = await pairLedger(io, home, fence).transact(tx => {
      const current = tx.rows().find(item => item.id === row.id)
      return current === undefined ? false : tx.remove(row.id, 'superseded', undefined, current.version).ok
    })
    if (dropped) await dropStage(io, home, row.id, row.stagingRef)
    return { route: 'remove', failure: removedFailure }
  }
  if (route.kind === 'report-only') {
    const dropped = await pairLedger(io, home, fence).transact(tx => {
      const current = tx.rows().find(item => item.id === row.id)
      return current === undefined ? false : tx.remove(row.id, 'superseded', undefined, current.version).ok
    })
    if (dropped) await dropStage(io, home, row.id, row.stagingRef)
    return { route: 'report-only', failure }
  }
  const recordedRow = await pairLedger(io, home, fence).transact(tx => {
    const current = tx.rows().find(item => item.id === row.id)
    if (current === undefined) return null
    const moved = tx.transition(row.id, { type: 'failed', failure }, current.version)
    return moved.ok && moved.row !== null ? legacyViewOf(moved.row) : null
  })
  return recordedRow === null ? { route: 'record', failure } : { route: 'record', failure, recordedRow }
}
