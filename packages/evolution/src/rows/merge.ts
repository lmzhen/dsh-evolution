/**
 * `merge` capability row (all + host): candidate discovery, authoring, `merge_stage` tool and the merge
 * view are G3. The row registers a typed unavailable record instead of fake candidates or a fake engine.
 */
import { runtimeOf, unavailable, type RowContext } from './row-kit.ts'

export const name = 'evolution-merge'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  runtimeOf(ctx)
  ctx.provide('evolutionMerge', unavailable('merge', 'merge candidates, authoring and the merge_stage tool are not implemented in this scaffold (G3)'))
}
