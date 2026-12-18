/**
 * `approval` capability row (all + host). The old ApprovalService facade is retired
 * (DCR-12): pending/decide/TTL now go directly through the kernel Proposal APIs
 * (`home.read.listProposals`, `home.decide` with TTL check), so this row
 * only keeps its shipped config schema and contributes no second queue or service.
 */
import type { RowContext } from './row-kit.ts'

export const name = 'evolution-approval'
export const inject = ['evolution']
export { approvalConfig as Config } from '../platform/config-schema.ts'

export function apply(ctx: RowContext): void {
  void ctx
}
