/**
 * Merge: the four queues (verify / pending / fuse / skipped), each row's pair, rationale and
 * target, a two-sided body preview, the merge history, and the approve / reject decision through
 * `merge.decision`. No command strings are copied here: decisions go through the contract op, and
 * a missing session is reported truthfully ("open a session, or handle it on the Approval page").
 */
import { createElement, useEffect, useState, type ReactNode } from 'react'
import type { MergeRow } from '../../shared/contract.ts'
import { mergeRowView, normalizeMergeView, showExpiredToggle, type MergeRowView } from '../adapters-pages.ts'
import type { ViewFace } from '../context.ts'
import { errorCodeText, type Failure } from '../errors.ts'
import { formatDateTime } from '../format.ts'
import { translate, type MessageKey } from '../i18n/index.ts'
import { useAction, useResource } from '../ui/hooks.ts'
import { Badge, Card, EmptyState, FailureBlock, NoticeLine, Pager, Spinner, Tabs, ViewHead, humanizeKey, tryKey, tabButtonId, tabPanelId } from '../ui/primitives.ts'

type Queue = 'verify' | 'pending' | 'fuse' | 'skipped'
const QUEUES: readonly Queue[] = ['verify', 'pending', 'fuse', 'skipped']
const SESSION_CODES: ReadonlySet<string> = new Set(['SESSION_REQUIRED', 'SESSION_MISSING', 'NEEDS_LIVE_SESSION'])

function targetText(face: ViewFace, row: MergeRowView): string {
  if (row.target === undefined || row.target === '') return face.t('merge.row.target.none')
  const mode = row.mode ?? ''
  if (mode === 'merge-into-existing') return face.t('merge.row.mode.merge-into-existing', { name: row.target })
  if (mode === 'create-umbrella') return face.t('merge.row.mode.create-umbrella', { name: row.target })
  return face.t('merge.row.mode.other', { name: row.target })
}

function historyKindLabel(face: ViewFace, kind: string): string {
  return tryKey(face.lang, 'merge.history.kind.' + kind, humanizeKey(kind))
}

function historyReasonLabel(face: ViewFace, reason: string | undefined): string | undefined {
  if (reason === undefined || reason === '') return undefined
  return tryKey(face.lang, 'merge.history.reason.' + reason, reason)
}

function MergeSide(props: { readonly face: ViewFace; readonly row: MergeRowView; readonly side: 'a' | 'b' }): ReactNode {
  const { face, row, side } = props
  const { t } = face
  const name = side === 'a' ? row.a : row.b
  const body = useResource(face.store, 'merge.body:' + row.id + ':' + side + ':' + (name ?? ''), () => face.api.query('merge.body', { id: row.id, name: name ?? '', side }))
  const label = side === 'a' ? t('merge.pair.a') : t('merge.pair.b')
  let content: ReactNode
  if (body.resource?.data === undefined) {
    content = body.resource?.phase === 'failed' && body.resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: body.resource.failure, onRetry: body.retry, mode: 'load' })
      : createElement('p', { className: 'evo-muted', role: 'status' }, t('merge.pair.loading'))
  } else {
    const data = body.resource.data
    content = createElement('div', null,
      data.text === '' ? createElement('p', { className: 'evo-muted' }, t('merge.body.empty')) : createElement('pre', { className: 'evo-pre evo-merge-body' }, data.text),
      data.truncated === true ? createElement('p', { className: 'evo-muted evo-small' }, t('merge.pair.truncated')) : null,
    )
  }
  return createElement('div', { className: 'evo-merge-side' },
    createElement('h4', { className: 'evo-subtitle' }, name === undefined ? label : label + ' · ' + name),
    content,
  )
}

function PairPanel(props: { readonly face: ViewFace; readonly row: MergeRowView; readonly onClose: () => void }): ReactNode {
  const { face, row } = props
  const { t } = face
  return createElement('div', { className: 'evo-pair-panel' },
    createElement('div', { className: 'evo-pair-head' },
      createElement('span', { className: 'evo-subtitle' }, t('merge.pair.title')),
      createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', onClick: props.onClose }, t('merge.pair.close')),
    ),
    createElement('div', { className: 'evo-pair-grid' },
      row.a === undefined ? null : createElement(MergeSide, { face, row, side: 'a' }),
      row.b === undefined ? null : createElement(MergeSide, { face, row, side: 'b' }),
    ),
  )
}

interface RowCardProps {
  readonly face: ViewFace
  readonly row: MergeRowView
  readonly busyAction: string | null
  readonly open: boolean
  readonly onToggleOpen: () => void
  readonly onDecide: (row: MergeRowView, verb: 'approve' | 'reject') => void
}

