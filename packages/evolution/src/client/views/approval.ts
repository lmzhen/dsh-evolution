/**
 * Approval: the pending-write queue. Each row shows what would be written (title/summary, kind,
 * age, operation count, expiry), lets the reader open the full multi-file diff first, and only
 * then approve / reject / cancel. A stale row offers restage; a refused approve marks the row
 * stale with the same recovery. Approve asks once more only when `approvalConfirm` is not
 * explicitly `auto` (the registry default is auto; an unreadable seat stays on the safe ask side).
 */
import { createElement, useEffect, useState, type ReactNode } from 'react'
import type { ApprovalPreviewData, ApprovalRow } from '../../shared/contract.ts'
import type { ViewFace } from '../context.ts'
import { formatDateTime, approvalAgeText } from '../format.ts'
import { translate } from '../i18n/index.ts'
import { useAction, useArmed, useResource, useSeat, type ActionController, type ArmedState } from '../ui/hooks.ts'
import { Badge, EmptyState, FailureBlock, NoticeLine, Pager, PreviewFiles, Spinner, Tabs, ViewHead, cx, tryKey } from '../ui/primitives.ts'

const PAGE_SIZE = 15

type Decision = 'approve' | 'reject' | 'cancel'

function kindLabel(face: ViewFace, kind: string): string {
  if (kind.startsWith('skill')) return face.t('approvalKindSkill')
  if (kind.startsWith('memory')) return face.t('approvalKindMemory')
  if (kind.startsWith('merge')) return face.t('nav.merge')
  return face.t('approvalKindCapability')
}


function riskOf(row: ApprovalRow): string | undefined {
  const raw = (row as unknown as { risk?: unknown }).risk
  return raw === 'low' || raw === 'medium' || raw === 'high' ? raw : undefined
}

function PreviewPanel(props: { readonly face: ViewFace; readonly id: string }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry } = useResource(face.store, 'approval.preview:' + props.id, () => face.api.query('approval.preview', { id: props.id }))
  if (resource?.data === undefined) {
    if (resource?.phase === 'failed' && resource.failure !== undefined) {
    return createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, mode: 'load', onRetry: retry, retryLabel: t('approvalRetry') })
    }
    return createElement('p', { className: 'evo-muted', role: 'status' }, t('approvalPreviewReading'))
  }
  const data: ApprovalPreviewData = resource.data
  if (!data.available) {
    const hint = data.code === 'STALE' || data.code === 'PROPOSAL_STALE' ? t('approvalStale') : ''
    return createElement('div', { className: 'evo-preview-empty' },
      createElement('p', { className: 'evo-muted' }, t('approvalPreviewNone') + data.reason),
      hint === '' ? null : createElement('p', { className: 'evo-muted evo-small' }, hint),
    )
  }
  return createElement('div', { className: 'evo-preview-panel' },
    createElement(PreviewFiles, { t, lang: face.lang, files: data.files, truncated: data.truncated, totalFiles: data.totalFiles }),
  )
}

interface RowItemProps {
  readonly face: ViewFace
  readonly row: ApprovalRow
  readonly busyAction: 'approve' | 'reject' | 'cancel' | 'restage' | null
  readonly confirmMode: 'auto' | 'ask'
  readonly armed: boolean
  readonly stale: boolean
  readonly open: boolean
  readonly onTogglePreview: () => void
  readonly onApprove: () => void
  readonly onConfirm: () => void
  readonly onDisarm: () => void
  readonly onReject: () => void
  readonly onCancel: () => void
  readonly onRestage: () => void
}

