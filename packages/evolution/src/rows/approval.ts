/**
 * `approval` capability row (all + host, `approval.enabled=false` by default = auto): the pending-proposal
 * queue, workbench card and `/evolution approve|reject|pending` surface are G3. The row reads the live
 * `approval.enabled` flag and registers a typed unavailable record; with approval off, writes already apply
 * directly through WritePolicy (no queue involved), which is the shipped default behavior.
 */
import { runtimeOf, unavailable, type RowContext } from './row-kit.ts'

export const name = 'evolution-approval'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const enabled = host.config.get<unknown>('approval.enabled') !== false
  ctx.provide('evolutionApproval', unavailable('approval', enabled
    ? 'approval is enabled in config, but the pending-proposal queue is not implemented in this scaffold (G3)'
    : 'approval is off (approval.enabled=false): writes apply directly through WritePolicy; the pending-proposal queue is not implemented in this scaffold (G3)'))
}