function RowFacts(props: { readonly face: ViewFace; readonly row: MergeRowView }): ReactNode {
  const { face, row } = props
  const { t } = face
  const facts: ReactNode[] = [createElement('span', { key: 'target', className: 'evo-fact-chip' }, targetText(face, row))]
  if (row.confidence !== undefined) facts.push(createElement('span', { key: 'confidence', className: 'evo-fact-chip' }, [t('merge.row.confidence'), String(Math.round(row.confidence * 100) / 100)].join(' · ')))
  if (row.createdAt !== undefined) facts.push(createElement('span', { key: 'createdAt', className: 'evo-fact-chip' }, t('merge.row.createdAt', { at: formatDateTime(row.createdAt) })))
  if (row.expiresAt !== undefined && row.expiresAt !== null) facts.push(createElement('span', { key: 'expires', className: 'evo-fact-chip' }, row.expired ? t('merge.row.expired') : t('merge.row.expires', { at: formatDateTime(row.expiresAt) })))
  return createElement('div', { className: 'evo-row-facts' }, ...facts)
}

function RowFooter(props: RowCardProps): ReactNode {
  const { face, row, busyAction, open } = props
  const { t } = face
  const canDecide = row.queue === 'pending' && !row.expired
  const approveKey = 'decide:' + row.id + ':approve'
  const rejectKey = 'decide:' + row.id + ':reject'
  return createElement('div', { className: 'evo-row-actions' },
    canDecide
      ? createElement('button', { type: 'button', className: 'evo-btn evo-btn-primary', disabled: busyAction !== null, onClick: () => { props.onDecide(row, 'approve') } }, busyAction === approveKey ? t('merge.decide.pending') : t('merge.decision.approve'))
      : null,
    canDecide
      ? createElement('button', { type: 'button', className: 'evo-btn', disabled: busyAction !== null, onClick: () => { props.onDecide(row, 'reject') } }, busyAction === rejectKey ? t('merge.decide.pending') : t('merge.decision.reject'))
      : null,
    row.a === undefined && row.b === undefined ? null : createElement('button', { type: 'button', className: 'evo-btn evo-btn-ghost', onClick: props.onToggleOpen }, open ? t('merge.pair.close') : t('merge.row.viewBoth')),
  )
}

function MergeRowCard(props: RowCardProps): ReactNode {
  const { face, row, open } = props
  const { t } = face
  const title = row.names.length > 0 ? t('merge.row.pair', { a: row.names[0] ?? '', b: row.names[1] ?? '' }) : (row.expired ? t('merge.row.expired') + ' · ' + row.id : row.id)
  return createElement('li', { className: row.expired ? 'evo-merge-row evo-row-expired' : 'evo-merge-row' },
    createElement('div', { className: 'evo-merge-head' },
      createElement('p', { className: 'evo-merge-title' }, title),
      row.expired ? createElement(Badge, { tone: 'unknown' }, t('merge.row.expired')) : null,
      row.stage === undefined ? null : createElement(Badge, { tone: 'info' }, tryKey(face.lang, 'merge.stage.' + row.stage, humanizeKey(row.stage))),
    ),
    row.summary === undefined ? createElement('p', { className: 'evo-muted' }, t('merge.row.noSummary')) : createElement('p', { className: 'evo-merge-summary' }, row.summary),
    row.rationale === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, [t('merge.row.rationale'), row.rationale].join(' · ')),
    createElement(RowFacts, { face, row }),
    row.failure !== undefined && row.failure !== null && String(row.failure) !== '' ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, [t('merge.row.failure'), String(row.failure)].join(' · ')) : null,
    row.reason !== undefined && row.reason !== null && row.reason !== 'ttl_expired' && row.reason !== '' ? createElement('p', { className: 'evo-muted evo-small' }, [t('merge.row.reason'), row.reason].join(' · ')) : null,
    row.expired ? createElement('p', { className: 'evo-muted evo-small' }, t('merge.actions.none')) : null,
    createElement(RowFooter, { ...props, open }),
    open ? createElement(PairPanel, { face, row, onClose: props.onToggleOpen }) : null,
  )
}

interface RowsPaneProps {
  readonly face: ViewFace
  readonly queue: Queue
  readonly expiredOnly: boolean
  readonly busyAction: string | null
  readonly onDecide: (row: MergeRowView, verb: 'approve' | 'reject') => void
}

