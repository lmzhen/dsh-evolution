import type { ClientApi } from './api.ts'
import type { Failure, Result } from './errors.ts'

export type QueryTag =
  | 'overview' | 'skills' | 'skill' | 'approval' | 'merge' | 'curator'
  | 'maintenance' | 'health' | 'review' | 'memory' | 'diagnostics' | 'params'
export const DATA_TAGS: readonly QueryTag[] = ['overview', 'skills', 'skill', 'approval', 'merge', 'curator', 'maintenance', 'health', 'review', 'memory', 'diagnostics', 'params']
export type QueryStatus = 'loading' | 'ready' | 'failed'
export interface QueryHandle<T> { readonly snapshot: QuerySnapshot<T>; refresh(): void; retry(): void }
export interface QuerySnapshot<T> {
  readonly status: QueryStatus
  readonly data: T | undefined
  readonly failure: Failure | undefined
  readonly refreshFailure: Failure | undefined
  readonly refreshing: boolean
  readonly updatedAt: number | undefined
}
export interface QueryDef<P, T> {
  readonly id: string
  readonly tags: readonly QueryTag[]
  key(params: P): string
  load(api: ClientApi, params: P, signal: AbortSignal): Promise<Result<T>>
}
export const LOADING: QuerySnapshot<never> = Object.freeze({
  status: 'loading', data: undefined, failure: undefined, refreshFailure: undefined, refreshing: false, updatedAt: undefined,
})
export function defineQuery<P, T>(def: QueryDef<P, T>): QueryDef<P, T> { return def }
export interface QueryClient {
  peek<T>(key: string): QuerySnapshot<T> | undefined
  subscribe(key: string, listener: () => void): () => void
  retain<P, T>(def: QueryDef<P, T>, params: P): () => void
  refresh<P, T>(def: QueryDef<P, T>, params: P): void
  invalidate(tags: readonly QueryTag[] | 'all-data'): void
  dispose(): void
}
interface Entry {
  readonly key: string
  def: QueryDef<unknown, unknown>
  params: unknown
  snapshot: QuerySnapshot<unknown>
  observers: number
  generation: number
  controller: AbortController | undefined
  inFlight: Promise<void> | undefined
  stale: boolean
}
const LRU_MAX = 128

