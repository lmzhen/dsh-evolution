/**
 * One query cache for the whole workbench (10 §6.10): server data keyed by `op + params`, one
 * resource state per key. Pure store (no React, no fetch) so it is testable; views subscribe with
 * `useResource` in the UI layer.
 *
 * Rules that matter (UI-02/UI-03/E7):
 * - every failed read keeps `failure` and can be retried (`reload`), a first-read failure is never
 *   a dead end;
 * - a refresh keeps the readable data and records `lastFailure` instead of blanking the page;
 * - a stale answer (a newer load started, or the cache was invalidated meanwhile) never overwrites
 *   the newer state;
 * - `invalidate` drops cached keys and bumps `epoch`, so mounted views read again after a write.
 */
import type { Failure, Result } from './errors.ts'

export type ResourcePhase = 'idle' | 'loading' | 'ready' | 'failed'

/** Cached resource state for one query key. */
export interface Resource<T = unknown> {
  readonly phase: ResourcePhase
  readonly data?: T
  /** Set when a read failed and there is no data to show. */
  readonly failure?: Failure
  /** Set when a refresh failed; `data` (when present) stays on screen. */
  readonly lastFailure?: Failure
  readonly refreshing?: boolean
  readonly rev?: number
  readonly loadedAt?: number
}

/** Immutable store snapshot; `epoch` changes on every invalidation. */
export interface StoreState {
  readonly resources: Readonly<Record<string, Resource>>
  readonly epoch: number
}

export interface ResourceStore {
  getState(): StoreState
  subscribe(listener: () => void): () => void
  /** Subscribe only to one resource key; unrelated resource updates and invalidations do not notify. */
  subscribeKey(key: string, listener: () => void): () => void
  /** First load for a key; a no-op once the key has any state or a load in flight. */
  ensure<T>(key: string, load: () => Promise<Result<T>>): void
  /** Read again; keeps existing data visible while refreshing, shows a loading state when there is none. */
  reload<T>(key: string, load: () => Promise<Result<T>>): void
  /** Drop cached keys matching the prefixes (or everything), cancel in-flight answers and bump the epoch. */
  invalidate(prefixes?: readonly string[]): void
  /** Read one resource without subscribing. */
  resource<T = unknown>(key: string): Resource<T> | undefined
}

/** Turn an unexpected thrown value into a failure (loads normally return `Result`; this is the safety net). */
function thrownFailure(error: unknown): Failure {
  return { kind: 'server', status: 0, message: error instanceof Error ? error.message : String(error) }
}

export function createResourceStore(): ResourceStore {
  let state: StoreState = { resources: {}, epoch: 0 }
  const listeners = new Set<() => void>()
  const keyListeners = new Map<string, Set<() => void>>()
  const tickets = new Map<string, number>()

  const emit = (next: StoreState, changedKeys?: readonly string[]): void => {
    state = next
    for (const listener of listeners) listener()
    const keys = changedKeys ?? [...keyListeners.keys()]
    for (const key of keys) for (const listener of keyListeners.get(key) ?? []) listener()
  }
  const setResource = (key: string, resource: Resource): void => {
    emit({ ...state, resources: { ...state.resources, [key]: resource } }, [key])
  }
  const bumpTicket = (key: string): number => {
    const next = (tickets.get(key) ?? 0) + 1
    tickets.set(key, next)
    return next
  }

  const run = <T>(key: string, load: () => Promise<Result<T>>, mode: 'ensure' | 'reload'): void => {
    const ticket = bumpTicket(key)
    const current = state.resources[key] as Resource<T> | undefined
    if (mode === 'reload' && current?.data !== undefined) {
      setResource(key, { ...current, refreshing: true })
    } else {
      setResource(key, { phase: 'loading' })
    }
    let pending: Promise<Result<T>>
    try {
      pending = load()
    } catch (error) {
      pending = Promise.resolve({ ok: false, failure: thrownFailure(error) })
    }
    void pending.then(result => {
      // A newer load for the same key, or an invalidation, supersedes this answer.
      if (tickets.get(key) !== ticket) return
      const before = state.resources[key] as Resource<T> | undefined
      if (result.ok) {
        setResource(key, { phase: 'ready', data: result.data, ...(result.rev === undefined ? {} : { rev: result.rev }), loadedAt: Date.now() })
        return
      }
      if (before?.data !== undefined) {
        setResource(key, { phase: 'ready', data: before.data, refreshing: false, lastFailure: result.failure, ...(before.rev === undefined ? {} : { rev: before.rev }), ...(before.loadedAt === undefined ? {} : { loadedAt: before.loadedAt }) })
      } else {
        setResource(key, { phase: 'failed', failure: result.failure })
      }
    }).catch((error: unknown) => {
      if (tickets.get(key) !== ticket) return
      setResource(key, { phase: 'failed', failure: thrownFailure(error) })
    })
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    subscribeKey(key, listener) {
      let set = keyListeners.get(key)
      if (set === undefined) { set = new Set(); keyListeners.set(key, set) }
      set.add(listener)
      return () => { set.delete(listener); if (set.size === 0) keyListeners.delete(key) }
    },
    ensure(key, load) {
      if (state.resources[key] !== undefined) return
      run(key, load, 'ensure')
    },
    reload(key, load) {
      run(key, load, 'reload')
    },
    invalidate(prefixes) {
      const matches = (key: string): boolean => prefixes === undefined || prefixes.some(prefix => key === prefix || key.startsWith(prefix + ':') || key.startsWith(prefix))
      const next: Record<string, Resource> = {}
      const changed: string[] = []
      for (const [key, resource] of Object.entries(state.resources)) {
        if (matches(key)) { bumpTicket(key); changed.push(key) }
        else next[key] = resource
      }
      // In-flight loads for keys not yet in the cache must not land after a full invalidation either.
      if (prefixes === undefined) {
        for (const key of [...tickets.keys()]) bumpTicket(key)
      }
      emit({ resources: next, epoch: state.epoch + 1 }, changed)
    },
    resource<T = unknown>(key: string): Resource<T> | undefined {
      return state.resources[key] as Resource<T> | undefined
    },
  }
}