function RowFacts(props: { readonly face: ViewFace; readonly row: ApprovalRow }): ReactNode {
  const { face, row } = props
  const { t } = face
  const now = face.now()
  const risk = riskOf(row)
  const facts: ReactNode[] = [
    createElement('span', { key: 'kind', className: 'evo-fact-chip' }, [t('approvalFactKind'), kindLabel(face, row.kind)].join(' · ')),
    createElement('span', { key: 'age', className: 'evo-fact-chip' }, [t('approvalFactAge'), approvalAgeText(t, row.createdAt, now)].join(' · ')),
    createElement('span', { key: 'ops', className: 'evo-fact-chip' }, t('approval.operationCount', { n: row.operationCount })),
  ]
  if (row.expiresAt !== undefined && row.expiresAt !== null) {
    facts.push(createElement('span', { key: 'expires', className: 'evo-fact-chip' }, row.expired === true ? t('approval.expired') : t('approval.expires', { at: formatDateTime(row.expiresAt) })))
  }
  if (risk !== undefined) {
    facts.push(createElement('span', { key: 'risk', className: 'evo-fact-chip' }, [t('approval.risk'), translate(face.lang, 'approval.risk.' + risk)].join(' · ')))
  }
  return createElement('div', { className: 'evo-row-facts' }, ...facts)
}

function RowActions(props: RowItemProps): ReactNode {
  const { face, row, busyAction, armed, stale } = props
  const { t } = face
  const actions = row.actions ?? []
  const expired = row.expired === true
  const busy = busyAction !== null
  if (expired) return createElement('p', { className: 'evo-muted evo-small' }, t('approval.expiredHint'))
  if (armed) {
    return createElement('div', { className: 'evo-row-actions' },
      createElement('span', { className: 'evo-confirm-text' }, t('approvalConfirmNamed', { n: row.title })),
      createElement('button', { type: 'button', className: 'evo-btn evo-btn-primary', disabled: busy !== null, onClick: props.onConfirm }, t('approvalConfirmYes')),
      createElement('button', { type: 'button', className: 'evo-btn', disabled: busy !== null, onClick: props.onDisarm }, t('approvalConfirmNo')),
    )
  }
  const buttons: ReactNode[] = []
  if (stale) {
    buttons.push(createElement('button', { key: 'restage', type: 'button', className: 'evo-btn evo-btn-primary', disabled: busy, onClick: props.onRestage }, busyAction === 'restage' ? t('approvalRestaging') : t('approvalRestage')))
  } else if (actions.includes('approve') && row.applicable) {
    buttons.push(createElement('button', { key: 'approve', type: 'button', className: 'evo-btn evo-btn-primary', disabled: busy, onClick: props.onApprove }, busyAction === 'approve' ? t('approvalApproving') : t('approvalApprove')))
  }
  if (actions.includes('reject')) {
    buttons.push(createElement('button', { key: 'reject', type: 'button', className: 'evo-btn', disabled: busy, onClick: props.onReject }, busyAction === 'reject' ? t('approvalRejecting') : t('approvalReject')))
  }
  if (actions.includes('cancel')) {
    buttons.push(createElement('button', { key: 'cancel', type: 'button', className: 'evo-btn', disabled: busy, onClick: props.onCancel }, busyAction === 'cancel' ? t('approval.cancelling') : t('approval.cancel')))
  }
  buttons.push(createElement('button', { key: 'preview', type: 'button', className: 'evo-btn', onClick: props.onTogglePreview }, props.open ? t('approvalPreviewClose') : t('approvalPreview')))
  return createElement('div', { className: 'evo-row-actions' }, ...buttons)
}

function ApprovalRowItem(props: RowItemProps): ReactNode {
  const { face, row, stale, open } = props
  const { t } = face
  const staleNow = stale || (row as unknown as { stale?: boolean }).stale === true
  return createElement('li', { className: cx('evo-approval-row', row.expired === true && 'evo-row-expired') },
    createElement('div', { className: 'evo-approval-head' },
      createElement('p', { className: 'evo-approval-title' }, row.title),
      row.expired === true ? createElement(Badge, { tone: 'unknown' }, t('approval.expired')) : createElement(Badge, { tone: 'info' }, t('approval.status.pending')),
    ),
    createElement(RowFacts, { face, row }),
    row.summary !== undefined && row.summary !== '' && row.summary !== row.title
      ? createElement('details', { className: 'evo-details' },
        createElement('summary', { className: 'evo-muted evo-small' }, t('approvalRawSummary')),
        createElement('p', { className: 'evo-small' }, row.summary),
      )
      : null,
    row.applicable === false ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, t('approval.notApplicable')) : null,
    staleNow && row.expired !== true ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, t('approvalStale') + ' ' + t('approval.staleHint')) : null,
    createElement(RowActions, { ...props, stale: staleNow }),
    open ? createElement(PreviewPanel, { face, id: row.id }) : null,
  )
}

