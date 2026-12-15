/**
 * `@deepseek-ai/dsh-evolution/runtime` export: the runtime entry row (all + host).
 * Assembly lives in `rows/runtime.ts` (kernel, lock, root resolution, write/history handlers, `evolution`
 * service); this root entry only exposes the row module shape to the loader.
 */
export { apply, inject, name } from './rows/runtime.ts'
