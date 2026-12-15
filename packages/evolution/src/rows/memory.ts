/**
 * `memory` capability row (all + host): MemoryService over the shared home. `modelTool` is per-install
 * config (all=true, host=false in the bundle patches); `files.enabled` and the budget keys are read from
 * `memory.*` / `review.*` via the shared live config port. The `memory` model tool itself is G3 (tools
 * port); this row wires the real service (`evolutionMemory`).
 */
import { MemoryService } from '../domain/memory/memory-service.ts'
import { runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-memory'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  ctx.provide('evolutionMemory', new MemoryService(host.home, { config: host.config, now: host.now }))
}
