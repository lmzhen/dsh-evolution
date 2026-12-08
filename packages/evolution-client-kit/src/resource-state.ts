/**
 * SYS-G13-STATES: the ONE five-state base every client read state machine uses.
 *
 * `loading`/`ready`/`empty`/`failed`/`blocked` are the phases; `refreshing` is a modifier that keeps
 * the previous `data` on screen while a background read is in flight, and `lastFailure` remembers why
 * that background read failed (the old table stays, but it is not claimed to be fresh). `failure` is
 * only set when the CURRENT phase is `failed`/`blocked`.
 *
 * The transitions here are the family's transition table: each machine picks the transition its
 * documented policy names, so behaviour is visible instead of being re-encoded at every call site.
 */

/** The five phases one read can be in. `blocked` is a global refusal and outranks every other phase. */
export type LoadPhase = 'loading' | 'ready' | 'empty' | 'failed' | 'blocked'

/** One five-state read: the phase, its data, the failure that produced it, and the refresh modifier. */
export interface LoadableState<T, F = string> {
  readonly phase: LoadPhase
  readonly data?: T | undefined
  /** Why the current phase is `failed` or `blocked`; absent otherwise. */
  readonly failure?: F | undefined
  /** Why the last background refresh failed while `data` stayed readable; absent otherwise. */
  readonly lastFailure?: F | undefined
  /** A read is in flight; `data` (when present) is the previous answer and must stay on screen. */
  readonly refreshing: boolean
}

/**
 * The state a resource mounts in.
 * @returns loading, with no data and no read in flight yet.
 */
export function initialLoadable<T, F = string>(): LoadableState<T, F> {
  return { phase: 'loading', refreshing: false }
}

/**
 * Whether a state carries a readable answer (a first read, or the previous one while refreshing).
 * @param state - the state to inspect.
 * @returns true for `ready`/`empty`.
 */
export function hasData<T, F>(state: LoadableState<T, F>): boolean {
  return state.phase === 'ready' || state.phase === 'empty'
}

/**
 * Start a read. With data on screen this is a REFRESH: the data stays and `refreshing` says so.
 * @param state - the state before the read.
 * @returns the reading state.
 */
export function beginRead<T, F>(state: LoadableState<T, F>): LoadableState<T, F> {
  if (!hasData(state)) return { phase: 'loading', refreshing: true }
  return { ...state, refreshing: true, lastFailure: undefined }
}

/**
 * A read answered. An empty answer is its OWN phase, never a ready phase with no rows (E7).
 * @param data - the answer.
 * @param empty - whether the answer means "nothing recorded".
 * @returns the settled state.
 */
export function readSucceeded<T, F>(data: T, empty = false): LoadableState<T, F> {
  return { phase: empty ? 'empty' : 'ready', data, refreshing: false }
}

/**
 * A read failed with nothing readable behind it.
 * @param failure - the classified failure (or the reader-facing sentence).
 * @returns the failed state.
 */
export function readFailed<T, F>(failure: F): LoadableState<T, F> {
  return { phase: 'failed', failure, refreshing: false }
}

/**
 * A read failed while the previous answer is still readable: keep it and remember the failure.
 * Without a previous answer this is `readFailed`.
 * @param state - the state the read started from.
 * @param failure - the classified failure.
 * @returns the state to render.
 */
export function readFailedKeeping<T, F>(state: LoadableState<T, F>, failure: F): LoadableState<T, F> {
  return hasData(state) ? { ...state, refreshing: false, lastFailure: failure } : readFailed(failure)
}

/**
 * A read was refused by the host in a way that blocks the whole surface (merge readiness).
 * @param failure - the blocking failure.
 * @returns the blocked state; no data survives it.
 */
export function readBlocked<T, F>(failure: F): LoadableState<T, F> {
  return { phase: 'blocked', failure, refreshing: false }
}
