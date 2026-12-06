/**
 * One implementation of the `EvolutionIoLike` seam for scoped MVCC bridges.
 *
 * `scoped-text-io` and `scoped-tree-io` differ only in how a legacy path maps
 * to a domain value: one path to `{text}`, or a directory to a `path -> text`
 * map. The thirteen seam methods are identical, so they live here once; each
 * adapter supplies targets and keeps its own shape validation.
 *
 * @module @deepseek-ai/dsh-evolution-core/store/scoped-io
 */

import type { EvolutionIoLike } from '../io.ts'

/** One path mapped into an MVCC domain value. */
export interface ScopedTarget {
  /** Stable identity for rename/copy self-checks (path or domain+key). */
  readonly id: string
  /** Read the mapped value, or null when absent. */
  read(): Promise<string | null>
  /** Write the value, or clear it when null. */
  write(text: string | null): Promise<void>
  /** Atomic read-modify-write over the mapped value. */
  transact(task: (current: string | null) => string | null | Promise<string | null>): Promise<void>
  /** Revision projection for caches; absent means the medium has no mtime. */
  mtime?(): Promise<number | null>
}

/** One directory mapped into an MVCC domain map. */
export interface ScopedListTarget {
  list(): Promise<string[]>
}

export interface ScopedPolicy {
  /** The mapped target for this path, or undefined to delegate to base IO. */
  target(path: string): ScopedTarget | undefined
  /** The mapped directory for this path, or undefined to delegate. */
  listTarget?(path: string): ScopedListTarget | undefined
}

const has = (value: unknown): value is string => typeof value === 'string'

/** Build the shared thirteen-method IO surface over one mapping policy. */
export function scopedIO(base: EvolutionIoLike, policy: ScopedPolicy, label: string): EvolutionIoLike {
  const readAt = async (path: string): Promise<string | null> => {
    const target = policy.target(path)
    return target === undefined ? await base.readText(path) : await target.read()
  }
  const writeAt = async (path: string, text: string): Promise<void> => {
    const target = policy.target(path)
    if (target === undefined) await base.writeText(path, text)
    else await target.write(text)
  }
  return {
    get processScope() { return base.processScope },
    async readText(path) {
      const target = policy.target(path)
      return target === undefined ? await base.readText(path) : await target.read()
    },
    async writeText(path, content) {
      const target = policy.target(path)
      if (target === undefined) await base.writeText(path, content)
      else await target.write(content)
    },
    async createTextIfAbsent(path, content) {
      const target = policy.target(path)
      if (target === undefined) {
        if (base.createTextIfAbsent === undefined) throw new Error(label + ': base IO has no createTextIfAbsent')
        await base.createTextIfAbsent(path, content)
        return
      }
      if (await target.read() !== null) throw Object.assign(new Error(label + ': mapped file exists'), { code: 'EEXIST' })
      await target.write(content)
    },
    async transact(path, task) {
      const target = policy.target(path)
      if (target === undefined) {
        if (base.transact === undefined) throw new Error(label + ': base IO has no transact')
        await base.transact(path, task)
        return
      }
      await target.transact(task)
    },
    async list(path) {
      const mapped = policy.listTarget?.(path)
      return mapped === undefined ? await base.list(path) : await mapped.list()
    },
    async exists(path) {
      const target = policy.target(path)
      return target === undefined ? await base.exists(path) : await target.read() !== null
    },
    size: async (path) => {
      const target = policy.target(path)
      if (target === undefined) return base.size === undefined ? null : await base.size(path)
      const text = await target.read()
      return text === null ? null : Buffer.byteLength(text, 'utf8')
    },
    isSymlink: async (path) => {
      const target = policy.target(path)
      if (target === undefined) return base.isSymlink === undefined ? null : await base.isSymlink(path)
      return (await target.read()) === null ? null : false
    },
    mtime: async (path) => {
      const target = policy.target(path)
      if (target === undefined) return base.mtime === undefined ? null : await base.mtime(path)
      return target.mtime === undefined ? null : await target.mtime()
    },
    remove: async (path) => {
      const target = policy.target(path)
      if (target === undefined) await base.remove(path)
      else await target.write(null)
    },
    rename: async (path, destination) => {
      const from = policy.target(path)
      const to = policy.target(destination)
      if (from === undefined && to === undefined) {
        await base.rename(path, destination)
        return
      }
      const text = await readAt(path)
      if (text === null) throw new Error(label + ': source is missing')
      await writeAt(destination, text)
      // A same-target rename is a write-through, not a clear.
      if (from !== undefined && from.id !== to?.id) await from.write(null)
    },
    copy: async (path, destination) => {
      const from = policy.target(path)
      const to = policy.target(destination)
      if (from === undefined && to === undefined) {
        await base.copy(path, destination)
        return
      }
      const text = await readAt(path)
      if (text === null) throw new Error(label + ': source is missing')
      await writeAt(destination, text)
    },
  }
}

/** Whether a raw mapped value is absent (null/undefined) or text. */
export function scopedTextOf(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value) || !has((value as { text?: unknown }).text)) {
    throw new Error(label + ': the domain value is not a {text} document')
  }
  return (value as { text: string }).text
}
