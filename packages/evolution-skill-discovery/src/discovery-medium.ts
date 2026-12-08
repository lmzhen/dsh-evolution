/**
 * SYS-G4-R7: the discovery JSON documents' DOMAIN medium.
 *
 * The three discovery stores (domain map, projection journal, view snapshots)
 * used to receive an `EvolutionIoLike` wrapper that mapped their file paths into
 * MVCC domains — a second thirteen-method IO implementation. They only need
 * read/write/transact, so they take this explicit medium: the file medium
 * (legacy homes) and the v2 store-domain medium are the only implementations.
 *
 * @module evolution-skill-discovery/src/discovery-medium
 */
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { resolveStoreService, type StoreService, type StoreServiceSource } from '@deepseek-ai/dsh-evolution-core'

/** One discovery document body as a medium. */
export interface DiscoveryTextMedium {
  /** Read the body; a missing document is null (an unreadable medium throws). */
  read(): Promise<string | null>
  /** Replace the body. */
  write(text: string): Promise<void>
  /** Atomic read-modify-write when the medium has one (file transact / store commit). */
  transact?: ((task: (current: string | null) => string | null | Promise<string | null>) => Promise<unknown>) | undefined
}

/** The file medium (legacy: real `domain-map.json` / journal / snapshots files). */
export function fileDiscoveryMedium(io: EvolutionIoLike, path: string): DiscoveryTextMedium {
  return {
    read: async () => await io.readText(path),
    write: async text => { await io.writeText(path, text) },
    ...(io.transact === undefined ? {} : { transact: async (task: (current: string | null) => string | null | Promise<string | null>) => await io.transact!(path, task) }),
  }
}

/** The v2 store-domain medium; the value shape stays the migrated `{text}` document. */
export function storeDiscoveryMedium(service: StoreServiceSource, domain: 'domainMap' | 'projectionJournal' | 'viewSnapshots'): DiscoveryTextMedium {
  const serviceOf = (): StoreService => {
    const resolved = resolveStoreService(service)
    if (resolved === undefined) throw new Error('skill-discovery: evolutionStore service is required while the v2 store is active')
    return resolved
  }
  const textOf = (value: unknown): string | null => {
    if (value === null || value === undefined) return null
    const text = (value as { text?: unknown }).text
    if (typeof text !== 'string') throw new Error('skill-discovery: the domain value is not a {text} document')
    return text
  }
  return {
    read: async () => textOf((await serviceOf().query('discovery.rw', [domain])).snapshot.domains[domain]),
    write: async text => {
      await serviceOf().command({
        commandId: 'discovery.rw',
        domains: [domain],
        source: 'command',
        change: () => ({ [domain]: { text } }),
      })
    },
    transact: async task => await serviceOf().command({
      commandId: 'discovery.rw',
      domains: [domain],
      source: 'command',
      change: async current => {
        const next = await task(textOf(current.domains[domain]))
        return { [domain]: next === null ? null : { text: next } }
      },
    }),
  }
}
