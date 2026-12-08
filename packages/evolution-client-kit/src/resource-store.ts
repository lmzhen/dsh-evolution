/**
 * SYS-G13-STATS-STORE: one resource store instead of a shared promise cache plus two effect
 * derivations. The store owns the snapshot, its revision and the last failure; any number of consumers
 * read the same snapshot through `useSyncExternalStore`.
 *
 * The first `load()` reads once; every consumer that mounts afterwards reads the SAME snapshot. A
 * `refresh()` re-reads and KEEPS the previous snapshot when the read fails (the page shows the old
 * table plus `lastFailure`); only a first read that fails makes the phase `failed`.
 */
import { beginRead, readFailedKeeping, readSucceeded, type LoadableState } from './resource-state.ts'

/** The snapshot one store read returns: the five-state read plus the revision of the answer. */
export interface ResourceSnapshot<T, F = string> extends LoadableState<T, F> {
  /** Bumped for every SUCCESSFUL answer; a failed refresh does not move it. */
  readonly revision: number
}

/** One shared read for one resource. */
export interface ResourceStore<T, F = string> {
  getSnapshot(): ResourceSnapshot<T, F>
  subscribe(listener: () => void): () => void
  /** Read once per lifetime: a no-op while a read is in flight or after a settled/failed read. */
  load(): void
  /** Read again, keeping the previous snapshot when the read fails. */
  refresh(): void
}

/**
 * Build one shared resource store over a loader.
 * @param read - the loader every consumer shares.
 * @param failureOf - maps a rejection to the store's failure value.
 * @param isEmpty - whether an answer means "nothing recorded" (its own phase, never a ready empty list).
 * @returns the store.
 */
export function createResourceStore<T, F = string>(
  read: () => Promise<T>,
  failureOf: (error: unknown) => F,
  isEmpty: (data: T) => boolean = () => false,
): ResourceStore<T, F> {
  let state: ResourceSnapshot<T, F> = { phase: 'loading', refreshing: false, revision: 0 }
  let inFlight = false
  const listeners = new Set<() => void>()
  const set = (next: ResourceSnapshot<T, F>): void => {
    state = next
    for (const listener of listeners) listener()
  }
  const run = (refresh: boolean): void => {
    if (inFlight) return
    inFlight = true
    const previous = state
    const started = refresh ? beginRead(previous) : { phase: 'loading' as const, refreshing: true }
    set({ ...started, revision: previous.revision })
    const settle = (): void => { inFlight = false }
    const succeed = (data: T): void => {
      settle()
      set({ ...readSucceeded<T, F>(data, isEmpty(data)), revision: previous.revision + 1 })
    }
    const fail = (error: unknown): void => {
      settle()
      set({ ...readFailedKeeping<T, F>(previous, failureOf(error)), revision: previous.revision })
    }
    let pending: Promise<T>
    try {
      pending = read()
    } catch (error) {
      fail(error)
      return
    }
    void pending.then(succeed, fail)
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    load() {
      if (inFlight || state.phase !== 'loading') return
      run(false)
    },
    refresh() {
      run(true)
    },
  }
}
