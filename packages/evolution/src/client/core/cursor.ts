import type { ClientApi } from './api.ts'
import type { MergeRow, MergeRowsData } from '../../shared/contract.ts'
import type { Failure, Result } from './errors.ts'
import type { QueryTag } from './query.ts'

/** R15-03: MergeQueue is a core type; workbench/ui-state.ts imports/re-exports it. */
export type MergeQueue = 'verify' | 'pending' | 'fuse' | 'skipped'
export interface CursorPage<T> { readonly rows: readonly T[]; readonly nextCursor: string | null; readonly readAt?: number }
export interface CursorQueryDef<P, T> {
  readonly id: string
  readonly tags: readonly QueryTag[]
  key(params: P): string
  load(api: ClientApi, params: P, signal: AbortSignal): Promise<Result<CursorPage<T>>>
  next(api: ClientApi, params: P, cursor: string, signal: AbortSignal): Promise<Result<CursorPage<T>>>
}
export interface CursorSnapshot<T> {
  readonly pages: readonly CursorPage<T>[]
  readonly rows: readonly T[]
  readonly nextCursor: string | null
  readonly loading: boolean
  readonly loadingMore: boolean
  readonly refreshing: boolean
  readonly failure: Failure | undefined
  readonly refreshFailure: Failure | undefined
  readonly moreFailure: Failure | undefined
  readonly updatedAt: number | undefined
}
export interface CursorCache {
  peek<T>(key: string): CursorSnapshot<T> | undefined
  subscribe(key: string, listener: () => void): () => void
  retain<P, T>(def: CursorQueryDef<P, T>, params: P): () => void
  refresh<P, T>(def: CursorQueryDef<P, T>, params: P): void
  loadMore<P, T>(def: CursorQueryDef<P, T>, params: P): void
  invalidate(tags: readonly QueryTag[] | 'all-data'): void
  dispose(): void
}
export interface CursorHandle<T> {
  readonly snapshot: CursorSnapshot<T>
  refresh(): void
  retry(): void
  loadMore(): void
  retryMore(): void
}
export const EMPTY_CURSOR: CursorSnapshot<never> = { pages: [], rows: [], nextCursor: null, loading: true, loadingMore: false, refreshing: false, failure: undefined, refreshFailure: undefined, moreFailure: undefined, updatedAt: undefined }

export function mapRowsResult(result: Result<MergeRowsData>): Result<CursorPage<MergeRow>> {
  if (!result.ok) return result
  return { ok: true, data: { rows: result.data.rows, nextCursor: result.data.nextCursor, readAt: result.data.readAt } }
}
const rowKey = (row: unknown, fallback: string): string => {
  if (typeof row === 'object' && row !== null && 'id' in row) {
    const id = (row as { id?: unknown }).id
    if (typeof id === 'string' || typeof id === 'number') return String(id)
  }
  return fallback
}
const mergePages = <T,>(pages: readonly CursorPage<T>[]): T[] => {
  const rows: T[] = []; const seen = new Set<string>()
  pages.forEach((page, pageIndex) => {
    page.rows.forEach((row, index) => {
      const key = rowKey(row, `${pageIndex}:${index}`)
      if (seen.has(key)) return
      seen.add(key); rows.push(row)
    })
  })
  return rows
}
export const mergeRowsDef: CursorQueryDef<{ readonly queue: MergeQueue; readonly expired: boolean }, MergeRow> = {
  id: 'merge.rows', tags: ['merge'],
  key: (p) => 'merge.rows:' + p.queue + ':' + String(p.expired),
  load: (api, p, signal) => api.query('merge.rows', { queue: p.queue, expired: p.expired }, { signal }).then((r) => mapRowsResult(r)),
  next: (api, p, cursor, signal) => api.query('merge.rows', { queue: p.queue, expired: p.expired, cursor }, { signal }).then((r) => mapRowsResult(r)),
}
interface Entry {
  readonly key: string
  def: CursorQueryDef<unknown, unknown>
  params: unknown
  snapshot: CursorSnapshot<unknown>
  observers: number
  generation: number
  controller: AbortController | undefined
  flight: Promise<void> | undefined
}
const LRU_MAX = 128

