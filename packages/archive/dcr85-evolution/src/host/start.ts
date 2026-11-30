/** One host composition for the file-backed evolution runtime and its surfaces. */

import type { FencePort, FsPort, KernelStorage } from '../kernel/index.ts'
import { createFileEvolutionRuntime, createStorageEvolutionRuntime, type EvolutionRuntime, type EvolutionRuntimeOptions } from '../runtime/runtime.ts'
import { registerEvolutionCommand, type CommandRuntimeLike } from './commands.ts'
import { registerEvolutionRoutes, type RouteRuntimeLike } from './routes.ts'
import { registerEvolutionTools, type ToolRuntimeLike, type ToolSurfaceGroups, type ToolSurfaceMode } from './tools.ts'

export interface EvolutionHostServices {
  readonly fs?: FsPort
  readonly storage?: KernelStorage
  readonly fence: FencePort
  readonly commands: CommandRuntimeLike
  readonly tools: ToolRuntimeLike
  readonly routes: RouteRuntimeLike
  /** Tool registration mode; defaults to core. */
  readonly surface?: ToolSurfaceMode
  /** Group switches; only used by custom mode. */
  readonly groups?: ToolSurfaceGroups
}

export interface EvolutionHost {
  readonly runtime: EvolutionRuntime
  dispose(): Promise<void>
}

/**
 * Compose the file-backed runtime and register command/tool/route surfaces.
 * Caller owns platform service resolution and the runtime root path; this
 * function owns the single disposal chain.
 */
export async function startEvolutionHost(
  services: EvolutionHostServices,
  root: string,
  options: EvolutionRuntimeOptions = {},
): Promise<EvolutionHost> {
  const runtime = services.storage !== undefined
    ? await createStorageEvolutionRuntime(services.storage, services.fence, options)
    : services.fs !== undefined
      ? await createFileEvolutionRuntime(services.fs, root, services.fence, options)
      : (() => { throw new Error('evolution host: either storage or fs is required') })()
  const disposers: Array<() => void | Promise<void>> = []
  try {
    disposers.push(registerEvolutionCommand(services.commands, runtime.commands))
    disposers.push(registerEvolutionTools(services.tools, runtime, services.surface ?? 'core', services.groups ?? {}))
    disposers.push(await registerEvolutionRoutes(services.routes, runtime))
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try { await dispose() } catch { /* preserve the original registration error */ }
    }
    await runtime.dispose()
    throw error
  }
  return {
    runtime,
    async dispose() {
      for (const dispose of disposers.reverse()) {
        try { await dispose() } catch { /* disposal is best-effort */ }
      }
      await runtime.dispose()
    },
  }
}
