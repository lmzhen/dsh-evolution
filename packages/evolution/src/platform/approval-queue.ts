/** Approval queue projection: the server is the one authority for row status and legal actions. */
import type { ApprovalAction, ApprovalPendingData, ApprovalRow } from '../shared/contract.ts'
import { optEnum } from './op-kit.ts'
import type { ApiDeps, ProposalLike } from './routes.ts'

export function toApprovalRow(proposal: ProposalLike, now: number): ApprovalRow {
  const plan = proposal.plan
  const stale = proposal.status === 'stale'
  const expiresAt = proposal.expiresAt ?? null
  const expired = !stale && expiresAt !== null && now > expiresAt
  const actions: ApprovalAction[] = stale
    ? []
    : expired || !proposal.applicable || plan === null ? ['reject', 'cancel'] : ['approve', 'reject', 'cancel']
  return {
    id: proposal.proposalId, kind: proposal.kind, title: plan?.title ?? proposal.kind,
    summary: plan?.summary ?? plan?.title ?? proposal.kind, status: stale ? 'stale' : 'pending',
    createdAt: proposal.createdAt, ...(expiresAt === null ? {} : { expiresAt }), expired,
    applicable: proposal.applicable, operationCount: Array.isArray(plan?.ops) ? plan.ops.length : 0, actions,
  }
}

export function queryApprovalPending(deps: ApiDeps, params: Record<string, unknown>): ApprovalPendingData {
  const status = optEnum(params, 'status', ['pending', 'executing', 'all'] as const) ?? 'pending'
  if (status === 'executing') return { rows: [] }
  const now = deps.now()
  const rows = deps.home.read((reader) => {
    const pending = reader.listProposals({ status: 'pending', limit: 500 })
    const proposals = status === 'all' ? [...pending, ...reader.listProposals({ status: 'stale', limit: 500 })] : pending
    return proposals.map((proposal) => toApprovalRow(proposal, now))
      .filter((row) => status === 'all' || (!row.expired && row.status === 'pending'))
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 500)
  })
  return { rows }
}
