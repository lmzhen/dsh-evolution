/**
 * The storage-domain implementation half of the family's platform boundary.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import type { StorageDomainPort } from './contract/index.ts'

export type { StorageDomainPort } from './contract/index.ts'

/** Resolve the storage-domain port; undefined means the host has no provider. */
export function storageDomainPort(ctx: Context): StorageDomainPort | undefined {
  // platform-declaration anchor: storageDomain is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('storageDomain') as Partial<DomainFacility> | undefined
  if (service === undefined || typeof service.open !== 'function') return undefined
  const open = service.open.bind(service)
  return { open: <T = unknown>(spec: unknown) => open(spec as Parameters<DomainFacility['open']>[0]) as Promise<T> }
}
