/**
 * Data overview: the whole skill library as one sortable, read-only table.
 *
 * The page owns presentation state (query/filter/sort), never transport rules. Its only write-like
 * action is "open this skill", which switches the workbench to the existing detail view; the table
 * itself mutates nothing.
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client
 */
import { createElement, useEffect, useMemo, useRef, useState } from 'react'
import { DataTable, DATA_TABLE_CSS, type DataTableColumn } from '@deepseek-ai/dsh-evolution-client-kit'
import type { SkillStatsFilter, SkillStatsRow, SkillStatsSnapshot, SkillStatsSortKey } from '@deepseek-ai/dsh-evolution-core/skills'
import { filterRows, sortRows } from './table-model.ts'
import type { WorkbenchDataState } from './WorkbenchStore.ts'
import { lastAtText, numberText, rateText, statusKey, statusTone } from './stats-format.ts'

/** The data and callbacks the stats page consumes; no service handle. */
export interface StatsFace {
  readonly t: (key: string) => string
  readonly loadStats: () => Promise<SkillStatsSnapshot>
  /** Increments when the workbench's shared stats resource is invalidated. */
  readonly statsRevision?: number
  /** Controlled table state; the workbench store owns query/filter/sort/scroll. */
  readonly view: WorkbenchDataState
  readonly onView: (patch: Partial<WorkbenchDataState>) => void
  readonly layout: 'wide' | 'medium' | 'narrow'
  readonly openSkill: (name: string) => void
  readonly onOrganize: () => void
}

type LoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly snapshot: SkillStatsSnapshot }
  | { readonly status: 'failed'; readonly message: string }

const FILTERS: readonly { readonly id: SkillStatsFilter; readonly key: string }[] = [
  { id: 'all', key: 'stats.filter.all' },
  { id: 'attention', key: 'stats.filter.attention' },
  { id: 'recent', key: 'stats.filter.recent' },
]

const SORT_OPTIONS: readonly { readonly key: SkillStatsSortKey; readonly label: string }[] = [
  { key: 'bodyChars', label: 'stats.col.body' },
  { key: 'bodyTokens', label: 'stats.col.bodyTokens' },
  { key: 'viewCount30d', label: 'stats.col.loads30d' },
  { key: 'negativeFeedback30d', label: 'stats.col.negativeFeedback30d' },
  { key: 'feedbackRate30d', label: 'stats.col.feedbackRate' },
  { key: 'lastAt', label: 'stats.col.lastAt' },
  { key: 'name', label: 'stats.col.skill' },
]

/**
 * Render the stats page.
 * @param face - copy and the one stats read, plus the skill-open navigation callback.
 * @returns the whole page body.
 */
