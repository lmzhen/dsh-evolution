/** Composition root for the refactor slice: kernel + domains + operation table. */

import { ActivityService } from '../domains/activity/index.ts'
import { CurationService } from '../domains/curation/index.ts'
import { DiscoveryService } from '../domains/discovery/index.ts'
import { MemoryService } from '../domains/memory/index.ts'
import { MergeService } from '../domains/merge/index.ts'
import { SkillService } from '../domains/skills/index.ts'
import { UsageService } from '../domains/usage/index.ts'
import { FileKernel, Kernel, StoreFailure, type FencePort, type FsPort, type KernelStorage, type StoreKernel } from '../kernel/index.ts'
import type { EvolutionContext } from '../surface/context.ts'
import { validateInput } from '../surface/schemas.ts'
import { CommandRouter } from '../surface/command-router.ts'
import { OperationRegistry, type RouteRequest } from '../surface/registry.ts'
import { RouteRouter } from '../surface/route-router.ts'
import { curationOperations } from '../surface/curation-operations.ts'
import { dataOperations } from '../surface/data-operations.ts'
import { mergeOperations } from '../surface/merge-operations.ts'
import { skillOperations } from '../surface/skill-operations.ts'

export interface EvolutionRuntimeOptions {
  readonly now?: () => number
  readonly newId?: () => string
}

export class EvolutionRuntime {
  readonly kernel: StoreKernel
  readonly skills: SkillService
  readonly merge: MergeService
  readonly curation: CurationService
  readonly discovery: DiscoveryService
  readonly activity: ActivityService
  readonly memory: MemoryService
  readonly usage: UsageService
  readonly operations = new OperationRegistry<EvolutionContext>()
  readonly commands: CommandRouter<EvolutionContext>
  readonly routes: RouteRouter<EvolutionContext>

  constructor(kernel: StoreKernel, options: EvolutionRuntimeOptions = {}) {
    this.kernel = kernel
    this.skills = new SkillService(kernel, options.now ?? Date.now)
    this.merge = new MergeService(kernel, {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.newId === undefined ? {} : { newId: options.newId }),
    })
    this.curation = new CurationService(kernel, {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.newId === undefined ? {} : { newId: options.newId }),
    })
    this.discovery = new DiscoveryService(kernel, {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.newId === undefined ? {} : { newId: options.newId }),
    })
    this.activity = new ActivityService(kernel, {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.newId === undefined ? {} : { newId: options.newId }),
    })
    this.memory = new MemoryService(kernel, {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.newId === undefined ? {} : { newId: options.newId }),
    })
    this.usage = new UsageService(kernel, options.now === undefined ? {} : { now: options.now })
    for (const operation of skillOperations()) this.operations.register(operation)
    for (const operation of mergeOperations()) this.operations.register(operation)
    for (const operation of curationOperations()) this.operations.register(operation)
    for (const operation of dataOperations()) this.operations.register(operation)
    this.commands = new CommandRouter(this.operations, (id, input) => this.dispatch(id, input))
    this.routes = new RouteRouter(this.operations, (id, input) => this.dispatch(id, input))
  }

  async dispatch(id: string, input: unknown): Promise<unknown> {
    const operation = this.operations.get(id)
    if (operation === undefined) throw new StoreFailure('store-invalid-value', 'user', `unknown operation: ${id}`)
    const parameters = operation.surfaces.tool?.parameters
    if (parameters !== undefined) validateInput(parameters, input)
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await operation.run(this, input)
      } catch (error) {
        const headConflict = error instanceof StoreFailure
          && error.code === 'store-conflict'
          && error.context?.actual !== undefined
        if (!headConflict || attempt >= 3) throw error
      }
    }
  }

  async dispatchCommand(group: string, rawInput: string): Promise<unknown> {
    return (await this.commands.dispatch(group, rawInput)).result
  }

  /** Recovery entry: validate store, then close non-terminal merge runs. */
  async converge(): Promise<void> {
    await this.kernel.converge()
    await this.merge.interruptRunning()
  }

  async dispatchRoute<Request extends RouteRequest>(request: Request): Promise<unknown> {
    return (await this.routes.dispatch(request)).result
  }

  async dispose(): Promise<void> {
    await this.kernel.close()
  }
}

export async function createEvolutionRuntime(
  kernel: StoreKernel,
  options: EvolutionRuntimeOptions = {},
): Promise<EvolutionRuntime> {
  await kernel.bootstrap()
  const runtime = new EvolutionRuntime(kernel, options)
  await runtime.converge()
  return runtime
}

/** Storage-domain composition: platform KV is the medium, no ctx.fs writes. */
export async function createStorageEvolutionRuntime(
  storage: KernelStorage,
  fence: FencePort,
  options: EvolutionRuntimeOptions = {},
): Promise<EvolutionRuntime> {
  const kernel = new Kernel(storage, {
    home: 'storage-domain',
    fence,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  return await createEvolutionRuntime(kernel, options)
}

/** File-backed composition: caller supplies the platform FsPort and writer fence. */
export async function createFileEvolutionRuntime(
  fs: FsPort,
  root: string,
  fence: FencePort,
  options: EvolutionRuntimeOptions = {},
): Promise<EvolutionRuntime> {
  const kernel = new FileKernel(fs, root, {
    fence,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  return await createEvolutionRuntime(kernel, options)
}
