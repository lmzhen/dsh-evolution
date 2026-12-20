/**
 * React glue over the pure store: subscribe to a resource, run one command with busy/notice
 * state, and follow the platform's configForms seat. No business logic lives here.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { failureLine, type Failure, type Result } from '../errors.ts'
import type { Lang } from '../i18n/rows.ts'
import type { Notice, ViewFace } from '../context.ts'
import type { Resource, ResourceStore, StoreState } from '../store.ts'

/** Subscribe to the whole store snapshot (the shell uses it for `epoch`). */
export function useStoreState(store: ResourceStore): StoreState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState)
}

export function useStoreEpoch(store: ResourceStore): number {
  return useSyncExternalStore(store.subscribe, () => store.getState().epoch, () => store.getState().epoch)
}

export interface ResourceHandle<T> {
  readonly resource: Resource<T> | undefined
  /** Retry a failed read (keeps existing data while refreshing when there is some). */
  retry(): void
  /** Refresh an already-loaded resource. */
  refresh(): void
}

/**
 * Read one query resource: first load on mount (or after an invalidation bump), reload on retry.
 * The loader is read through a ref so changing closures never re-trigger a read; only the key and
 * the store epoch do.
 */
export function useResource<T>(store: ResourceStore, key: string, load: () => Promise<Result<T>>): ResourceHandle<T> {
  const fetcher = useRef(load)
  fetcher.current = load
  const resource = useSyncExternalStore(cb => store.subscribeKey(key, cb), () => store.resource<T>(key), () => store.resource<T>(key))
  const missing = resource === undefined
  useEffect(() => {
    store.ensure(key, () => fetcher.current())
  }, [store, key, missing])
  return {
    resource,
    retry: () => { store.reload(key, () => fetcher.current()) },
    refresh: () => { store.reload(key, () => fetcher.current()) },
  }
}

export interface ActionController {
  readonly busy: string | null
  readonly notice: Notice | null
  setNotice(notice: Notice | null): void
  /** Run one command; a failed envelope becomes a localized error notice; returns the data on success. */
  run<T>(key: string, execute: () => Promise<Result<T>>, onSuccess?: (data: T) => Promise<void> | void, onFailure?: (failure: Failure) => void): Promise<T | undefined>
}

/** Busy/notice state for the buttons of one view. */
export function useAction(lang: Lang): ActionController {
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const run = <T,>(key: string, execute: () => Promise<Result<T>>, onSuccess?: (data: T) => Promise<void> | void, onFailure?: (failure: Failure) => void): Promise<T | undefined> => {
    const perform = async (): Promise<T | undefined> => {
      setBusy(key)
      setNotice(null)
      try {
        const result = await execute()
        if (!result.ok) {
          setNotice({ tone: 'error', text: failureLine(lang, result.failure, 'action') })
          onFailure?.(result.failure)
          return undefined
        }
        await onSuccess?.(result.data)
        return result.data
      } finally {
        setBusy(null)
      }
    }
    const next = queue.current.then(perform, perform)
    queue.current = next.then(() => undefined, () => undefined)
    return next
  }
  return { busy, notice, setNotice, run }
}

/** Follow the configForms seat: re-render when it appears, is replaced, or goes away. */
export function useSeat(face: Pick<ViewFace, 'seat' | 'subscribeSeat'>): ViewFace['seat'] {
  const [, bump] = useState(0)
  useEffect(() => face.subscribeSeat(() => { bump(n => n + 1) }), [face])
  return face.seat
}

/** Re-render on platform locale changes (the page reads the active language per render). */
export function useLocaleTick(subscribeLocale: (listener: () => void) => () => void, enabled: boolean = true): void {
  const [, bump] = useState(0)
  useEffect(() => {
    if (!enabled) return
    return subscribeLocale(() => { bump(n => n + 1) })
  }, [subscribeLocale, enabled])
}

/** Two-step confirm state for destructive buttons (approve under ask mode, revert, suppress). */
export interface ArmedState {
  readonly armed: string | null
  arm(id: string): void
  disarm(): void
  isArmed(id: string): boolean
}

export function useArmed(): ArmedState {
  const [armed, setArmed] = useState<string | null>(null)
  return {
    armed,
    arm: (id: string) => { setArmed(id) },
    disarm: () => { setArmed(null) },
    isArmed: (id: string) => armed === id,
  }
}
