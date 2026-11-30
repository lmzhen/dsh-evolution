/**
 * Compatibility entry for the one serial queue; the implementation lives in
 * `concurrency/serial.ts` (B5). New code imports from the package root or the
 * concurrency module, never a second copy.
 * @module @deepseek-ai/dsh-evolution-core/serial
 */
export { makeSerialQueue } from './concurrency/serial.ts'
