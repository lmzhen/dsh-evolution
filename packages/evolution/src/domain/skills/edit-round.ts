/**
 * Ambient edit-round context for in-process runs (aux review).
 *
 * Bound narrowly around `ReviewService.#executeAux`; any `skill_manage` write in
 * the aux tool loop picks it up (ALS-first) even when the parent session advances
 * turns or a foreground call reuses the same model-generated callId. Notice
 * delivery/follow-up happens outside this scope, so the ambient store never leaks
 * into the parent's next turn.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { EditRoundContext } from '../../shared/contract.ts'

const EDIT_ROUND = new AsyncLocalStorage<EditRoundContext>()

export function runWithEditRound<T>(context: EditRoundContext, run: () => Promise<T>): Promise<T> {
  return EDIT_ROUND.run({ ...context }, run)
}

export function currentEditRound(): EditRoundContext | undefined {
  return EDIT_ROUND.getStore()
}
