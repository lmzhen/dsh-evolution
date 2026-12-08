/**
 * Pending approval actions. The row lookup and transition happen in one PairLedger transaction,
 * so two clients approving the same row cannot both win.
 */
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { MergeRow } from './contracts.ts'
import { legacyViewOf } from './domain/row-v4.ts'
import { pairLedger } from './domain/pair-ledger.ts'

export type PendingActionResult =
  | { readonly ok: true; readonly row: MergeRow }
  | { readonly ok: false; readonly reason: 'not-found' | 'not-pending' | 'invalid' | 'expired'; readonly message: string; readonly row?: MergeRow }

async function act(io: EvolutionIoLike, home: string, now: () => number, id: string, type: 'approve' | 'reject', fence?: { run<T>(body: () => Promise<T>): Promise<T> }): Promise<PendingActionResult> {
  void now
  return await pairLedger(io, home, fence).transact<PendingActionResult>(tx => {
    const row = tx.rows().find(item => item.id === id)
    if (row === undefined) return { ok: false, reason: 'not-found', message: 'pending row not found: ' + id }
    if (row.state !== 'pending') return { ok: false, reason: 'not-pending', message: 'row is not pending: ' + row.state, row: legacyViewOf(row) }
    // Expired pending rows are read-only until discarded or re-paired; approve/reject would
    // resurrect a target/source decision that reconcile already invalidated.
    if (row.expired !== undefined) return { ok: false, reason: 'expired', message: 'pending row expired (' + row.expired + '): only discard or re-pair', row: legacyViewOf(row) }
    const event = type === 'approve'
      ? { type: 'approved' as const, runId: row.runId ?? 'approve:' + id }
      : { type: 'skipped' as const, reason: 'rejected', origin: 'human' as const }
    const moved = tx.transition(id, event, row.version)
    if (!moved.ok) return { ok: false, reason: 'invalid', message: moved.message }
    if (moved.row === null) return { ok: false, reason: 'invalid', message: 'transition produced no row' }
    return { ok: true, row: legacyViewOf(moved.row) }
  })
}

export async function approvePending(io: EvolutionIoLike, home: string, now: () => number, id: string, fence?: { run<T>(body: () => Promise<T>): Promise<T> }): Promise<PendingActionResult> {
  return await act(io, home, now, id, 'approve', fence)
}

export async function rejectPending(io: EvolutionIoLike, home: string, now: () => number, id: string, fence?: { run<T>(body: () => Promise<T>): Promise<T> }): Promise<PendingActionResult> {
  return await act(io, home, now, id, 'reject', fence)
}
