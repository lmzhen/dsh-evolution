/**
 * Kernel public entry: the only module domains may import for persistence.
 *
 * @module @lmzhen/dsh-evolution/kernel
 */

export * from './errors.ts'
export * from './types.ts'
export * from './canonical.ts'
export { MemoryKernel } from './memory.ts'
export type { FaultPoint, KernelHooks, MemoryKernelOptions } from './memory.ts'
