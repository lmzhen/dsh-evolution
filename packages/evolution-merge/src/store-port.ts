/**
 * SYS-G4-R7: merge's own store port.
 *
 * Merge was the last consumer of core's generic scoped-IO bridge
 * (`scopedTextIO` / `scopedTreeIO` / `mergeIoIfV2`): that bridge mapped
 * `merge/merge-state.json` (domain `merge`), `merge/run-meta/*` (domain
 * `mergeMeta`) and `reports/*` (domain `reports`) onto the home MVCC store.
 * The mapping is merge's own state layout, so the port now lives here and speaks
 * to `StoreService.query/command` directly (the kernel when only a kernel is
 * available). Every other path delegates to the base IO; a legacy home keeps the
 * activation guard. The core bridge and its tests are deleted with this move.
 */
import { basename, join, relative, resolve, sep } from 'node:path'
import {
  StoreKernel,
  guardLegacyActivation,
  isStoreV2Active,
  liveHomeFence,
  type EvolutionIoLike,
  type StoreDomainId,
  type StoreServiceSource,
  type StoreWriterFence,
} from '@deepseek-ai/dsh-evolution-core'
import { resolveStoreService } from '@deepseek-ai/dsh-evolution-core'

type FileMap = Record<string, string>

const recordOf = (value: unknown): FileMap => {
  if (value === null || value === undefined) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('merge-store-port: the domain value is not a path->text map')
  const out: FileMap = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'string') throw new Error('merge-store-port: the domain map carries a non-string value at ' + key)
    out[key] = entry
  }
  return out
}

const textOf = (value: unknown): string | null => {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value) || typeof (value as { text?: unknown }).text !== 'string') {
    throw new Error('merge-store-port: the domain value is not a {text} document')
  }
  return (value as { text: string }).text
}

/** One mapped file inside the merge tree. */
interface TreeHit {
  readonly domain: StoreDomainId
  readonly key: string
  readonly commandId: string
}

const MERGE_COMMAND = 'merge.rw'

/**
 * The merge store port: a v2 home reads/writes the three mapped file sets
 * through the unified store surface; a legacy home gets the activation guard.
 * @param ctx - service container used to resolve the home fence.
 * @param base - the underlying file IO every unmapped path delegates to.
 * @param home - evolution home root.
 * @param fence - writer fence; the live home fence when omitted.
 * @param service - unified store service (or a resolver); the kernel is used when absent.
 * @returns the scoped IO, or undefined on a legacy (non-v2) home.
 */
