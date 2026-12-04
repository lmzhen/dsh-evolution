/**
 * The ONE pending-expiry writer (M2-11/M3-05).
 *
 * Reconcile and the approve precheck both converge a pending row; they must use
 * the same transition and the same result handling. Reconcile already holds a
 * transaction, so it calls {@link expirePendingInTx}; the command path calls
 * {@link expirePendingRow}, which opens one.
 */
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { pairLedger } from './pair-ledger.ts'
import type { V4RowTx } from './schema4.ts'

type Fence = { run<T>(body: () => Promise<T>): Promise<T> }

/** Mark one pending row expired inside an existing ledger transaction. */
export function expirePendingInTx(tx: V4RowTx, rowId: string, kind: 'target-taken' | 'source-changed'): boolean {
  const current = tx.rows().find(item => item.id === rowId)
  if (current === undefined) return false
  return tx.transition(rowId, { type: 'expired', kind }, current.version).ok
}

/** Mark one pending row expired in its own ledger transaction. */
export async function expirePendingRow(
  io: EvolutionIoLike,
  home: string,
  rowId: string,
  kind: 'target-taken' | 'source-changed',
  fence?: Fence | undefined,
): Promise<boolean> {
  return await pairLedger(io, home, fence).transact(tx => expirePendingInTx(tx, rowId, kind))
}
