/** Real host plugin: structural adapters over public platform services. */

import { mkdir } from 'node:fs/promises'
import { dirname, isAbsolute, normalize } from 'node:path'
import { PlatformFence } from '../kernel/platform.ts'
import { NodeFsPort } from '../kernel/node-fs.ts'
import { startEvolutionHost, type EvolutionHost } from './start.ts'
import type { ToolSurfaceGroups, ToolSurfaceMode } from './tools.ts'
import { StoreCorruptError, StoreFailure, StoreNotInitializedError, StoreUnavailableError, type FencePort, type FsPort } from '../kernel/index.ts'

type FileLock = (path: string, body: () => Promise<unknown>, options?: { readonly waitMs?: number }) => Promise<unknown>

async function platformFileLock(): Promise<FileLock> {
  // Keep the platform dependency dynamic so the product package can compile and
  // unit-test without a platform checkout; production resolves the public package.
  const specifier = '@deepseek-ai/dsh-atomic-write'
  const module = await import(specifier) as { readonly withFileLock?: FileLock }
  if (typeof module.withFileLock !== 'function') throw new Error('evolution: platform atomic-write has no withFileLock')
  return module.withFileLock
}

const mountedContexts = new WeakSet<object>()

export interface HostContextLike {
  get(name: string): unknown
  effect?(effect: () => unknown): void
  logger?: { warn(message: string): void }
}

export interface HostPluginConfig {
  /** Absolute store root; defaults to `<profileContext.home>/dsh-evolution`. */
  readonly root?: string
  readonly lockPath?: string
  /** Test/host override; defaults to the plugin-owned NodeFsPort. */
  readonly fs?: FsPort
  /** Tool surface mode: core (default), full, read-only, off, custom. */
  readonly surface?: ToolSurfaceMode
  /** Group switches; only used by custom mode. */
  readonly groups?: ToolSurfaceGroups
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

function trimRoot(path: string): string {
  const normalized = normalize(path)
  return /^[A-Za-z]:[\\/]$/.test(normalized) ? normalized : normalized.replace(/[\\/]+$/, '')
}

function resolveRoot(ctx: HostContextLike, config: HostPluginConfig): string {
  if (config.root !== undefined) {
    if (!isAbsolute(config.root)) throw new Error('evolution: config.root must be absolute')
    return trimRoot(config.root)
  }
  const profile = ctx.get('profileContext') as ProfileContextLike | undefined
  if (profile === undefined || typeof profile.home !== 'string' || profile.home.length === 0) {
    throw new Error('evolution: config.root is required when profileContext.home is unavailable')
  }
  return trimRoot(`${profile.home.replace(/[\\/]+$/, '')}/dsh-evolution`)
}

/** Mount one file-backed runtime and its command/tool/route surfaces. */
export async function mountEvolution(ctx: HostContextLike, config: HostPluginConfig = {}): Promise<EvolutionHost> {
  if (mountedContexts.has(ctx as object)) throw new Error('evolution: plugin is already mounted on this context')
  mountedContexts.add(ctx as object)
  try {
    return await mountEvolutionUnlocked(ctx, config)
  } catch (error) {
    mountedContexts.delete(ctx as object)
    throw error
  }
}

async function mountEvolutionUnlocked(ctx: HostContextLike, config: HostPluginConfig): Promise<EvolutionHost> {
  const commands = ctx.get('commands') as CommandsLike | undefined
  const tools = ctx.get('tools') as ToolsLike | undefined
  const connection = ctx.get('connection') as ConnectionLike | undefined
  if (commands === undefined) throw new Error('evolution: commands service is not mounted')
  if (tools === undefined) throw new Error('evolution: tools service is not mounted')
  if (connection === undefined) throw new Error('evolution: connection service is not mounted')

  const fs = config.fs ?? new NodeFsPort()
  const root = resolveRoot(ctx, config)
  const lock = config.lock ?? await platformFileLock()
  const lockPath = config.lockPath ?? `${root}.writer`
  if (!isAbsolute(lockPath)) throw new Error('evolution: config.lockPath must be absolute')
  if (config.fs === undefined) await mkdir(dirname(lockPath), { recursive: true })
  const fence: FencePort = new PlatformFence(
    async (path, body, options) => await lock(path, body, options) as never,
    lockPath,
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
          }).catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error)
            const status = error instanceof StoreUnavailableError || error instanceof StoreNotInitializedError ? 503
              : error instanceof StoreCorruptError ? 500
                : error instanceof StoreFailure && error.code === 'store-conflict' ? 409
                  : error instanceof StoreFailure ? 400 : 500
            const code = error instanceof StoreFailure ? error.code : 'evolution-operation-failed'
            return Response.json({ error: { code, message } }, { status })
          })
          if (result instanceof Response) return result
          return Response.json(result === undefined ? null : result)
        },
      })
      return async () => { await dispose() }
    },
  }
  const host = await startEvolutionHost({
    fs,
    fence,
    surface: config.surface ?? 'core',
    groups: config.groups ?? {},
    commands: { register: definition => commands.register(definition) },
    tools: { register: definition => tools.register(definition) },
    routes,
  }, root)
  const dispose = async (): Promise<void> => {
    try {
      await host.dispose()
    } finally {
      mountedContexts.delete(ctx as object)
    }
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => dispose)
  return { runtime: host.runtime, dispose }
}

export const name = 'evolution'
export const inject = ['commands', 'tools', 'connection', 'profileContext']

export async function apply(ctx: HostContextLike, config: HostPluginConfig = {}): Promise<void> {
  await mountEvolution(ctx, config)
}