export function createCursorCache(deps: { readonly api: ClientApi; readonly now: () => number }): CursorCache {
  return new CursorCacheImpl(deps)
}
class CursorCacheImpl implements CursorCache {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private disposed = false
  private readonly deps: { readonly api: ClientApi; readonly now: () => number }
  constructor(deps: { readonly api: ClientApi; readonly now: () => number }) { this.deps = deps }
  peek<T>(key: string): CursorSnapshot<T> | undefined { return this.entries.get(key)?.snapshot as CursorSnapshot<T> | undefined }
  subscribe(key: string, listener: () => void): () => void {
    let set = this.listeners.get(key)
    if (set === undefined) { set = new Set(); this.listeners.set(key, set) }
    set.add(listener)
    return () => { set?.delete(listener); if (set?.size === 0) this.listeners.delete(key) }
  }
  private publish(entry: Entry, snapshot: CursorSnapshot<unknown>): void {
    entry.snapshot = snapshot
    for (const listener of [...(this.listeners.get(entry.key) ?? [])]) { try { listener() } catch { /* isolate */ } }
  }
  private trim(): void {
    if (this.entries.size <= LRU_MAX) return
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= LRU_MAX) break
      if (entry.observers === 0 && entry.flight === undefined) this.entries.delete(key)
    }
  }
  private matches(entry: Entry, tags: readonly QueryTag[] | 'all-data'): boolean {
    return tags === 'all-data' ? entry.def.tags.some((t) => ['overview', 'skills', 'skill', 'approval', 'merge', 'curator', 'maintenance', 'health', 'review', 'memory', 'diagnostics', 'params'].includes(t)) : entry.def.tags.some((t) => tags.includes(t))
  }
  private failFirst(entry: Entry, failure: Failure): void {
    const current = entry.snapshot
    if (current.pages.length > 0) this.publish(entry, { ...current, loading: false, refreshing: false, refreshFailure: failure })
    else this.publish(entry, { ...current, loading: false, refreshing: false, failure, refreshFailure: undefined })
  }
  private startFirst(entry: Entry): void {
    entry.generation += 1
    entry.controller?.abort()
    const generation = entry.generation
    const controller = new AbortController()
    entry.controller = controller
    const previous = entry.snapshot
    const hasPages = previous.pages.length > 0
    this.publish(entry, { ...previous, loading: !hasPages, refreshing: hasPages, loadingMore: false, moreFailure: undefined, refreshFailure: undefined, failure: hasPages ? previous.failure : undefined })
    let load: Promise<Result<CursorPage<unknown>>>
    try { load = entry.def.load(this.deps.api, entry.params, controller.signal) as Promise<Result<CursorPage<unknown>>> }
    catch (error) { load = Promise.resolve({ ok: false, failure: { kind: 'network', status: 0, ...(error instanceof Error ? { message: error.message } : {}) } }) }
    const flight = Promise.resolve(load).then((result) => {
      if (generation !== entry.generation || this.entries.get(entry.key) !== entry || this.disposed) return
      if (!result.ok && result.failure.kind === 'cancelled') return
      const current = entry.snapshot
      if (result.ok) {
        const pages = [result.data]
        this.publish(entry, { pages, rows: mergePages(pages), nextCursor: result.data.nextCursor, loading: false, loadingMore: false, refreshing: false, failure: undefined, refreshFailure: undefined, moreFailure: undefined, updatedAt: this.deps.now() })
      } else if (current.pages.length > 0) this.publish(entry, { ...current, loading: false, refreshing: false, refreshFailure: result.failure })
      else this.publish(entry, { ...current, loading: false, refreshing: false, failure: result.failure, refreshFailure: undefined })
    }).catch((error: unknown) => {
      if (generation !== entry.generation || this.entries.get(entry.key) !== entry || this.disposed) return
      this.failFirst(entry, { kind: 'network', status: 0, ...(error instanceof Error ? { message: error.message } : {}) })
    }).finally(() => {
      if (entry.generation === generation && entry.flight === flight) { entry.flight = undefined; entry.controller = undefined }
    })
    entry.flight = flight
  }
  private startMore(entry: Entry): void {
    const current = entry.snapshot
    if (entry.flight !== undefined || current.loading || current.loadingMore || current.nextCursor === null) return
    const cursor = current.nextCursor
    const generation = entry.generation
    const controller = new AbortController()
    entry.controller = controller
    this.publish(entry, { ...current, loadingMore: true, moreFailure: undefined })
    let load: Promise<Result<CursorPage<unknown>>>
    try { load = entry.def.next(this.deps.api, entry.params, cursor, controller.signal) as Promise<Result<CursorPage<unknown>>> }
    catch (error) { load = Promise.resolve({ ok: false, failure: { kind: 'network', status: 0, ...(error instanceof Error ? { message: error.message } : {}) } }) }
    const flight = Promise.resolve(load).then((result) => {
      if (generation !== entry.generation || this.entries.get(entry.key) !== entry || this.disposed) return
      if (!result.ok && result.failure.kind === 'cancelled') return
      const snap = entry.snapshot
      if (result.ok) {
        const pages = [...snap.pages, result.data]
        this.publish(entry, { ...snap, pages, rows: mergePages(pages), nextCursor: result.data.nextCursor, loadingMore: false, moreFailure: undefined, updatedAt: this.deps.now() })
      } else this.publish(entry, { ...snap, loadingMore: false, moreFailure: result.failure })
    }).catch((error: unknown) => {
      if (generation !== entry.generation || this.entries.get(entry.key) !== entry || this.disposed) return
      this.publish(entry, { ...entry.snapshot, loadingMore: false, moreFailure: { kind: 'network', status: 0, ...(error instanceof Error ? { message: error.message } : {}) } })
    }).finally(() => {
      if (entry.generation === generation && entry.flight === flight) { entry.flight = undefined; entry.controller = undefined }
    })
    entry.flight = flight
  }
  retain<P, T>(def: CursorQueryDef<P, T>, params: P): () => void {
    if (this.disposed) return () => {}
    const key = def.key(params)
    let entry = this.entries.get(key)
    if (entry === undefined) {
      entry = { key, def: def as unknown as CursorQueryDef<unknown, unknown>, params, snapshot: EMPTY_CURSOR, observers: 0, generation: 0, controller: undefined, flight: undefined }
      this.entries.set(key, entry)
    } else { entry.def = def as unknown as CursorQueryDef<unknown, unknown>; entry.params = params }
    entry.observers += 1
    if (entry.flight === undefined && entry.snapshot.pages.length === 0 && entry.snapshot.failure === undefined) this.startFirst(entry)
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
  refresh<P, T>(def: CursorQueryDef<P, T>, params: P): void {
    if (this.disposed) return
    const entry = this.entries.get(def.key(params))
    if (entry === undefined) return
    entry.def = def as unknown as CursorQueryDef<unknown, unknown>
    entry.params = params
    this.startFirst(entry)
  }
  loadMore<P, T>(def: CursorQueryDef<P, T>, params: P): void {
    if (this.disposed) return
    const entry = this.entries.get(def.key(params))
    if (entry === undefined) return
    this.startMore(entry)
  }
  invalidate(tags: readonly QueryTag[] | 'all-data'): void {
    if (this.disposed) return
    for (const [key, entry] of [...this.entries]) {
      if (!this.matches(entry, tags)) continue
      entry.generation += 1
      entry.controller?.abort()
      entry.controller = undefined
      entry.flight = undefined
      if (entry.observers > 0) this.startFirst(entry)
      else this.entries.delete(key)
    }
  }
  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) { entry.generation += 1; entry.controller?.abort(); entry.controller = undefined; entry.flight = undefined }
    this.entries.clear(); this.listeners.clear()
  }
}