interface ApprovalListProps {
  readonly face: ViewFace
  readonly shown: readonly ApprovalRow[]
  readonly filteredCount: number
  readonly busy: string | null
  readonly confirmMode: 'auto' | 'ask'
  readonly armed: ArmedState
  readonly staleIds: readonly string[]
  readonly openId: string | null
  readonly onOpen: (id: string | null) => void
  readonly onApprove: (row: ApprovalRow) => void
  readonly onDecide: (row: ApprovalRow, decision: Decision) => void
  readonly onRestage: (row: ApprovalRow) => void
  readonly onMore: () => void
}

function ApprovalList(props: ApprovalListProps): ReactNode {
  const { face, shown, busy, confirmMode, armed, staleIds, openId } = props
  const { t } = face
  return createElement('div', null,
    createElement('ul', { className: 'evo-approval-list' }, shown.map(row => createElement(ApprovalRowItem, {
      key: row.id,
      face,
      row,
      busyAction: (['approve', 'reject', 'cancel', 'restage'] as const).find(name => busy === name + ':' + row.id) ?? null,
      confirmMode,
      armed: armed.isArmed(row.id),
      stale: staleIds.includes(row.id),
      open: openId === row.id,
      onTogglePreview: () => { props.onOpen(openId === row.id ? null : row.id) },
      onApprove: () => { props.onApprove(row) },
      onConfirm: () => { props.onDecide(row, 'approve') },
      onDisarm: armed.disarm,
      onReject: () => { props.onDecide(row, 'reject') },
      onCancel: () => { props.onDecide(row, 'cancel') },
      onRestage: () => { props.onRestage(row) },
    }))),
    createElement(Pager, {
      t, shown: shown.length, total: props.filteredCount, hasMore: shown.length < props.filteredCount,
      onMore: props.onMore,
    }),
  )
}

/** Decide / restage commands for the queue: one action key per row, stale refusals marked for restage. */
function useApprovalActions(face: ViewFace, action: ActionController, armed: ArmedState, onStale: (id: string) => void, onDecided: (id: string) => void): {
  readonly decide: (row: ApprovalRow, decision: Decision) => void
  readonly restage: (row: ApprovalRow) => void
} {
  const { t } = face
  const decide = (row: ApprovalRow, decision: Decision): void => {
    const doneKey = decision === 'approve' ? 'approval.decided.approve' : decision === 'reject' ? 'approval.decided.reject' : 'approval.decided.cancel'
    void action.run(decision + ':' + row.id, () => face.api.command(('approval.' + decision) as 'approval.approve' | 'approval.reject' | 'approval.cancel', { id: row.id }), () => {
      armed.disarm()
      action.setNotice({ tone: 'ok', text: t(doneKey) })
      face.store.invalidate(['approval.', 'overview', 'merge.'])
      onDecided(row.id)
    }, failure => { if (failure.code === 'STALE_VERSION') onStale(row.id) })
  }
  const restage = (row: ApprovalRow): void => {
    void action.run('restage:' + row.id, () => face.api.command('approval.restage', { id: row.id }), () => {
      action.setNotice({ tone: 'ok', text: t('approval.decided.restage') })
      face.store.invalidate(['approval.'])
      onDecided(row.id)
    }, failure => { if (failure.code === 'STALE_VERSION') onStale(row.id) })
  }
  return { decide, restage }
}