export function StatsPage(face: StatsFace): ReturnType<typeof createElement> {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [refreshFailure, setRefreshFailure] = useState<string | undefined>(undefined)
  const [retryToken, setRetryToken] = useState(0)
  const layout = face.layout
  const tableRef = useRef<HTMLDivElement | null>(null)
  const hiddenInMedium = new Set(['supportFiles', 'versions', 'viewCount', 'feedbackRate30d', 'lastAt'])
  const query = face.view.query
  const filter = face.view.filter
  const sort = face.view.sort

  useEffect(() => {
    let live = true
    // Keep the current table (and its scroll position) while a refresh is in flight; only a first
    // load has no data to preserve.
    setLoad(current => current.status === 'ready' ? current : { status: 'loading' })
    void face.loadStats().then(snapshot => {
      if (!live) return
      setRefreshFailure(undefined)
      setLoad({ status: 'ready', snapshot })
    }).catch((error: unknown) => {
      if (!live) return
      const message = error instanceof Error ? error.message : String(error)
      // F3: a failed REFRESH keeps the last good table but must not pretend it is fresh.
      setRefreshFailure(message)
      setLoad(current => current.status === 'ready' ? current : { status: 'failed', message })
    })
    return () => { live = false }
  }, [face.loadStats, face.statsRevision, retryToken])

  const snapshot = load.status === 'ready' ? load.snapshot : null
  const visible = useMemo(() => {
    if (snapshot === null) return []
    const needle = query.trim().toLocaleLowerCase()
    const filtered = filterRows(snapshot.rows, filter).filter(row => needle === ''
      || row.name.toLocaleLowerCase().includes(needle)
      || row.description.toLocaleLowerCase().includes(needle))
    return sortRows(filtered, sort.key as SkillStatsSortKey, sort.dir)
  }, [snapshot, query, filter, sort])

  const onSort = (key: string): void => {
    face.onView({ sort: { key, dir: sort.key === key ? (sort.dir === 'asc' ? 'desc' : 'asc') : (key === 'name' ? 'asc' : 'desc') } })
  }

  useEffect(() => {
    const hidden = layout === 'medium' && hiddenInMedium.has(sort.key)
    const unsupported = layout === 'narrow' && !SORT_OPTIONS.some(option => option.key === sort.key)
    if (hidden || unsupported) face.onView({ sort: { key: 'bodyChars', dir: 'desc' } })
  }, [layout, sort.key])

  useEffect(() => {
    const element = tableRef.current?.querySelector<HTMLElement>('.evo-data-scroll')
    if (element === null || element === undefined) return
    element.scrollTop = face.view.scrollTop
    const onScroll = (): void => { face.onView({ scrollTop: element.scrollTop }) }
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => { element.removeEventListener('scroll', onScroll) }
  }, [layout, visible.length])

  const Table = DataTable<SkillStatsRow>
  const allColumns: readonly DataTableColumn<SkillStatsRow>[] = [
    {
      key: 'name',
      label: face.t('stats.col.skill'),
      sortable: true,
      render: row => createElement('div', { className: 'evo-stats-skill' },
        createElement('button', {
          type: 'button',
          className: 'evo-stats-skill-name',
          onClick: () => { face.openSkill(row.name) },
        }, row.name, createElement('span', { className: 'evo-stats-skill-go', 'aria-hidden': 'true' })),
        createElement('div', { className: 'evo-stats-skill-desc' }, row.description || '—')),
    },
    {
      key: 'verdict',
      label: face.t('stats.col.status'),
      sortable: true,
      render: row => createElement('span', { className: 'evo-stats-pill ' + statusTone(row.health?.verdict) }, face.t(statusKey(row.health?.verdict))),
    },
    { key: 'bodyChars', label: face.t('stats.col.body'), align: 'right', sortable: true, render: row => numberText(row.health?.bodyChars ?? null) },
  { key: 'bodyTokens', label: face.t('stats.col.bodyTokens'), align: 'right', sortable: true, render: row => numberText(row.health?.bodyTokens ?? null) },
    { key: 'supportFiles', label: face.t('stats.col.support'), align: 'right', sortable: true, render: row => numberText(row.health?.supportFiles ?? null) },
    { key: 'versions', label: face.t('stats.col.versions'), align: 'right', sortable: true, render: row => numberText(row.versions) },
    { key: 'viewCount', label: face.t('stats.col.loads'), align: 'right', sortable: true, render: row => numberText(row.usage?.viewCount ?? null) },
    { key: 'viewCount30d', label: face.t('stats.col.loads30d'), align: 'right', sortable: true, render: row => numberText(row.usage?.viewCount30d ?? null) },
    { key: 'negativeFeedback30d', label: face.t('stats.col.negativeFeedback30d'), align: 'right', sortable: true, render: row => numberText(row.negativeFeedback30d) },
    { key: 'feedbackRate30d', label: face.t('stats.col.feedbackRate'), align: 'right', sortable: true, render: row => rateText(row.feedbackRate30d) },
    { key: 'lastAt', label: face.t('stats.col.lastAt'), sortable: true, render: row => lastAtText(row.lastChangedAt) },
  ]

  const totals = snapshot?.global.totals
  const successCounts = snapshot?.global.counts
  const successOperations = snapshot?.global.operations ?? []
  const activity = successCounts === null || successCounts === undefined || successOperations.length === 0
    ? null
    : createElement('p', { className: 'evo-stats-activity' },
      face.t('stats.activity') + face.t('stats.colon'),
      successOperations.map(operation => face.t(operation.labelKey) + ' ' + String(successCounts[operation.id])).join(' · '))
  const columns = layout === 'wide' ? allColumns : allColumns.filter(column => !hiddenInMedium.has(column.key))
  const filteredEmpty = snapshot !== null && snapshot.rows.length > 0 && visible.length === 0
  const emptyTitleKey = filteredEmpty ? 'stats.emptyFilter' : 'stats.empty'
  const emptyHintKey = filteredEmpty ? 'stats.filterHint' : 'stats.emptyHint'

  const cards = visible.length === 0
    ? createElement('div', { className: 'evo-stats-empty evo-stats-cards-empty' },
      createElement('strong', null, face.t(emptyTitleKey)),
      createElement('span', null, face.t(emptyHintKey)))
    : createElement('div', { className: 'evo-stats-cards' },
    visible.map(row => createElement('article', { key: row.name, className: 'evo-stats-card' },
      createElement('div', { className: 'evo-stats-card-head' },
        createElement('button', {
          type: 'button',
          className: 'evo-stats-skill-name',
          onClick: () => { face.openSkill(row.name) },
        }, row.name, createElement('span', { className: 'evo-stats-skill-go', 'aria-hidden': 'true' })),
        createElement('span', { className: 'evo-stats-pill ' + statusTone(row.health?.verdict) }, face.t(statusKey(row.health?.verdict)))),
      createElement('p', { className: 'evo-stats-card-desc' }, row.description || '—'),
      createElement('dl', { className: 'evo-stats-card-facts' },
        createElement('div', null, createElement('dt', null, face.t('stats.col.body')), createElement('dd', null, numberText(row.health?.bodyChars ?? null))),
        createElement('div', null, createElement('dt', null, face.t('stats.col.bodyTokens')), createElement('dd', null, numberText(row.health?.bodyTokens ?? null))),
        createElement('div', null, createElement('dt', null, face.t('stats.col.loads30d')), createElement('dd', null, numberText(row.usage?.viewCount30d ?? null))),
        createElement('div', null, createElement('dt', null, face.t('stats.col.negativeFeedback30d')), createElement('dd', null, numberText(row.negativeFeedback30d))),
        createElement('div', null, createElement('dt', null, face.t('stats.col.feedbackRate')), createElement('dd', null, rateText(row.feedbackRate30d))),
        createElement('div', null, createElement('dt', null, face.t('stats.col.lastAt')), createElement('dd', null, lastAtText(row.lastChangedAt)))))))

  const sortControl = layout === 'narrow'
    ? createElement('div', { className: 'evo-stats-sort' },
      createElement('label', null,
        createElement('span', null, face.t('stats.sort')),
        createElement('select', {
          value: sort.key,
          'aria-label': face.t('stats.sort'),
          onChange: (event: { target: { value: string } }) => {
            face.onView({ sort: { key: event.target.value, dir: sort.dir } })
          },
        }, SORT_OPTIONS.map(option => createElement('option', { key: option.key, value: option.key }, face.t(option.label)))),
      ),
      createElement('button', {
        type: 'button',
        className: 'evo-stats-sort-dir',
        'aria-label': face.t(sort.dir === 'asc' ? 'stats.sortAsc' : 'stats.sortDesc'),
        title: face.t(sort.dir === 'asc' ? 'stats.sortAsc' : 'stats.sortDesc'),
        onClick: () => { face.onView({ sort: { key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } }) },
      }, sort.dir === 'asc' ? '↑' : '↓'))
    : null

  const reviews = snapshot?.global.reviews ?? []
  const reviewSummary = snapshot?.global.reviewSummary
  const reviewStatusKey = (status: string): string => status === 'completed'
    ? 'stats.review.status.completed'
    : status === 'partial'
      ? 'stats.review.status.partial'
      : status === 'timeout'
        ? 'stats.review.status.timeout'
        : status === 'aborted'
          ? 'stats.review.status.aborted'
          : 'stats.review.status.failed'
  const summaryItem = (label: string, value: string): ReturnType<typeof createElement> =>
    createElement('span', { className: 'evo-stats-review-metric' },
      createElement('b', null, value),
      createElement('span', null, face.t(label)))
  const reviewSummaryLine = reviewSummary === undefined
    ? null
    : createElement('div', { className: 'evo-stats-reviews-summary' },
      summaryItem('stats.reviews.summary.completed', numberText(reviewSummary.completed)),
      summaryItem('stats.reviews.summary.partial', numberText(reviewSummary.partial)),
      summaryItem('stats.reviews.summary.timeout', numberText(reviewSummary.timeout)),
      summaryItem('stats.reviews.summary.failed', numberText(reviewSummary.failed)),
      reviewSummary.avgRequests === null ? null : summaryItem('stats.reviews.summary.rounds', reviewSummary.avgRequests.toFixed(1)),
      reviewSummary.avgToolCalls === null ? null : summaryItem('stats.reviews.summary.toolCalls', reviewSummary.avgToolCalls.toFixed(1)),
      reviewSummary.hitRoundLimit > 0 ? summaryItem('stats.reviews.summary.truncated', numberText(reviewSummary.hitRoundLimit)) : null)
  const reviewMetric = (label: string, value: number | undefined): ReturnType<typeof createElement> | null => value === undefined
    ? null
    : createElement('span', { className: 'evo-stats-review-metric' },
      createElement('b', null, numberText(value)),
      createElement('span', null, face.t(label)))
  const reviewSection = snapshot === null
    ? null
    : createElement('section', { className: 'evo-stats-reviews', 'aria-label': face.t('stats.reviews.title') },
      createElement('div', { className: 'evo-stats-reviews-head' },
        createElement('h3', null, face.t('stats.reviews.title')),
        createElement('span', null, face.t('stats.reviews.hint'))),
      reviewSummaryLine,
      reviews.length === 0
        ? createElement('p', { className: 'evo-stats-reviews-empty' }, face.t('stats.reviews.empty'))
        : createElement('ul', { className: 'evo-stats-review-list' },
          reviews.map(review => createElement('li', { key: review.reviewId, className: 'evo-stats-review' },
            createElement('span', { className: 'evo-stats-pill ' + (review.status === 'completed' ? 'is-ok' : review.status === 'partial' ? 'is-warn' : 'is-muted') }, face.t(reviewStatusKey(review.status))),
            createElement('span', { className: 'evo-stats-review-kind' }, face.t(review.kind === 'memory' ? 'stats.review.kind.memory' : review.kind === 'combined' ? 'stats.review.kind.combined' : 'stats.review.kind.skill')),
            createElement('span', { className: 'evo-stats-review-time' }, lastAtText(new Date(review.finishedAt).toISOString())),
            reviewMetric('stats.review.requests', review.requests),
            reviewMetric('stats.review.toolCalls', review.toolCalls),
            reviewMetric('stats.review.wait', review.waitCount),
            review.usage === undefined ? null : reviewMetric('stats.review.tokens', review.usage.inputTokens + review.usage.outputTokens),
            review.cacheMiss === true ? createElement('span', { className: 'evo-stats-review-reason' }, face.t('stats.review.cacheMiss')) : null,
            review.hitRoundLimit === true ? createElement('span', { className: 'evo-stats-review-reason' }, face.t('stats.review.truncated')) : null,
            review.partialReason === undefined ? null : createElement('span', { className: 'evo-stats-review-reason' }, review.partialReason),
            review.report !== undefined && review.report.unresolved.length > 0 ? createElement('span', { className: 'evo-stats-review-reason' }, review.report.unresolved.join(' · ')) : null))))

  return createElement('div', { className: 'evo-stats-page' },
    createElement('header', { className: 'evo-stats-hero' },
      createElement('div', null,
        createElement('h2', { className: 'evo-stats-title', tabIndex: -1 }, face.t('stats.title')),
        createElement('p', { className: 'evo-stats-lede' }, face.t('stats.lede'))),
      createElement('button', { type: 'button', className: 'evo-stats-primary', onClick: () => { face.onOrganize() } }, '+ ', face.t('stats.organize'))),
    createElement('div', { className: 'evo-stats-summary' },
      createElement('div', { className: 'evo-stats-stat' }, createElement('span', null, face.t('stats.total.skills')), createElement('b', null, totals === undefined ? '—' : totals.skills.toLocaleString())),
      createElement('div', { className: 'evo-stats-stat is-warn' }, createElement('span', null, face.t('stats.total.attention')), createElement('b', null, totals === undefined ? '—' : totals.needsAttention.toLocaleString())),
      createElement('div', { className: 'evo-stats-stat' }, createElement('span', null, face.t('stats.total.body')), createElement('b', null, totals === undefined ? '—' : numberText(totals.bodyChars))),
      createElement('div', { className: 'evo-stats-stat' }, createElement('span', null, face.t('stats.total.bodyTokens')), createElement('b', null, totals === undefined ? '—' : numberText(totals.bodyTokens))),
      createElement('div', { className: 'evo-stats-stat is-ok' }, createElement('span', null, face.t('stats.total.success')), createElement('b', null, totals?.successes === null || totals === undefined ? '—' : (totals.successes.offload + totals.successes.condense + totals.successes.extract).toLocaleString()))),
    activity,
    reviewSection,
    createElement('div', { className: 'evo-stats-toolbar' },
      createElement('label', { className: 'evo-stats-search' },
        createElement('span', { className: 'evo-stats-search-mark', 'aria-hidden': 'true' }),
        createElement('input', {
          value: query,
          onChange: (event: { target: { value: string } }) => { face.onView({ query: event.target.value }) },
          placeholder: face.t('stats.search'),
          'aria-label': face.t('stats.search'),
        })),
      createElement('div', { className: 'evo-stats-filters', role: 'group', 'aria-label': face.t('stats.filter.label') },
        FILTERS.map(entry => createElement('button', {
          key: entry.id,
          type: 'button',
          className: 'evo-stats-filter' + (filter === entry.id ? ' is-active' : ''),
          'aria-pressed': filter === entry.id ? 'true' : 'false',
          onClick: () => { face.onView({ filter: entry.id }) },
        }, face.t(entry.key)))),
      sortControl),
    load.status === 'failed'
      ? createElement('div', { className: 'evo-stats-failure' }, face.t('stats.failed') + face.t('stats.colon') + load.message)
      : load.status === 'loading'
        ? createElement('div', { className: 'evo-stats-loading' }, face.t('loading'))
        : createElement('div', { className: 'evo-stats-table-card', ref: tableRef },
          refreshFailure === undefined ? null : createElement('div', { className: 'evo-stats-refresh-failure', role: 'status' },
            createElement('span', null, face.t('stats.failed') + face.t('stats.colon') + refreshFailure),
            createElement('button', { type: 'button', className: 'evo-stats-refresh-retry', onClick: () => { setRetryToken(current => current + 1) } }, face.t('refresh'))),
          createElement('div', { className: 'evo-stats-table-head' },
            createElement('strong', null, face.t('stats.tableTitle')),
            createElement('span', null, face.t('stats.tableHint'))),
          createElement('p', { className: 'evo-stats-window-note' }, face.t('stats.windowNote')),
          layout === 'narrow' || visible.length === 0
            ? cards
            : createElement(Table, {
              rows: visible,
              columns,
              rowKey: (row: SkillStatsRow) => row.name,
              sort,
              onSort,
              caption: face.t('stats.tableTitle'),
              empty: createElement('div', { className: 'evo-stats-empty' },
                createElement('strong', null, face.t(emptyTitleKey)),
                createElement('span', null, face.t(emptyHintKey))),
            })))
}