export function createQueryClient(deps: { readonly api: ClientApi; readonly now: () => number }): QueryClient {
  return new QueryClientImpl(deps)
}
class QueryClientImpl implements QueryClient {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private disposed = false
  private readonly deps: { readonly api: ClientApi; readonly now: () => number }
  constructor(deps: { readonly api: ClientApi; readonly now: () => number }) { this.deps = deps }
  peek<T>(key: string): QuerySnapshot<T> | undefined { return this.entries.get(key)?.snapshot as QuerySnapshot<T> | undefined }
  subscribe(key: string, listener: () => void): () => void {
    let set = this.listeners.get(key)
    if (set === undefined) { set = new Set(); this.listeners.set(key, set) }
    set.add(listener)
    return () => { set?.delete(listener); if (set?.size === 0) this.listeners.delete(key) }
  }
  private publish(entry: Entry, snapshot: QuerySnapshot<unknown>): void {
    entry.snapshot = snapshot
    for (const listener of [...(this.listeners.get(entry.key) ?? [])]) { try { listener() } catch { /* isolate */ } }
  }
  private trim(): void {
    if (this.entries.size <= LRU_MAX) return
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= LRU_MAX) break
      if (entry.observers === 0 && entry.inFlight === undefined) this.entries.delete(key)
    }
  }
  private matches(entry: Entry, tags: readonly QueryTag[] | 'all-data'): boolean {
    return tags === 'all-data' ? entry.def.tags.some((t) => DATA_TAGS.includes(t)) : entry.def.tags.some((t) => tags.includes(t))
  }
  private start(entry: Entry, mode: 'load' | 'refresh'): void {
    if (entry.inFlight !== undefined) return
    entry.stale = false
    const generation = ++entry.generation
    const controller = new AbortController()
    entry.controller = controller
    const previous = entry.snapshot
    if (mode === 'refresh' && previous.data !== undefined) this.publish(entry, { ...previous, refreshing: true, refreshFailure: undefined })
    else this.publish(entry, { status: 'loading', data: mode === 'refresh' ? previous.data : undefined, failure: undefined, refreshFailure: undefined, refreshing: false, updatedAt: previous.updatedAt })
    let load: Promise<Result<unknown>>
    try { load = entry.def.load(this.deps.api, entry.params, controller.signal) as Promise<Result<unknown>> }
    catch (error) { load = Promise.resolve({ ok: false, failure: { kind: 'network', status: 0, ...(error instanceof Error ? { message: error.message } : {}) } }) }
    const flight = Promise.resolve(load).then((result) => {
      if (generation !== entry.generation || this.entries.get(entry.key) !== entry || this.disposed) return
      if (!result.ok && result.failure.kind === 'cancelled') return
      if (result.ok) { this.publish(entry, { status: 'ready', data: result.data, failure: undefined, refreshFailure: undefined, refreshing: false, updatedAt: this.deps.now() }); return }
      this.fail(entry, result.failure)
    }).catch((error: unknown) => {
      if (generation !== entry.generation || this.entries.get(entry.key) !== entry || this.disposed) return
      this.fail(entry, { kind: 'network', status: 0, ...(error instanceof Error ? { message: error.message } : {}) })
    }).finally(() => {
      if (entry.generation === generation && entry.inFlight === flight) { entry.inFlight = undefined; entry.controller = undefined }
    })
    entry.inFlight = flight
  }
  private fail(entry: Entry, failure: Failure): void {
    const current = entry.snapshot
    if (current.data !== undefined) this.publish(entry, { ...current, status: 'ready', failure: undefined, refreshFailure: failure, refreshing: false })
    else this.publish(entry, { status: 'failed', data: undefined, failure, refreshFailure: undefined, refreshing: false, updatedAt: current.updatedAt })
  }
  retain<P, T>(def: QueryDef<P, T>, params: P): () => void {
    if (this.disposed) return () => {}
    const key = def.key(params)
    let entry = this.entries.get(key)
    if (entry === undefined) {
      entry = { key, def: def as unknown as QueryDef<unknown, unknown>, params, snapshot: LOADING, observers: 0, generation: 0, controller: undefined, inFlight: undefined, stale: false }
      this.entries.set(key, entry)
    } else { entry.def = def as unknown as QueryDef<unknown, unknown>; entry.params = params }
    entry.observers += 1
    if (entry.stale || (entry.snapshot.status === 'loading' && entry.inFlight === undefined)) this.start(entry, entry.snapshot.data !== undefined ? 'refresh' : 'load')
    let released = false
    return () => {
      if (released) return
      released = true
      const current = this.entries.get(key)
      if (current === undefined) return
      current.observers = Math.max(0, current.observers - 1)
      this.trim()
    }
  }
  refresh<P, T>(def: QueryDef<P, T>, params: P): void {
    if (this.disposed) return
    const entry = this.entries.get(def.key(params))
    if (entry === undefined) return
    entry.def = def as unknown as QueryDef<unknown, unknown>
    entry.params = params
    entry.stale = false
    this.start(entry, 'refresh')
  }
  invalidate(tags: readonly QueryTag[] | 'all-data'): void {
    if (this.disposed) return
    for (const [key, entry] of [...this.entries]) {
      if (!this.matches(entry, tags)) continue
      entry.generation += 1
      entry.controller?.abort()
      entry.controller = undefined
      entry.inFlight = undefined
      entry.stale = true
      if (entry.observers > 0) this.start(entry, entry.snapshot.data !== undefined ? 'refresh' : 'load')
      else this.entries.delete(key)
    }
  }
  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) { entry.generation += 1; entry.controller?.abort(); entry.controller = undefined; entry.inFlight = undefined; entry.stale = false }
    this.entries.clear(); this.listeners.clear()
  }
}
