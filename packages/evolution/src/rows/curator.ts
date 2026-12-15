/**
 * `curator` capability row (all + host): automatic/manual scan, archive/restore plans and the curator
 * command surface are G3. The row registers a typed unavailable record instead of a fake curator run.
 */
import { runtimeOf, unavailable, type RowContext } from './row-kit.ts'

export const name = 'evolution-curator'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  runtimeOf(ctx)
  ctx.provide('evolutionCurator', unavailable('curator', 'curator scan/archive/restore plans are not implemented in this scaffold (G3)'))
}
