/** Real host plugin: structural adapters over public platform services. */

import { isAbsolute, normalize } from 'node:path'
import { PlatformFence } from '../kernel/platform.ts'
import { NodeFsPort } from '../kernel/node-fs.ts'
import { startEvolutionHost, type EvolutionHost } from './start.ts'
import type { FencePort, FsPort } from '../kernel/index.ts'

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
  /** Absolute store root; defaults to `<profileContext.home>/dsh-evolution`. */
  readonly root?: string
  readonly lockPath?: string
  /** Test/host override; defaults to the plugin-owned NodeFsPort. */
  readonly fs?: FsPort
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
  if (config.root !== undefined) {
    if (!isAbsolute(config.root)) throw new Error('evolution: config.root must be absolute')
    return normalize(config.root).replace(/[\\/]+$/, '')
  }
  const profile = ctx.get('profileContext') as ProfileContextLike | undefined
  if (profile === undefined || typeof profile.home !== 'string' || profile.home.length === 0) {
    throw new Error('evolution: config.root is required when profileContext.home is unavailable')
  }
  return normalize(`${profile.home.replace(/[\\/]+$/, '')}/dsh-evolution`)
}

/** Mount one file-backed runtime and its command/tool/route surfaces. */
export async function mountEvolution(ctx: HostContextLike, config: HostPluginConfig = {}): Promise<EvolutionHost> {
  const commands = ctx.get('commands') as CommandsLike | undefined
  const tools = ctx.get('tools') as ToolsLike | undefined
  const connection = ctx.get('connection') as ConnectionLike | undefined
  if (commands === undefined) throw new Error('evolution: commands service is not mounted')
  if (tools === undefined) throw new Error('evolution: tools service is not mounted')
  if (connection === undefined) throw new Error('evolution: connection service is not mounted')

  const fs = config.fs ?? new NodeFsPort()
  const root = resolveRoot(ctx, config)
  const lock = config.lock ?? await platformFileLock()
  const fence: FencePort = new PlatformFence(
    async (path, body, options) => await lock(path, body, options) as never,
    config.lockPath ?? `${root}.writer`,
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
            return Response.json({ error: { code: 'evolution-operation-failed', message } }, { status: 400 })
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
    commands: { register: definition => commands.register(definition) },
    tools: { register: definition => tools.register(definition) },
    routes,
  }, root)
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => async () => { await host.dispose() })
  }
  return host
}

export const name = 'evolution'
export const inject = ['commands', 'tools', 'connection', 'profileContext']

export async function apply(ctx: HostContextLike, config: HostPluginConfig = {}): Promise<void> {
  await mountEvolution(ctx, config)
}
