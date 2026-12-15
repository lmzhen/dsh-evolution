/**
 * Overview: what needs the reader's decision first, then the state of each capability. One
 * `overview` query; a count that the server reports as `null` means its service is unavailable
 * and reads as "not available", never as zero (failure ≠ empty).
 */
import { createElement, type ReactNode } from 'react'
import type { OverviewData } from '../../shared/contract.ts'
import type { ViewFace, WorkbenchViewId } from '../context.ts'
import type { MessageKey } from '../i18n/index.ts'
import type { Translate } from '../i18n/index.ts'
import { useResource } from '../ui/hooks.ts'
import { Badge, Card, FailureBlock, Spinner, ViewHead, cx } from '../ui/primitives.ts'

interface TileSpec {
  readonly id: WorkbenchViewId
  readonly count: number | null
  readonly labelKey: MessageKey
  readonly hintKey: MessageKey
  readonly unavailableKey?: MessageKey
}

function tilesOf(data: OverviewData): TileSpec[] {
  return [
    { id: 'skills', count: data.skills, labelKey: 'overview.count.skills', hintKey: 'overview.count.skills.hint' },
    { id: 'memory', count: data.memoryEntries, labelKey: 'overview.count.memory', hintKey: 'overview.count.memory.hint', unavailableKey: 'memory.unavailable' },
    { id: 'approval', count: data.pendingApprovals, labelKey: 'overview.count.approval', hintKey: 'overview.count.approval.hint' },
    { id: 'merge', count: data.mergePending, labelKey: 'overview.count.merge', hintKey: 'overview.count.merge.hint', unavailableKey: 'merge.unavailable' },
    { id: 'review', count: data.reviewFindings, labelKey: 'overview.count.review', hintKey: 'overview.count.review.hint', unavailableKey: 'review.unavailable' },
    { id: 'health', count: data.healthWarn, labelKey: 'overview.count.health', hintKey: 'overview.count.health.hint' },
  ]
}

function attentionOf(data: OverviewData): TileSpec[] {
  return tilesOf(data).filter(tile => typeof tile.count === 'number' && tile.count > 0)
}

function Tile(props: { readonly face: ViewFace; readonly tile: TileSpec }): ReactNode {
  const { face, tile } = props
  const count = tile.count
  return createElement('button', {
    type: 'button',
    className: cx('evo-tile', count !== null && count > 0 && 'evo-tile-attention'),
    onClick: () => { face.openView(tile.id) },
  },
    createElement('span', { className: 'evo-tile-label' }, face.t(tile.labelKey)),
    createElement('span', { className: 'evo-tile-value' }, count === null ? '—' : String(count)),
    createElement('span', { className: 'evo-muted evo-small' }, count === null && tile.unavailableKey !== undefined ? face.t(tile.unavailableKey) : face.t(tile.hintKey)),
    count === null ? null : createElement('span', { className: 'evo-tile-open evo-small' }, face.t('overview.open') + ' →'),
  )
}

function AttentionStrip(props: { readonly face: ViewFace; readonly items: readonly TileSpec[] }): ReactNode {
  const { face, items } = props
  if (items.length === 0) {
    return createElement('p', { className: 'evo-ok-line' }, face.t('overview.quiet'))
  }
  return createElement(Card, {
    title: face.t('overview.attention'),
    role: 'status',
    className: 'evo-attention-card',
  }, createElement('div', { className: 'evo-attention-list' },
    items.map(item => createElement('button', {
      key: item.id,
      type: 'button',
      className: 'evo-attention-item',
      onClick: () => { face.openView(item.id) },
    },
      createElement('span', null, face.t(item.labelKey)),
      createElement(Badge, { tone: 'warn' }, String(item.count)),
      createElement('span', { className: 'evo-muted evo-small' }, face.t(item.hintKey)),
    )),
  ))
}

function TileGrid(props: { readonly face: ViewFace; readonly data: OverviewData }): ReactNode {
  const { face, data } = props
  return createElement('div', { className: 'evo-tiles' },
    tilesOf(data).map(tile => createElement(Tile, { key: tile.id, face, tile })),
  )
}

/** The overview view. */
export function OverviewView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'overview', () => face.api.query('overview'))
  const data = resource?.data
  const busyRefresh = resource?.refreshing === true
  const head = createElement(ViewHead, {
    title: t('overview.title'),
    lede: t('overview.lede'),
    actions: createElement('button', { type: 'button', className: 'evo-btn', disabled: busyRefresh, onClick: refresh }, busyRefresh ? t('common.loading') : t('common.refresh')),
  })
  let body: ReactNode
  if (data === undefined && resource?.phase === 'failed' && resource.failure !== undefined) {
    body = createElement(FailureBlock, {
      t, lang: face.lang, failure: resource.failure, onRetry: retry,
      hint: t('overview.unavailable'),
    })
  } else if (data === undefined) {
    body = createElement(Spinner, { t })
  } else {
    const attention = attentionOf(data)
    body = createElement('div', { className: 'evo-overview-body' },
      resource?.lastFailure === undefined ? null : createElement(FailureBlock, {
        t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh, mode: 'load',
      }),
      createElement(AttentionStrip, { face, items: attention }),
      createElement(TileGrid, { face, data }),
    )
  }
  return createElement('div', { className: 'evo-view' }, head, body)
}

/** Exported for the shell's attention badge (pending + merge counts are independent, see landing). */
export function overviewAttentionText(t: Translate, count: number): string {
  return t('nav.attention') + ' · ' + String(count)
}
