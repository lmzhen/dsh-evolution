/** Composition root for the refactor slice: kernel + domains + operation table. */

import { SkillService } from '../domains/skills/index.ts'
import { StoreFailure, type StoreKernel } from '../kernel/index.ts'
import type { SkillRuntimeContext } from '../surface/context.ts'
import { OperationRegistry } from '../surface/registry.ts'
import { skillOperations } from '../surface/skill-operations.ts'

export interface EvolutionRuntimeOptions {
  readonly now?: () => number
}

export class EvolutionRuntime {
  readonly kernel: StoreKernel
  readonly skills: SkillService
  readonly operations = new OperationRegistry<SkillRuntimeContext>()

  constructor(kernel: StoreKernel, options: EvolutionRuntimeOptions = {}) {
    this.kernel = kernel
    this.skills = new SkillService(kernel, options.now ?? Date.now)
    for (const operation of skillOperations()) this.operations.register(operation)
  }

  async dispatch(id: string, input: unknown): Promise<unknown> {
    const operation = this.operations.get(id)
    if (operation === undefined) throw new StoreFailure('store-invalid-value', 'user', `unknown operation: ${id}`)
    return await operation.run(this, input)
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
  await kernel.converge()
  return new EvolutionRuntime(kernel, options)
}
