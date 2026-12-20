/** Pure approval-row state table: which hint and buttons each authoritative row shape may show. */
import type { ApprovalRow } from '../shared/contract.ts'

export type ApprovalControl = 'approve' | 'reject' | 'cancel' | 'restage' | 'preview'
export interface ApprovalPresentation {
  readonly stale: boolean
  readonly expired: boolean
  readonly notApplicable: boolean
  readonly controls: readonly ApprovalControl[]
}

export function approvalPresentation(row: ApprovalRow, locallyStale = false): ApprovalPresentation {
  const expired = row.expired === true
  const stale = !expired && (locallyStale || row.status === 'stale')
  if (stale) return { stale: true, expired: false, notApplicable: false, controls: ['restage', 'preview'] }
  const actions = row.actions ?? []
  if (expired) {
    const controls: ApprovalControl[] = []
    if (actions.includes('reject')) controls.push('reject')
    if (actions.includes('cancel')) controls.push('cancel')
    return { stale: false, expired: true, notApplicable: row.applicable === false, controls }
  }
  const controls: ApprovalControl[] = []
  if (row.applicable && actions.includes('approve')) controls.push('approve')
  if (actions.includes('reject')) controls.push('reject')
  if (actions.includes('cancel')) controls.push('cancel')
  controls.push('preview')
  return { stale: false, expired: false, notApplicable: row.applicable === false, controls }
}