export function mergeStoreIoIfV2(
  ctx: { get?(name: string): unknown } | undefined,
  base: EvolutionIoLike,
  home: string,
  fence?: StoreWriterFence | undefined,
  service?: StoreServiceSource,
): EvolutionIoLike | undefined {
  if (!isStoreV2Active(home)) {
    const statePath = resolve(join(home, 'merge', 'merge-state.json'))
    const runMeta = resolve(join(home, 'merge', 'run-meta'))
    const reports = resolve(join(home, 'reports'))
    const guardedPath = (path: string): boolean => {
      const resolved = resolve(path)
      return resolved === statePath || resolved.startsWith(runMeta + sep) || resolved.startsWith(reports + sep)
    }
    return guardLegacyActivation(base, home, { path: guardedPath })
  }
  const root = resolve(home)
  const statePath = resolve(join(home, 'merge', 'merge-state.json'))
  const mappings: readonly { readonly prefix: string; readonly domain: StoreDomainId; readonly commandId: string }[] = [
    { prefix: 'merge/run-meta', domain: 'mergeMeta', commandId: MERGE_COMMAND },
    { prefix: 'reports', domain: 'reports', commandId: 'reports.rw' },
  ]
  const kernel = new StoreKernel({ io: base, home, fence: fence ?? liveHomeFence(ctx ?? {}, home) })
  const relativeKey = (path: string): string => relative(root, resolve(path)).replace(/\\/g, '/')
  const mapped = (path: string): TreeHit | undefined => {
    const key = relativeKey(path)
    if (basename(key).startsWith('.')) return undefined
    for (const entry of mappings) {
      if (key === entry.prefix) continue
      if (key.startsWith(entry.prefix + '/')) return { domain: entry.domain, key, commandId: entry.commandId }
    }
    return undefined
  }
  const isState = (path: string): boolean => resolve(path) === statePath
  const queryDomain = async (domain: StoreDomainId, commandId: string): Promise<unknown> => {
    const resolved = resolveStoreService(service)
    const snapshot = resolved === undefined
      ? await kernel.query([domain])
      : (await resolved.query(commandId, [domain])).snapshot
    return snapshot.domains[domain]
  }
  const readState = async (): Promise<string | null> => textOf(await queryDomain('merge', MERGE_COMMAND))
  const readMap = async (hit: TreeHit): Promise<FileMap> => recordOf(await queryDomain(hit.domain, hit.commandId))
  const writeState = async (text: string | null): Promise<void> => {
    const resolved = resolveStoreService(service)
    const change = (): Record<string, unknown> => ({ merge: text === null ? null : { text } })
    if (resolved !== undefined) {
      await resolved.command({ commandId: MERGE_COMMAND, domains: ['merge'], source: 'command', change })
      return
    }
    await kernel.mutate({ domains: ['merge'], source: 'command', change })
  }
  const writeMap = async (hit: TreeHit, text: string | null): Promise<void> => {
    const resolved = resolveStoreService(service)
    const change = async (current: { domains: Partial<Record<StoreDomainId, unknown>> }): Promise<Record<string, FileMap>> => {
      const map = recordOf(current.domains[hit.domain])
      const next = Object.fromEntries(Object.entries(map).filter(([entry]) => text !== null || entry !== hit.key))
      if (text !== null) next[hit.key] = text
      return { [hit.domain]: next }
    }
    if (resolved !== undefined) {
      await resolved.command({ commandId: hit.commandId, domains: [hit.domain], source: 'command', change })
      return
    }
    await kernel.mutate({ domains: [hit.domain], source: 'command', change })
  }
  const readAt = async (path: string): Promise<string | null> => {
    if (isState(path)) return await readState()
    const hit = mapped(path)
    return hit === undefined ? await base.readText(path) : (await readMap(hit))[hit.key] ?? null
  }
  const writeAt = async (path: string, text: string): Promise<void> => {
    if (isState(path)) return await writeState(text)
    const hit = mapped(path)
    if (hit === undefined) await base.writeText(path, text)
    else await writeMap(hit, text)
  }
  const listMapped = async (path: string): Promise<string[] | undefined> => {
    const key = relativeKey(path).replace(/\/+$/, '')
    const mapping = mappings.find(entry => entry.prefix === key)
    if (mapping === undefined) return undefined
    const map = await readMap({ domain: mapping.domain, key: '', commandId: mapping.commandId })
    const prefix = key === '' ? '' : key + '/'
    const names = new Set<string>()
    for (const file of Object.keys(map)) {
      if (!file.startsWith(prefix)) continue
      const name = file.slice(prefix.length).split('/')[0]
      if (name !== undefined && name !== '') names.add(name)
    }
    return [...names]
  }
  return {
    get processScope() { return base.processScope },
    readText: async path => await readAt(path),
    writeText: async (path, content) => { await writeAt(path, content) },
    async createTextIfAbsent(path, content) {
      if (isState(path)) {
        if (await readState() !== null) throw Object.assign(new Error('merge-store-port: mapped file exists'), { code: 'EEXIST' })
        await writeState(content)
        return
      }
      const hit = mapped(path)
      if (hit === undefined) {
        if (base.createTextIfAbsent === undefined) throw new Error('merge-store-port: base IO has no createTextIfAbsent')
        await base.createTextIfAbsent(path, content)
        return
      }
      if (await readAt(path) !== null) throw Object.assign(new Error('merge-store-port: mapped file exists'), { code: 'EEXIST' })
      await writeMap(hit, content)
    },
    async transact(path, task) {
      if (isState(path)) {
        const resolved = resolveStoreService(service)
        const change = async (current: { domains: Partial<Record<StoreDomainId, unknown>> }): Promise<Record<string, unknown>> => {
          const next = await task(textOf(current.domains.merge))
          return { merge: next === null ? null : { text: next } }
        }
        if (resolved !== undefined) {
          await resolved.command({ commandId: MERGE_COMMAND, domains: ['merge'], source: 'command', change })
          return
        }
        await kernel.mutate({ domains: ['merge'], source: 'command', change })
        return
      }
      const hit = mapped(path)
      if (hit === undefined) {
        if (base.transact === undefined) throw new Error('merge-store-port: base IO has no transact')
        await base.transact(path, task)
        return
      }
      const change = async (current: { domains: Partial<Record<StoreDomainId, unknown>> }): Promise<Record<string, FileMap>> => {
        const map = recordOf(current.domains[hit.domain])
        const next = await task(map[hit.key] ?? null)
        const out = Object.fromEntries(Object.entries(map).filter(([entry]) => next !== null || entry !== hit.key))
        if (next !== null) out[hit.key] = next
        return { [hit.domain]: out }
      }
      const resolved = resolveStoreService(service)
      if (resolved !== undefined) {
        await resolved.command({ commandId: hit.commandId, domains: [hit.domain], source: 'command', change })
        return
      }
      await kernel.mutate({ domains: [hit.domain], source: 'command', change })
    },
    async list(path) {
      const mappedNames = await listMapped(path)
      return mappedNames === undefined ? await base.list(path) : mappedNames
    },
    async exists(path) {
      if (isState(path)) return (await readState()) !== null
      const hit = mapped(path)
      return hit === undefined ? await base.exists(path) : (await readMap(hit))[hit.key] !== undefined
    },
    size: async path => {
      if (isState(path)) {
        const text = await readState()
        return text === null ? null : Buffer.byteLength(text, 'utf8')
      }
      const hit = mapped(path)
      if (hit === undefined) return base.size === undefined ? null : await base.size(path)
      const text = (await readMap(hit))[hit.key]
      return text === undefined ? null : Buffer.byteLength(text, 'utf8')
    },
    isSymlink: async path => {
      if (isState(path)) return (await readState()) === null ? null : false
      const hit = mapped(path)
      if (hit === undefined) return base.isSymlink === undefined ? null : await base.isSymlink(path)
      return (await readMap(hit))[hit.key] === undefined ? null : false
    },
    mtime: async path => {
      if (isState(path)) {
        const resolved = resolveStoreService(service)
        const snapshot = resolved === undefined
          ? await kernel.query(['merge'])
          : (await resolved.query(MERGE_COMMAND, ['merge'])).snapshot
        if (textOf(snapshot.domains.merge) === null) return null
        const revision = Number.parseInt(snapshot.commitId.slice(0, 12), 16)
        return Number.isFinite(revision) ? revision : 0
      }
      const hit = mapped(path)
      if (hit === undefined) return base.mtime === undefined ? null : await base.mtime(path)
      return null
    },
    remove: async path => {
      if (isState(path)) return await writeState(null)
      const hit = mapped(path)
      if (hit === undefined) await base.remove(path)
      else await writeMap(hit, null)
    },
    async rename(path, destination) {
      const fromMapped = isState(path) || mapped(path) !== undefined
      const toMapped = isState(destination) || mapped(destination) !== undefined
      if (!fromMapped && !toMapped) {
        await base.rename(path, destination)
        return
      }
      const text = await readAt(path)
      if (text === null) throw new Error('merge-store-port: source is missing')
      await writeAt(destination, text)
      // A same-target rename is a write-through, not a clear.
      const fromHit = isState(path) ? { domain: 'merge' as const, key: '', commandId: MERGE_COMMAND } : mapped(path)
      const toHit = isState(destination) ? { domain: 'merge' as const, key: '', commandId: MERGE_COMMAND } : mapped(destination)
      const same = fromHit !== undefined && toHit !== undefined
        && fromHit.domain === toHit.domain
        && (fromHit.domain === 'merge' || fromHit.key === toHit.key)
      if (!same) await removeAt(path)
    },
    async copy(path, destination) {
      const fromMapped = isState(path) || mapped(path) !== undefined
      const toMapped = isState(destination) || mapped(destination) !== undefined
      if (!fromMapped && !toMapped) {
        await base.copy(path, destination)
        return
      }
      const text = await readAt(path)
      if (text === null) throw new Error('merge-store-port: source is missing')
      await writeAt(destination, text)
    },
  }

  async function removeAt(path: string): Promise<void> {
    if (isState(path)) return await writeState(null)
    const hit = mapped(path)
    if (hit === undefined) await base.remove(path)
    else await writeMap(hit, null)
  }
}