/** The approval view. */
export function ApprovalView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'approval.pending', () => face.api.query('approval.pending', { status: 'all' }))
  const action = useAction(face.lang)
  const armed = useArmed()
  const [filter, setFilter] = useState<'all' | 'expired'>('all')
  const [visible, setVisible] = useState(PAGE_SIZE)
  const [openId, setOpenId] = useState<string | null>(null)
  const [staleIds, setStaleIds] = useState<readonly string[]>([])
  const seat = useSeat(face)
  const confirmForm = seat()?.get('approval')
  const [, bump] = useState(0)
  useEffect(() => confirmForm?.subscribe(() => { bump(n => n + 1) }), [confirmForm])
  const confirmMode: 'auto' | 'ask' = confirmForm?.getSnapshot().value?.approvalConfirm === 'auto' ? 'auto' : 'ask'
  const rows = resource?.data?.rows ?? []
  const expiredRows = rows.filter(row => row.expired === true)
  const filtered = filter === 'expired' ? expiredRows : rows
  const shown = filtered.slice(0, visible)
  const markStale = (id: string): void => { setStaleIds(previous => previous.includes(id) ? previous : [...previous, id]) }
  const clearStale = (id: string): void => { setStaleIds(previous => previous.filter(item => item !== id)) }
  const { decide, restage } = useApprovalActions(face, action, armed, markStale, id => { setOpenId(previous => previous === id ? null : previous); clearStale(id) })
  const onApprove = (row: ApprovalRow): void => { if (confirmMode === 'ask') armed.arm(row.id); else decide(row, 'approve') }
  const busy = resource?.refreshing === true
  const head = createElement(ViewHead, {
    title: t('approvalTitle'),
    lede: t('approval.lede'),
    actions: createElement('button', { type: 'button', className: 'evo-btn', disabled: busy, onClick: refresh }, busy ? t('common.loading') : t('common.refresh')),
  })
  if (resource?.data === undefined) {
    const body = resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, retryLabel: t('approvalRetry') })
      : createElement(Spinner, { t, label: t('approvalLoading') })
    return createElement('div', { className: 'evo-view' }, head, body)
  }
  let body: ReactNode
  if (rows.length === 0) {
    body = createElement(EmptyState, {
      title: t('approvalEmpty'),
      hint: t('approvalEmptyDescription'),
      tone: 'ok',
      action: { label: t('approvalRefresh'), onClick: refresh, busy },
      secondary: { label: t('approvalHistory'), onClick: () => { face.openView('skills') } },
    })
  } else if (filtered.length === 0) {
    body = createElement(EmptyState, { title: t('approval.emptyFilter'), action: { label: t('approval.all'), onClick: () => { setFilter('all') } } })
  } else {
    body = createElement(ApprovalList, {
      face, shown, filteredCount: filtered.length, busy: action.busy, confirmMode, armed, staleIds, openId,
      onOpen: setOpenId, onApprove, onDecide: decide, onRestage: restage,
      onMore: () => { setVisible(count => count + PAGE_SIZE) },
    })
  }
  return createElement('div', { className: 'evo-view' }, head,
    createElement('div', { className: 'evo-view-body' },
      action.notice === null ? null : createElement(NoticeLine, { notice: action.notice, t }),
      resource?.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh }),
      expiredRows.length > 0
        ? createElement(Tabs, {
          label: t('approvalTitle'), active: filter,
          tabs: [
            { id: 'all', label: t('approval.all'), count: rows.length },
            { id: 'expired', label: t('approval.onlyExpired'), count: expiredRows.length },
          ],
          onSelect: id => { setFilter(id === 'expired' ? 'expired' : 'all'); setVisible(PAGE_SIZE) },
        })
        : null,
      body,
    ),
  )
}

/** Localized label for a protocol status word used by the approval page (kept for tests). */
export function approvalStatusLabel(lang: ViewFace['lang'], status: string): string {
  return tryKey(lang, 'approval.status.' + status, status)
}