function RowsPane(props: RowsPaneProps): ReactNode {
  const { face, queue, expiredOnly } = props
  const { t } = face
  const params = expiredOnly ? { queue: 'pending' as const, expired: true } : { queue }
  const { resource, retry, refresh } = useResource(face.store, 'merge.rows:' + queue + ':' + (expiredOnly ? 'expired' : 'current'), () => face.api.query('merge.rows', params))
  const [openId, setOpenId] = useState<string | null>(null)
  const page = resource?.data
  const firstRows = page === undefined ? [] : page.rows.map((row: MergeRow) => mergeRowView(row))
  const pageKey = page === undefined ? '' : `${page.readAt}:${page.nextCursor ?? ''}:${page.rows.map((row: MergeRow) => row.id).join(',')}`
  const [stored, setStored] = useState<{ key: string; rows: readonly MergeRowView[]; next: string | null; loading: boolean; failure: Failure | null }>({ key: '', rows: [], next: null, loading: false, failure: null })
  const pager = stored.key === pageKey ? stored : { key: pageKey, rows: [] as readonly MergeRowView[], next: page?.nextCursor ?? null, loading: false, failure: null }
  useEffect(() => { setStored(previous => previous.key === pageKey ? previous : { key: pageKey, rows: [], next: page?.nextCursor ?? null, loading: false, failure: null }) }, [pageKey])
  const rows = [...firstRows, ...pager.rows]
  const loadingMore = pager.loading
  const moreFailure = pager.failure
  const loadMore = async (): Promise<void> => {
    const from = pager.next
    if (from === null || loadingMore) return
    setStored(previous => previous.key === pageKey ? { ...previous, loading: true, failure: null } : previous)
    const result = await face.api.query('merge.rows', expiredOnly ? { queue: 'pending', expired: true, cursor: from } : { queue, cursor: from })
    if (!result.ok) { setStored(previous => previous.key === pageKey ? { ...previous, loading: false, failure: result.failure } : previous); return }
    const appended = result.data.rows.map((row: MergeRow) => mergeRowView(row))
    setStored(previous => {
      if (previous.key !== pageKey) return previous
      const seen = new Set([...firstRows.map(row => row.id), ...previous.rows.map(row => row.id)])
      return { key: pageKey, rows: [...previous.rows, ...appended.filter(row => !seen.has(row.id))], next: result.data.nextCursor ?? null, loading: false, failure: null }
    })
  }
  if (page === undefined) {
    return resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, hint: t('merge.unavailable') })
      : createElement(Spinner, { t })
  }
  const emptyHint = t('merge.empty.scope')
  if (rows.length === 0) {
    const lastFailure = resource?.lastFailure
    return createElement('div', null,
      lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: lastFailure, onRetry: refresh }),
      createElement(EmptyState, {
        title: t(('merge.empty.' + queue) as MessageKey),
        ...(queue === 'verify' || queue === 'pending' ? { hint: emptyHint } : {}),
        action: { label: t('common.refresh'), onClick: refresh, busy: resource?.refreshing === true },
      }),
    )
  }
  const hasMore = pager.next !== null
  const lastFailure = resource?.lastFailure
  return createElement('div', null,
    lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: lastFailure, onRetry: refresh }),
    moreFailure === null ? null : createElement(FailureBlock, { t, lang: face.lang, failure: moreFailure, mode: 'load' }),
    createElement('ul', { className: 'evo-merge-list' }, rows.map(row => createElement(MergeRowCard, {
      key: row.id,
      face,
      row,
      busyAction: props.busyAction,
      open: openId === row.id,
      onToggleOpen: () => { setOpenId(openId === row.id ? null : row.id) },
      onDecide: props.onDecide,
    }))),
    hasMore
      ? createElement(Pager, { t, shown: rows.length, hasMore: true, loadingMore, onMore: () => { void loadMore() } })
      : null,
  )
}

function HistoryPanel(props: { readonly face: ViewFace; readonly onClose: () => void }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry } = useResource(face.store, 'merge.history', () => face.api.query('merge.history'))
  let body: ReactNode
  if (resource?.data === undefined) {
    body = resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry })
      : createElement(Spinner, { t })
  } else if (resource.data.items.length === 0) {
    body = createElement('p', { className: 'evo-muted' }, t('merge.history.empty'))
  } else {
    body = createElement('ul', { className: 'evo-plain-list' }, resource.data.items.map((item, index) => {
      const reason = historyReasonLabel(face, item.reason)
      return createElement('li', { key: item.name + ':' + String(index), className: 'evo-row' },
        createElement('div', { className: 'evo-row-main' },
          createElement('span', { className: 'evo-row-name' }, item.name),
          createElement(Badge, { tone: item.kind === 'merged' ? 'ok' : 'neutral' }, historyKindLabel(face, item.kind)),
          item.lastVersion === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('merge.history.version', { n: item.lastVersion })),
          item.archivedAt === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('merge.history.archivedAt', { date: formatDateTime(item.archivedAt) })),
        ),
        reason === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, t('merge.row.reason') + ' · ' + reason),
      )
    }))
  }
  return createElement(Card, {
    title: t('merge.history.title'),
    actions: createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', onClick: props.onClose }, t('merge.history.close')),
  }, body)
}

