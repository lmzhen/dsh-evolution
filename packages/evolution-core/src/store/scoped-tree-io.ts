/**
 * Transition adapter: expose a directory of legacy files as one MVCC domain
 * map (`path -> text`), while delegating every other path to the base IO.
 *
 * The merge package writes one `run-meta/<id>.json` file per run and one
 * `reports/*` file per result. This adapter maps those two file sets into the
 * `mergeMeta` and `reports` domains so a v2 home has one commit for ledger,
 * run metadata and report bodies; dot-prefixed lock files stay on the base
 * medium. It is a migration bridge, not a second medium.
 *
 * @module @deepseek-ai/dsh-evolution-core/store/scoped-tree-io
 */

import { basename, join, relative, resolve, sep } from 'node:path'
import type { EvolutionIoLike } from '../io.ts'
import { liveHomeFence } from '../mutation-authority.ts'
import { isStoreV2Active } from '../state/activation.ts'
import { guardLegacyActivation } from './activation-guard.ts'
import { StoreKernel } from './store-kernel.ts'
import { scopedTextIO } from './scoped-text-io.ts'
import { scopedIO, type ScopedListTarget, type ScopedTarget } from './scoped-io.ts'
import { resolveStoreService, type StoreServiceSource } from './service.ts'
import type { StoreDomainId, StoreWriterFence } from './types.ts'

type FileMap = Record<string, string>

const recordOf = (value: unknown): FileMap => {
  if (value === null || value === undefined) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('scoped-tree-io: the domain value is not a path->text map')
  const out: FileMap = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'string') throw new Error('scoped-tree-io: the domain map carries a non-string value at ' + key)
    out[key] = entry
  }
  return out
}

export interface ScopedTreeMapping {
  /** Directory relative to `home`, e.g. `merge/run-meta`. */
  readonly prefix: string
  readonly domain: StoreDomainId
  /** Surface command for this mapping; defaults to the options command. */
  readonly commandId?: string | undefined
}

export interface ScopedTreeIOOptions {
  readonly home: string
  readonly mappings: readonly ScopedTreeMapping[]
  readonly kernel: StoreKernel
  /** When present, reads/writes go through the unified surface service. */
  readonly service?: StoreServiceSource
  readonly commandId?: string | undefined
}

/** Wrap base IO with directory→domain mappings; dot-prefixed lock files stay on base. */
export function scopedTreeIO(base: EvolutionIoLike, options: ScopedTreeIOOptions): EvolutionIoLike {
  const root = resolve(options.home)
  const prefixes = options.mappings.map(mapping => ({ ...mapping, prefix: mapping.prefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') }))
  const relativeKey = (path: string): string => relative(root, resolve(path)).replace(/\\/g, '/')
  const mapped = (path: string): { domain: StoreDomainId; key: string; commandId?: string } | undefined => {
    const key = relativeKey(path)
    if (basename(key).startsWith('.')) return undefined
    for (const entry of prefixes) {
      if (key === entry.prefix) continue
      if (key.startsWith(entry.prefix + '/')) return { domain: entry.domain, key, ...(entry.commandId === undefined ? {} : { commandId: entry.commandId }) }
    }
    return undefined
  }
  const readMap = async (domain: StoreDomainId, commandId: string | undefined): Promise<FileMap> => {
    const service = resolveStoreService(options.service)
    const snapshot = service === undefined
      ? await options.kernel.query([domain])
      : (await service.query(commandId ?? options.commandId ?? 'merge', [domain])).snapshot
    return recordOf(snapshot.domains[domain])
  }
  const writeMap = async (domain: StoreDomainId, key: string, text: string | null, commandId: string | undefined): Promise<void> => {
    const service = resolveStoreService(options.service)
    const change = async (current: { domains: Partial<Record<StoreDomainId, unknown>> }): Promise<Record<string, FileMap>> => {
      const map = recordOf(current.domains[domain])
      const next = Object.fromEntries(Object.entries(map).filter(([entry]) => text !== null || entry !== key))
      if (text !== null) next[key] = text
      return { [domain]: next }
    }
    if (service !== undefined) {
      await service.command({ commandId: commandId ?? options.commandId ?? 'merge', domains: [domain], source: 'command', change })
      return
    }
    await options.kernel.mutate({ domains: [domain], source: 'command', change })
  }
  const target = (path: string): ScopedTarget | undefined => {
    const hit = mapped(path)
    if (hit === undefined) return undefined
    return {
      id: hit.domain + '::' + hit.key,
      read: async () => (await readMap(hit.domain, hit.commandId))[hit.key] ?? null,
      write: async (text) => { await writeMap(hit.domain, hit.key, text, hit.commandId) },
      transact: async (task) => {
        const change = async (current: { domains: Partial<Record<StoreDomainId, unknown>> }): Promise<Record<string, FileMap>> => {
          const map = recordOf(current.domains[hit.domain])
          const next = await task(map[hit.key] ?? null)
          const out = Object.fromEntries(Object.entries(map).filter(([entry]) => next !== null || entry !== hit.key))
          if (next !== null) out[hit.key] = next
          return { [hit.domain]: out }
        }
        const service = resolveStoreService(options.service)
        if (service !== undefined) {
          await service.command({ commandId: hit.commandId ?? options.commandId ?? 'merge', domains: [hit.domain], source: 'command', change })
          return
        }
        await options.kernel.mutate({ domains: [hit.domain], source: 'command', change })
      },
      mtime: () => Promise.resolve(null),
    }
  }
  const listTarget = (path: string): ScopedListTarget | undefined => {
    const key = relativeKey(path).replace(/\/+$/, '')
    const mapping = prefixes.find(entry => entry.prefix === key)
    if (mapping === undefined) return undefined
    return {
      list: async () => {
        const map = await readMap(mapping.domain, mapping.commandId)
        const prefix = key === '' ? '' : key + '/'
        const names = new Set<string>()
        for (const file of Object.keys(map)) {
          if (!file.startsWith(prefix)) continue
          const rest = file.slice(prefix.length)
          const name = rest.split('/')[0]
          if (name !== undefined && name !== '') names.add(name)
        }
        return [...names]
      },
    }
  }
  return scopedIO(base, { target, listTarget }, 'scoped-tree-io')
}

/** One kernel/one view for merge state plus its run-meta/report files. */
export function mergeIoIfV2(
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
      return resolved === statePath
        || resolved.startsWith(runMeta + sep)
        || resolved.startsWith(reports + sep)
    }
    return guardLegacyActivation(base, home, { path: guardedPath })
  }
  const kernel = new StoreKernel({ io: base, home, fence: fence ?? liveHomeFence(ctx ?? {}, home) })
  const serviceOptions = service === undefined ? {} : { service, commandId: 'merge.rw' }
  const stateIo = scopedTextIO(base, { path: join(home, 'merge', 'merge-state.json'), domain: 'merge', kernel, ...serviceOptions })
  return scopedTreeIO(stateIo, {
    home,
    kernel,
    ...serviceOptions,
    mappings: [
      { prefix: 'merge/run-meta', domain: 'mergeMeta' },
      { prefix: 'reports', domain: 'reports', commandId: 'reports.rw' },
    ],
  })
}
