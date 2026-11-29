/** One host composition for the file-backed evolution runtime and its surfaces. */

import type { FencePort, FsPort } from '../kernel/index.ts'
import { createFileEvolutionRuntime, type EvolutionRuntime, type EvolutionRuntimeOptions } from '../runtime/runtime.ts'
import { registerEvolutionCommand, type CommandRuntimeLike } from './commands.ts'
import { registerEvolutionRoutes, type RouteRuntimeLike } from './routes.ts'
import { registerEvolutionTools, type ToolRuntimeLike } from './tools.ts'

export interface EvolutionHostServices {
  readonly fs: FsPort
  readonly fence: FencePort
  readonly commands: CommandRuntimeLike
  readonly tools: ToolRuntimeLike
  readonly routes: RouteRuntimeLike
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
  const runtime = await createFileEvolutionRuntime(services.fs, root, services.fence, options)
  const disposers = [
    registerEvolutionCommand(services.commands, runtime.commands),
    registerEvolutionTools(services.tools, runtime),
    registerEvolutionRoutes(services.routes, runtime),
  ]
  return {
    runtime,
    async dispose() {
      for (const dispose of disposers.reverse()) dispose()
      await runtime.dispose()
    },
  }
}
