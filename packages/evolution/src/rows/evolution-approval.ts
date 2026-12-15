/**
 * `approval` capability row (all + host; `evolution-approval.enabled=false` by default = auto): the real
 * ApprovalService over the kernel Proposal table (10 §6.3/§6.9). There is NO second queue/lease/
 * executing state: the pending list is `home.read.listProposals`, every decision is `home.decide`,
 * TTL expiry is `home.expireProposals`, and an operator approve records write-observed evidence
 * for the plan's own actor (`observeTxWrites`). `evolutionApproval` exposes the service directly:
 * `list/pending/views/view/approve/reject/cancel/decide/expire/counts/release/restage/settings`.
 */
import { ApprovalService } from '../domain/ops/approval.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-approval'
export const inject = ['evolution']
export { approvalConfig as Config } from '../platform/config-schema.ts'

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  ctx.provide('evolutionApproval', new ApprovalService(domainHost(host)))
}
