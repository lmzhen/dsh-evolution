/**
 * Transition adapter: expose one legacy text file as a domain of the home MVCC
 * store, without changing the consumers that still speak `EvolutionIoLike`.
 *
 * The merge state stack historically owns one path (`merge/merge-state.json`)
 * through `readText`/`transactIo`. This adapter maps exactly that path to the
 * `merge` domain as `{ text }`, delegates every other path to the real IO seam,
 * and publishes writes through the one HomeFence. It is a migration bridge, not
 * a second medium: no file is written for the mapped path, and R7 replaces the
 * callers with the query/command ports.
 *
 * @module @deepseek-ai/dsh-evolution-core/store/scoped-text-io
 */

import { join, resolve } from 'node:path'
import type { EvolutionIoLike } from '../io.ts'
import { liveHomeFence } from '../mutation-authority.ts'
import { isStoreV2Active } from '../state/activation.ts'
import { guardLegacyActivation } from './activation-guard.ts'
import { StoreKernel } from './store-kernel.ts'
import { resolveStoreService, type StoreServiceSource } from './service.ts'
import type { StoreDomainId, StoreWriterFence } from './types.ts'
import { suppressedFile, usageFile } from '../usage.ts'
import { scopedIO, scopedTextOf, type ScopedTarget } from './scoped-io.ts'

export interface ScopedTextIOOptions {
  /** Absolute path of the single mapped file. */
  readonly path: string
  /** MVCC domain that owns the file text. */
  readonly domain: StoreDomainId
  readonly kernel?: StoreKernel
  /** When present, reads/writes go through the unified surface service. */
  readonly service?: StoreServiceSource
  readonly commandId?: string | undefined
}

const textOf = (value: unknown): string | null => scopedTextOf(value, 'scoped-text-io')

/** Resolve the one write/read backend; a v2 adapter without either fails loud. */
function storeOf(options: ScopedTextIOOptions): { service: ReturnType<typeof resolveStoreService>; kernel: StoreKernel | undefined } {
  const service = resolveStoreService(options.service)
  if (service !== undefined) return { service, kernel: options.kernel }
  if (options.kernel !== undefined) return { service: undefined, kernel: options.kernel }
  throw new Error('scoped-text-io: evolutionStore service is required while the v2 store is active')
}

/** Wrap one base IO and map exactly `options.path` to one MVCC domain. */
export function scopedTextIO(base: EvolutionIoLike, options: ScopedTextIOOptions): EvolutionIoLike {
  const targetPath = resolve(options.path)
  const isTarget = (path: string): boolean => resolve(path) === targetPath
  const readMapped = async (): Promise<string | null> => {
    const { service, kernel } = storeOf(options)
    const snapshot = service === undefined
      ? await kernel!.query([options.domain])
      : (await service.query(options.commandId ?? 'usage.rw', [options.domain])).snapshot
    return textOf(snapshot.domains[options.domain])
  }
  const writeMapped = async (text: string): Promise<void> => {
    const { service, kernel } = storeOf(options)
    const change = (): Record<string, unknown> => ({ [options.domain]: { text } })
    if (service !== undefined) {
      await service.command({ commandId: options.commandId ?? 'usage.rw', domains: [options.domain], source: 'command', change })
      return
    }
    await kernel!.mutate({ domains: [options.domain], source: 'command', change })
  }
  const clearMapped = async (): Promise<void> => {
    const { service, kernel } = storeOf(options)
    const change = (): Record<string, unknown> => ({ [options.domain]: null })
    if (service !== undefined) {
      await service.command({ commandId: options.commandId ?? 'usage.rw', domains: [options.domain], source: 'command', change })
      return
    }
    await kernel!.mutate({ domains: [options.domain], source: 'command', change })
  }
  const target = (): ScopedTarget => {
    const { service, kernel } = storeOf(options)
    return {
      id: targetPath,
      read: readMapped,
      write: async text => { if (text === null) await clearMapped(); else await writeMapped(text) },
      transact: async task => {
        const change = async (current: { domains: Partial<Record<StoreDomainId, unknown>> }): Promise<Record<string, unknown>> => {
          const previous = textOf(current.domains[options.domain])
          const next = await task(previous)
          if (next === null) return { [options.domain]: null }
          return { [options.domain]: { text: next } }
        }
        if (service !== undefined) {
          await service.command({ commandId: options.commandId ?? 'usage.rw', domains: [options.domain], source: 'command', change })
          return
        }
        await kernel!.mutate({ domains: [options.domain], source: 'command', change })
      },
      mtime: async () => {
        const snapshot = service === undefined
          ? await kernel!.query([options.domain])
          : (await service.query(options.commandId ?? 'usage.rw', [options.domain])).snapshot
        if (textOf(snapshot.domains[options.domain]) === null) return null
        const revision = Number.parseInt(snapshot.commitId.slice(0, 12), 16)
        return Number.isFinite(revision) ? revision : 0
      },
    }
  }
  return scopedIO(base, { target: (path) => isTarget(path) ? target() : undefined }, 'scoped-text-io')
}
/** Map the two memory documents into their own domains under the v2 marker. */
export function memoryIoIfV2(
  ctx: { get?(name: string): unknown } | undefined,
  base: EvolutionIoLike,
  home: string,
  memoryRootPath: string,
  fence?: StoreWriterFence | undefined,
  service?: StoreServiceSource,
): EvolutionIoLike | undefined {
  if (!isStoreV2Active(home)) {
    const guarded = [join(memoryRootPath, 'MEMORY.md'), join(memoryRootPath, 'USER.md')].map(path => resolve(path))
    return guardLegacyActivation(base, home, { path: path => guarded.includes(resolve(path)) })
  }
  const kernel = new StoreKernel({ io: base, home, fence: fence ?? liveHomeFence(ctx ?? {}, home) })
  const serviceOptions = service === undefined ? {} : { service, commandId: 'memory.rw' }
  return scopedTextIO(
    scopedTextIO(base, { path: join(memoryRootPath, 'MEMORY.md'), domain: 'memoryFile', kernel, ...serviceOptions }),
    { path: join(memoryRootPath, 'USER.md'), domain: 'userFile', kernel, ...serviceOptions },
  )
}

