/** Real host plugin: structural adapters over public platform services. */

import { PlatformFence } from '../kernel/platform.ts'
import { DomainKernelStorage, type DomainLike } from '../kernel/domain-storage.ts'
import { startEvolutionHost, type EvolutionHost } from './start.ts'
import type { FencePort } from '../kernel/index.ts'

type FileLock = (path: string, body: () => Promise<unknown>, options?: { readonly waitMs?: number }) => Promise<unknown>

async function platformFileLock(): Promise<FileLock> {
  // Keep the platform dependency dynamic so the product package can compile and
  // unit-test without a platform checkout; production resolves the public package.
  const specifier = '@deepseek-ai/dsh-atomic-write'
  const module = await import(specifier) as { readonly withFileLock?: FileLock }
  if (typeof module.withFileLock !== 'function') throw new Error('evolution: platform atomic-write has no withFileLock')
  return module.withFileLock
}

export interface HostContextLike {
  get(name: string): unknown
  effect?(effect: () => unknown): void
  logger?: { warn(message: string): void }
}

export interface HostPluginConfig {
  /** Absolute store root used for the writer lock; storage-domain holds the data. */
  readonly root?: string
  readonly lockPath?: string
  /** Test/host override for the storage-domain handle. */
  readonly domain?: DomainLike
  /** Test/host override; defaults to platform withFileLock. */
  readonly lock?: (path: string, body: () => Promise<unknown>, options?: { readonly waitMs?: number }) => Promise<unknown>
}

interface ProfileContextLike {
  readonly home: string
}

interface CommandsLike {
  register(definition: unknown): () => void
}

interface ToolsLike {
  register(definition: unknown): () => void
}

interface ConnectionLike {
  readonly fetch?: { register(route: unknown): () => Promise<void> | void }
  register?(route: unknown): () => Promise<void> | void
}

function resolveRoot(ctx: HostContextLike, config: HostPluginConfig): string {
  if (config.root !== undefined) return config.root.replace(/[\\/]+$/, '')
  const profile = ctx.get('profileContext') as ProfileContextLike | undefined
  if (profile === undefined || typeof profile.home !== 'string' || profile.home.length === 0) {
    throw new Error('evolution: config.root is required when profileContext.home is unavailable')
  }
  return `${profile.home.replace(/[\\/]+$/, '')}/evolution`
}

async function openDomainStorage(ctx: HostContextLike): Promise<DomainKernelStorage> {
  const service = ctx.get('storageDomain') as { open(spec: unknown): Promise<DomainLike> } | undefined
  if (service === undefined) throw new Error('evolution: storageDomain service is not mounted')
  const storageSpecifier = '@deepseek-ai/dsh-storage-domain'
  const domainModule = await import(storageSpecifier) as {
    readonly defineDomain?: (spec: unknown) => unknown
    readonly domainTable?: (schema: unknown) => unknown
  }
  const zodSpecifier = 'zod'
  const zodModule = await import(zodSpecifier) as { readonly z?: { object(shape: unknown): unknown; string(): unknown } }
  if (typeof domainModule.defineDomain !== 'function' || typeof domainModule.domainTable !== 'function') {
    throw new Error('evolution: platform storage-domain package is missing defineDomain/domainTable')
  }
  if (zodModule.z === undefined) throw new Error('evolution: zod is not available')
  const record = zodModule.z.object({ text: zodModule.z.string() })
  const spec = domainModule.defineDomain({
    name: 'dsh-evolution-store',
    version: 1,
    layout: 'per-record',
    tables: {
      head: domainModule.domainTable(record),
      commits: domainModule.domainTable(record),
      objects: domainModule.domainTable(record),
    },
  })
  return new DomainKernelStorage(await service.open(spec))
}

/** Mount one storage-domain runtime and its command/tool/route surfaces. */
export async function mountEvolution(ctx: HostContextLike, config: HostPluginConfig = {}): Promise<EvolutionHost> {
  const commands = ctx.get('commands') as CommandsLike | undefined
  const tools = ctx.get('tools') as ToolsLike | undefined
  const connection = ctx.get('connection') as ConnectionLike | undefined
  if (commands === undefined) throw new Error('evolution: commands service is not mounted')
  if (tools === undefined) throw new Error('evolution: tools service is not mounted')
  if (connection === undefined) throw new Error('evolution: connection service is not mounted')

  const storage = config.domain === undefined ? await openDomainStorage(ctx) : new DomainKernelStorage(config.domain)
  const root = resolveRoot(ctx, config)
  const lock = config.lock ?? await platformFileLock()
  const fence: FencePort = new PlatformFence(
    async (path, body, options) => await lock(path, body, options) as never,
    config.lockPath ?? `${root}.lock`,
  )
  const routes = {
    register(route: { readonly method: 'GET' | 'POST'; readonly path: string; handler(request: unknown): Promise<unknown> }) {
      const register = connection.fetch?.register ?? connection.register
      if (register === undefined) throw new Error('evolution: connection fetch.register is not mounted')
      const dispose = register.call(connection.fetch ?? connection, {
        path: `/api/dsh-evolution${route.path}`,
        methods: [route.method],
        requestBody: 'buffered',
        fetch: async (request: Request) => {
          const url = new URL(request.url)
          const query = Object.fromEntries(url.searchParams) as Record<string, string | undefined>
          let body: unknown
          if (request.method === 'POST') {
            try {
              body = await request.json() as unknown
            } catch {
              body = undefined
            }
          }
          const result = await route.handler({
            method: route.method,
            path: route.path,
            query,
            ...(body === undefined ? {} : { body }),
          })
          return Response.json(result)
        },
      })
      return () => { void dispose() }
    },
  }
  const host = await startEvolutionHost({
    storage,
    fence,
    commands: { register: definition => commands.register(definition) },
    tools: { register: definition => tools.register(definition) },
    routes,
  }, root)
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => async () => {
      await host.dispose()
      await storage.close()
    })
  }
  return host
}

export const name = 'evolution'
export const inject = ['commands', 'tools', 'connection', 'profileContext', 'storageDomain']

export async function apply(ctx: HostContextLike, config: HostPluginConfig = {}): Promise<void> {
  await mountEvolution(ctx, config)
}
