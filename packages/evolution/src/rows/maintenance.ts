/**
 * `maintenance` capability row (all + host): `maintenance_probe`, `/evolution maintain` and the
 * report/handoff path are G3. The row registers a typed unavailable record instead of a fake scan.
 */
import { runtimeOf, unavailable, type RowContext } from './row-kit.ts'

export const name = 'evolution-maintenance'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  runtimeOf(ctx)
  ctx.provide('evolutionMaintenance', unavailable('maintenance', 'maintenance_probe and maintain reports are not implemented in this scaffold (G3)'))
}
