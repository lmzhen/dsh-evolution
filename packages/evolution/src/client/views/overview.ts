/**
 * Overview: what needs the reader's decision first, then the state of each capability. One
 * `overview` query; a count that the server reports as `null` means its service is unavailable
 * and reads as "not available", never as zero (failure ≠ empty). Every count keeps its original
 * label, hint and "open" affordance; only the visual form follows the paper workbench language.
 */
import { createElement, type ReactNode } from 'react'
import type { OverviewData } from '../../shared/contract.ts'
import type { ViewFace, WorkbenchViewId } from '../context.ts'
import type { MessageKey } from '../i18n/index.ts'
import { useResource } from '../ui/hooks.ts'
import { FailureBlock, Spinner, StatStrip, ViewHead, type StatItem } from '../ui/primitives.ts'

interface TileSpec {
  readonly id: WorkbenchViewId
  readonly count: number | null
  readonly attention: boolean
  readonly labelKey: MessageKey
  readonly hintKey: MessageKey
  readonly unavailableKey?: MessageKey
}

function tilesOf(data: OverviewData): TileSpec[] {
  return [
    { id: 'skills', count: data.skills, attention: false, labelKey: 'overview.count.skills', hintKey: 'overview.count.skills.hint' },
    { id: 'memory', count: data.memoryEntries, attention: false, labelKey: 'overview.count.memory', hintKey: 'overview.count.memory.hint', unavailableKey: 'memory.unavailable' },
    { id: 'approval', count: data.pendingApprovals, attention: true, labelKey: 'overview.count.approval', hintKey: 'overview.count.approval.hint' },
    { id: 'merge', count: data.mergePending, attention: true, labelKey: 'overview.count.merge', hintKey: 'overview.count.merge.hint', unavailableKey: 'merge.unavailable' },
    { id: 'review', count: data.reviewFindings, attention: true, labelKey: 'overview.count.review', hintKey: 'overview.count.review.hint', unavailableKey: 'review.unavailable' },
    { id: 'health', count: data.healthWarn, attention: true, labelKey: 'overview.count.health', hintKey: 'overview.count.health.hint' },
  ]
}

function attentionOf(data: OverviewData): TileSpec[] {
  return tilesOf(data).filter(tile => tile.attention && typeof tile.count === 'number' && tile.count > 0)
}

function AttentionStrip(props: { readonly face: ViewFace; readonly items: readonly TileSpec[] }): ReactNode {
  const { face, items } = props
  if (items.length === 0) return createElement('p', { className: 'evo-ok-line' }, face.t('overview.quiet'))
  return createElement('div', { className: 'evo-attention', role: 'status' },
    createElement('span', { className: 'evo-attention-title' },
      createElement('i', { className: 'evo-attention-dot', 'aria-hidden': 'true' }), face.t('overview.attention'),
    ),
    items.map(item => createElement('button', {
      key: item.id,
      type: 'button',
      className: 'evo-attention-item',
      onClick: () => { face.openView(item.id) },
    }, face.t(item.labelKey) + ' ' + String(item.count) + ' · ' + face.t(item.hintKey))),
  )
}

function statItems(face: ViewFace, data: OverviewData): StatItem[] {
  return tilesOf(data).map(tile => {
    const count = tile.count
    const attention = tile.attention && count !== null && count > 0
    return {
      key: tile.id,
      label: face.t(tile.labelKey),
      value: count === null ? '—' : String(count),
      ...(attention ? { tone: 'warn' as const } : count === 0 ? { tone: 'muted' as const } : {}),
      hint: count === null && tile.unavailableKey !== undefined ? face.t(tile.unavailableKey) : face.t(tile.hintKey),
      ...(count === null ? {} : { openHint: face.t('overview.open') + ' →' }),
      onClick: () => { face.openView(tile.id) },
    }
  })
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
    body = createElement('div', { className: 'evo-view-body' },
      resource?.lastFailure === undefined ? null : createElement(FailureBlock, {
        t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh, mode: 'load',
      }),
      createElement(AttentionStrip, { face, items: attention }),
      createElement(StatStrip, { items: statItems(face, data), ariaLabel: t('overview.title') }),
    )
  }
  return createElement('div', { className: 'evo-view' }, head, body)
}