/** Page styles; tokenVars is applied by the workbench shell. */
export const STATS_CSS = [
  DATA_TABLE_CSS,
  '.evo-stats-page{display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;padding:24px 26px;overflow:auto;gap:16px}',
  '.evo-stats-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:24px}',
  '.evo-stats-eyebrow{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--evo-accent-base);font-weight:700;margin-bottom:7px}',
  '.evo-stats-title{margin:0;font-size:24px;line-height:1.2;font-weight:700;color:var(--dsw-alias-label-primary,#20261f)}',
  '.evo-stats-title:focus-visible{outline:var(--evo-focus-ring,2px solid #2f6b58);outline-offset:2px}',
  '.evo-stats-lede{margin:7px 0 0;max-width:680px;color:var(--dsw-alias-label-secondary,#6f766d);font-size:13px;line-height:1.6}',
  '.evo-stats-primary{flex:0 0 auto;height:38px;padding:0 14px;border:0;border-radius:9px;background:var(--evo-accent-base);color:var(--dsw-alias-label-primary-inverted);font:inherit;font-size:12.5px;font-weight:650;cursor:pointer}',
  '.evo-stats-primary:focus-visible{outline:var(--evo-focus-ring,2px solid #2f6b58);outline-offset:2px}',
  '.evo-stats-summary{display:flex;flex-wrap:wrap;gap:8px}',
  '.evo-stats-stat{display:flex;align-items:center;justify-content:space-between;gap:18px;min-width:132px;padding:9px 12px;border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff)}',
  '.evo-stats-stat span{font-size:11px;color:var(--dsw-alias-label-tertiary,#9aa096)}',
  '.evo-stats-stat b{font-size:16px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#20261f)}',
  '.evo-stats-stat.is-warn b{color:var(--evo-warn-base)}',
  '.evo-stats-stat.is-ok b{color:var(--evo-accent-base)}',
  '.evo-stats-reviews{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff)}',
  '.evo-stats-reviews-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}',
  '.evo-stats-reviews-head h3{margin:0;font-size:12.5px;font-weight:650;color:var(--dsw-alias-label-primary,#20261f)}',
  '.evo-stats-reviews-head span,.evo-stats-reviews-empty{color:var(--dsw-alias-label-tertiary,#9aa096);font-size:10.5px}',
  '.evo-stats-reviews-empty{margin:0}',
  '.evo-stats-review-list{display:flex;flex-direction:column;gap:5px;margin:0;padding:0;list-style:none}',
  '.evo-stats-review{display:flex;align-items:center;gap:8px;min-width:0;font-size:11px;color:var(--dsw-alias-label-secondary,#6f766d)}',
  '.evo-stats-review-kind{font-weight:600;color:var(--dsw-alias-label-primary,#20261f)}',
  '.evo-stats-review-time{color:var(--dsw-alias-label-tertiary,#9aa096);font-variant-numeric:tabular-nums}',
  '.evo-stats-review-reason{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--evo-warn-base)}',
  '.evo-stats-reviews-summary{display:flex;align-items:center;gap:10px;flex-wrap:wrap;color:var(--dsw-alias-label-tertiary,#9aa096);font-size:10.5px;font-variant-numeric:tabular-nums}',
  '.evo-stats-review-metric{display:inline-flex;align-items:baseline;gap:3px;color:var(--dsw-alias-label-tertiary,#9aa096);font-variant-numeric:tabular-nums}',
  '.evo-stats-review-metric b{font-weight:600;color:var(--dsw-alias-label-secondary,#6f766d)}',
  '.evo-stats-activity{margin:-6px 0 0;color:var(--dsw-alias-label-tertiary,#9aa096);font-size:10.5px;line-height:1.5}',
  '.evo-stats-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  '.evo-stats-search{display:flex;align-items:center;gap:7px;flex:1 1 240px;height:36px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-tertiary,#9aa096)}',
  '.evo-stats-search-mark{font-size:16px}',
  '.evo-stats-search-mark::before{content:"⌕"}',
  '.evo-stats-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary,#20261f);font:inherit;font-size:12px}',
  '.evo-stats-filters{display:flex;gap:5px}',
  '.evo-stats-sort{display:flex;align-items:center;gap:4px;flex:0 0 auto}',
  '.evo-stats-sort label{display:flex;align-items:center;gap:4px;color:var(--dsw-alias-label-tertiary,#9aa096);font-size:10.5px;white-space:nowrap}',
  '.evo-stats-sort select{height:30px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:7px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#20261f);font:inherit;font-size:11px}',
  '.evo-stats-sort-dir{width:30px;height:30px;border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:7px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#6f766d);font:inherit;font-size:13px;cursor:pointer}',
  '.evo-stats-filter{height:32px;padding:0 11px;border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:8px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#6f766d);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer}',
  '.evo-stats-filter.is-active{border-color:#bdd3c8;background:var(--evo-accent-weak);color:var(--evo-accent-base)}',
  '.evo-stats-filter:focus-visible,.evo-stats-skill-name:focus-visible{outline:var(--evo-focus-ring,2px solid #2f6b58);outline-offset:2px}',
  '.evo-stats-refresh-failure{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l1,#f0eee8);background:var(--dsw-alias-bg-warning,#fff8e6);color:var(--dsw-alias-label-secondary,#6f766d);font-size:11.5px}',
  '.evo-stats-refresh-retry{border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:2px 8px}',
  '.evo-stats-table-card{border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:var(--evo-radius-card);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden;min-height:0}',
  '.evo-stats-table-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1,#f0eee8)}',
  '.evo-stats-table-head strong{font-size:12px;font-weight:650;color:var(--dsw-alias-label-primary,#20261f)}',
  '.evo-stats-table-head span{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#9aa096)}',
  '.evo-stats-skill{display:flex;flex-direction:column;gap:2px;min-width:220px}',
  '.evo-stats-skill-name{align-self:flex-start;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-primary,#20261f);font:inherit;font-size:12px;font-weight:650;text-align:left;cursor:pointer;border-bottom:1px solid transparent}',
  '.evo-stats-skill-name:hover{color:var(--evo-accent-base);border-bottom-color:#bdd3c8}',
  '.evo-stats-skill-go{margin-left:4px;font-size:9px;color:var(--dsw-alias-label-tertiary,#9aa096);opacity:.65}',
  '.evo-stats-skill-go::after{content:"↗"}',
  '.evo-stats-skill-desc{max-width:300px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-tertiary,#9aa096);font-size:10.5px}',
  '.evo-stats-pill{display:inline-flex;align-items:center;height:19px;padding:0 7px;border-radius:999px;font-size:10px;font-weight:650;white-space:nowrap}',
  '.evo-stats-pill.is-warn{background:#fbf0e7;color:#b26a3c}',
  '.evo-stats-pill.is-ok{background:#e7f0eb;color:#2f6b58}',
  '.evo-stats-pill.is-muted{background:#f1f0eb;color:#868a80}',
  '.evo-stats-loading,.evo-stats-failure{padding:32px 16px;border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:10px;text-align:center;color:var(--dsw-alias-label-secondary,#6f766d);font-size:12px}',
  '.evo-stats-failure{color:#a5482b;border-color:#efd6c9;background:#fbf6f2}',
  '.evo-stats-empty{display:flex;flex-direction:column;gap:4px;align-items:center}',
  '.evo-stats-empty strong{font-size:12px;font-weight:650;color:var(--dsw-alias-label-secondary,#6f766d)}',
  '.evo-stats-window-note{margin:0;padding:6px 12px;color:var(--dsw-alias-label-tertiary,#9aa096);font-size:10.5px;line-height:1.5;border-bottom:1px solid var(--dsw-alias-border-l1,#f0eee8);background:var(--dsw-alias-bg-layer-2,#faf9f5)}',
  '.evo-stats-cards{display:flex;flex-direction:column;gap:8px;padding:10px}',
  '.evo-stats-cards-empty{padding:28px 16px}',
  '.evo-stats-card{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2,#e5e2da);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff)}',
  '.evo-stats-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px}',
  '.evo-stats-card-desc{margin:0;color:var(--dsw-alias-label-tertiary,#9aa096);font-size:11px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
  '.evo-stats-card-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px;margin:0}',
  '.evo-stats-card-facts div{display:flex;align-items:baseline;justify-content:space-between;gap:8px;border-bottom:1px dashed var(--dsw-alias-border-l1,#f0eee8);padding-bottom:4px}',
  '.evo-stats-card-facts dt{margin:0;color:var(--dsw-alias-label-tertiary,#9aa096);font-size:10.5px;white-space:nowrap}',
  '.evo-stats-card-facts dd{margin:0;color:var(--dsw-alias-label-primary,#20261f);font-size:11.5px;font-variant-numeric:tabular-nums}',
  '.evo-stats-table-card .evo-data-table{min-width:0}',
  '@media (max-width:760px){.evo-stats-page{padding:16px}.evo-stats-hero{align-items:flex-start;flex-direction:column}.evo-stats-title{font-size:20px}}',
].join('')







