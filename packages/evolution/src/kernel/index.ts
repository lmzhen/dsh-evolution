/**
 * Kernel public entry: the only module domains may import for persistence.
 *
 * @module @lmzhen/dsh-evolution/kernel
 */

export * from './errors.ts'
export * from './types.ts'
export * from './canonical.ts'
export * from './commit.ts'
export * from './fs.ts'
export * from './storage.ts'
export * from './domain-storage.ts'
export * from './tree.ts'
export * from './platform.ts'
export { FileKernel, MemoryKernel, Kernel } from './memory.ts'
export type { FaultPoint, KernelHooks, KernelOptions } from './memory.ts'