/** Map usage + curator-suppressed sidecars into their domains under the v2 marker. */
export function usageSidecarIoIfV2(
  ctx: { get?(name: string): unknown } | undefined,
  base: EvolutionIoLike,
  skillsRoot: string,
  options: { readonly home?: string | undefined; readonly fence?: StoreWriterFence | undefined; readonly service?: StoreServiceSource } = {},
): EvolutionIoLike | undefined {
  const home = options.home ?? join(skillsRoot, '..', 'evolution')
  if (!isStoreV2Active(home)) {
    const guarded = [usageFile(skillsRoot), suppressedFile(skillsRoot)].map(path => resolve(path))
    return guardLegacyActivation(base, home, { path: path => guarded.includes(resolve(path)) })
  }
  const kernel = new StoreKernel({ io: base, home, fence: options.fence ?? liveHomeFence(ctx ?? {}, home) })
  const service = options.service === undefined ? {} : { service: options.service, commandId: 'usage.rw' }
  return scopedTextIO(
    scopedTextIO(base, { path: usageFile(skillsRoot), domain: 'usage', kernel, ...service }),
    { path: suppressedFile(skillsRoot), domain: 'suppressed', kernel, ...service },
  )
}

export interface DiscoveryPaths {
  readonly domainMap: string
  readonly projectionJournal: string
  readonly viewSnapshots: string
}

/** Map the three discovery JSON documents into their own domains under the v2 marker. */
export function discoveryIoIfV2(
  ctx: { get?(name: string): unknown } | undefined,
  base: EvolutionIoLike,
  home: string,
  paths: DiscoveryPaths,
  fence?: StoreWriterFence | undefined,
  service?: StoreServiceSource,
): EvolutionIoLike | undefined {
  if (!isStoreV2Active(home)) {
    const guarded = [paths.domainMap, paths.projectionJournal, paths.viewSnapshots].map(path => resolve(path))
    return guardLegacyActivation(base, home, { path: path => guarded.includes(resolve(path)) })
  }
  const kernel = new StoreKernel({ io: base, home, fence: fence ?? liveHomeFence(ctx ?? {}, home) })
  const serviceOptions = service === undefined ? {} : { service, commandId: 'discovery.rw' }
  return scopedTextIO(
    scopedTextIO(
      scopedTextIO(base, { path: paths.domainMap, domain: 'domainMap', kernel, ...serviceOptions }),
      { path: paths.projectionJournal, domain: 'projectionJournal', kernel, ...serviceOptions },
    ),
    { path: paths.viewSnapshots, domain: 'viewSnapshots', kernel, ...serviceOptions },
  )
}