/** The merge view. */
export function MergeView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const viewQuery = useResource(face.store, 'merge.view', () => face.api.query('merge.view'))
  const action = useAction(face.lang)
  const [queue, setQueue] = useState<Queue>('pending')
  const [expiredOnly, setExpiredOnly] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [sessionHint, setSessionHint] = useState(false)
  const view = viewQuery.resource?.data === undefined ? undefined : normalizeMergeView(viewQuery.resource.data)
  const busy = viewQuery.resource?.refreshing === true
  const refreshAll = (): void => { viewQuery.refresh(); face.store.invalidate(['merge.rows:']) }
  const head = createElement(ViewHead, {
    title: t('merge.title'),
    lede: t('merge.lede'),
    actions: [
      createElement('button', { key: 'history', type: 'button', className: 'evo-btn', onClick: () => { setHistoryOpen(!historyOpen) } }, historyOpen ? t('merge.history.close') : t('merge.history.open')),
      createElement('button', { key: 'refresh', type: 'button', className: 'evo-btn', disabled: busy, onClick: refreshAll }, busy ? t('common.loading') : t('common.refresh')),
    ],
  })
  if (view === undefined) {
    const body = viewQuery.resource?.phase === 'failed' && viewQuery.resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: viewQuery.resource.failure, onRetry: viewQuery.retry, hint: t('merge.unavailable') })
      : createElement(Spinner, { t })
    return createElement('div', { className: 'evo-view' }, head, body)
  }
  const decide = (row: MergeRowView, verb: 'approve' | 'reject'): void => {
    const key = 'decide:' + row.id + ':' + verb
    const sessionId = face.sessionId()
    const params = sessionId === undefined ? { rowId: row.id, verb } : { rowId: row.id, verb, sessionId }
    const onBad = (code: string | undefined, message: string | undefined): void => {
      if (code !== undefined && SESSION_CODES.has(code)) {
        setSessionHint(true)
        action.setNotice({ tone: 'error', text: translate(face.lang, 'error.code.SESSION_REQUIRED') })
        return
      }
      action.setNotice({ tone: 'error', text: errorCodeText(face.lang, code ?? 'UNKNOWN') + (message === undefined || message === '' ? '' : ' · ' + message) })
    }
    void action.run(key, () => face.api.command('merge.decision', params), data => {
      if (data.ok !== true) { onBad(data.code, data.message); return }
      setSessionHint(false)
      action.setNotice({ tone: 'ok', text: t(verb === 'approve' ? 'merge.decide.approved' : 'merge.decide.rejected') })
      face.store.invalidate(['merge.', 'approval.', 'overview'])
    }, failure => { if (failure.code !== undefined && SESSION_CODES.has(failure.code)) setSessionHint(true) })
  }
  const tabs = QUEUES.map(id => ({ id, label: t(('merge.tab.' + id) as MessageKey), count: view.counts[id] }))
  return createElement('div', { className: 'evo-view' }, head,
    createElement('div', { className: 'evo-view-body' },
      action.notice === null ? null : createElement(NoticeLine, { notice: action.notice, t }),
      sessionHint ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, t('merge.session.note')) : null,
      viewQuery.resource?.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: viewQuery.resource.lastFailure, onRetry: viewQuery.refresh }),
      view.degraded.length > 0 ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, t('merge.degraded') + ' ' + view.degraded.join(' · ')) : null,
      view.notes.length > 0 ? createElement('p', { className: 'evo-muted evo-small' }, view.notes.join(' · ')) : null,
      createElement('div', { className: 'evo-queue-bar' },
        createElement(Tabs, {
          label: t('merge.title'), active: queue, tabs, variant: 'underline',
          onSelect: id => { const next = QUEUES.includes(id as Queue) ? (id as Queue) : 'pending'; setQueue(next); if (next !== 'pending') setExpiredOnly(false) },
        }),
        showExpiredToggle(queue, view.counts.pending, view.expired.length)
          ? createElement('div', { className: 'evo-toolbar' },
            view.expired.length > 0 ? createElement('span', { className: 'evo-muted evo-small' }, t('merge.count', { n: view.expired.length })) : null,
            createElement('button', { type: 'button', className: 'evo-queue-filter', onClick: () => { setExpiredOnly(!expiredOnly) } }, expiredOnly ? t('merge.showAll') : t('merge.expiredOnly')),
          )
          : null,
      ),
      historyOpen ? createElement(HistoryPanel, { face, onClose: () => { setHistoryOpen(false) } }) : null,
      createElement('div', { role: 'tabpanel', id: tabPanelId(t('merge.title')), 'aria-labelledby': tabButtonId(t('merge.title'), queue), tabIndex: 0 },
        createElement(RowsPane, {
          key: queue + ':' + (expiredOnly ? 'expired' : 'current'),
          face, queue, expiredOnly, busyAction: action.busy, onDecide: decide,
        }),
      ),
    ),
  )
}
