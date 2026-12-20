/**
 * Skills: the list (search, filter, client-side paging) and the detail pane. The list reads
 * `history.skills` once and filters/sorts/pages in memory (the row set is small and bounded);
 * the detail pane reads `skills.detail` + `history.versions` and lets the reader preview a
 * version's diff/body, revert a content version, pin/unpin and archive/restore.
 */
import { createElement, useEffect, useState, type ReactNode } from 'react'
import type { HistorySkillRow } from '../../shared/contract.ts'
import type { ViewFace } from '../context.ts'
import { timeAgoText } from '../format.ts'
import { useResource } from '../ui/hooks.ts'
import { Badge, EmptyState, FailureBlock, Pager, Spinner, Tabs, ViewHead, cx, tabButtonId, tabPanelId } from '../ui/primitives.ts'
import { SkillDetail, toSkillRow, type SkillRowView } from './skill-detail.ts'

type SkillFilter = 'all' | 'attention' | 'pinned' | 'archived'
const PAGE_SIZE = 20

function filterRows(rows: readonly SkillRowView[], filter: SkillFilter, query: string): SkillRowView[] {
  const needle = query.trim().toLowerCase()
  const filtered = rows.filter(row => {
    if (filter === 'attention' && !(row.unreadable || row.protectionUnknown || row.archived)) return false
    if (filter === 'pinned' && !row.pinned) return false
    if (filter === 'archived' && !row.archived) return false
    if (needle === '') return true
    return row.name.toLowerCase().includes(needle) || row.description.toLowerCase().includes(needle)
  })
  return filtered.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const time = (b.lastAt ?? 0) - (a.lastAt ?? 0)
    return time !== 0 ? time : a.name.localeCompare(b.name)
  })
}

function SkillRowButton(props: { readonly face: ViewFace; readonly row: SkillRowView; readonly selected: boolean; readonly onSelect: () => void }): ReactNode {
  const { face, row } = props
  const { t } = face
  const badges: ReactNode[] = []
  if (row.pinned) badges.push(createElement(Badge, { key: 'pin', tone: 'info' }, t('skills.pinned')))
  if (row.archived) badges.push(createElement(Badge, { key: 'arch', tone: 'unknown' }, t('skills.archived')))
  if (row.unreadable) badges.push(createElement(Badge, { key: 'unread', tone: 'error' }, t('skills.support.unreadable')))
  if (row.protectionUnknown) badges.push(createElement(Badge, { key: 'unk', tone: 'warn' }, t('skills.unknownProtection')))
  return createElement('li', { className: 'evo-skill-item' },
    createElement('button', {
      type: 'button',
      className: cx('evo-skill-row', props.selected && 'evo-skill-row-active'),
      'aria-pressed': props.selected ? 'true' : 'false',
      onClick: props.onSelect,
    },
      createElement('span', { className: 'evo-skill-name' }, row.name),
      row.description === '' ? null : createElement('span', { className: 'evo-skill-desc evo-skill-desc--clamped' }, row.description),
      createElement('span', { className: 'evo-skill-meta' },
        row.bodyChars === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('skills.col.body') + ' ' + String(row.bodyChars)),
        row.supportFiles === undefined || row.supportFiles === null ? null : createElement('span', { className: 'evo-muted evo-small' }, t('skills.col.support') + ' ' + String(row.supportFiles)),
        createElement('span', { className: 'evo-muted evo-small' }, t('skills.col.versions') + ' ' + String(row.versions)),
        row.lastAt === null ? null : createElement('span', { className: 'evo-muted evo-small' }, timeAgoText(t, row.lastAt, face.now())),
      ),
      badges.length === 0 ? null : createElement('span', { className: 'evo-skill-badges' }, ...badges),
    ),
  )
}

interface ListPaneProps {
  readonly face: ViewFace
  readonly rows: readonly SkillRowView[]
  readonly selected: string | null
  readonly onSelect: (name: string) => void
  readonly filter: SkillFilter
  readonly onFilter: (filter: SkillFilter) => void
  readonly query: string
  readonly onQuery: (value: string) => void
}

function ListPane(props: ListPaneProps): ReactNode {
  const { face, rows, filter, query } = props
  const { t } = face
  const [visible, setVisible] = useState(PAGE_SIZE)
  const filtered = filterRows(rows, filter, query)
  const shown = filtered.slice(0, visible)
  const counts: Record<SkillFilter, number> = {
    all: rows.length,
    attention: rows.filter(row => row.unreadable || row.protectionUnknown || row.archived).length,
    pinned: rows.filter(row => row.pinned).length,
    archived: rows.filter(row => row.archived).length,
  }
  const tabs = (['all', 'attention', 'pinned', 'archived'] as const).map(id => ({
    id,
    label: t(('skills.filter.' + id) as 'skills.filter.all' | 'skills.filter.attention' | 'skills.filter.pinned' | 'skills.filter.archived'),
    count: counts[id],
  }))
  let body: ReactNode
  if (rows.length === 0) {
    body = createElement(EmptyState, { title: t('skills.empty'), hint: t('skills.emptyHint') })
  } else if (filtered.length === 0) {
    body = createElement(EmptyState, {
      title: t('skills.emptyFilter'),
      action: { label: t('skills.clearFilter'), onClick: () => { props.onFilter('all'); props.onQuery('') } },
    })
  } else {
    body = createElement('div', null,
      createElement('ul', { className: 'evo-skill-list' }, shown.map(row => createElement(SkillRowButton, {
        key: row.name, face, row, selected: props.selected === row.name, onSelect: () => { props.onSelect(row.name) },
      }))),
      createElement(Pager, {
        t, shown: shown.length, total: filtered.length, hasMore: shown.length < filtered.length,
        onMore: () => { setVisible(count => count + PAGE_SIZE) },
      }),
    )
  }
  return createElement('div', { className: 'evo-skills-list' },
    createElement('div', { className: 'evo-list-controls' },
      createElement('input', {
        type: 'search', className: 'evo-input', value: query, placeholder: t('skills.search'), 'aria-label': t('skills.search'),
        onChange: (event: { target: { value: string } }) => { props.onQuery(event.target.value); setVisible(PAGE_SIZE) },
      }),
      createElement('span', { className: 'evo-muted evo-small' }, t('skills.list.count', { n: rows.length })),
    ),
    createElement(Tabs, { label: t('skills.filter.label'), active: filter, tabs, onSelect: id => { const next = (['all', 'attention', 'pinned', 'archived'] as const).find(item => item === id) ?? 'all'; props.onFilter(next); setVisible(PAGE_SIZE) } }),
    createElement('div', { role: 'tabpanel', id: tabPanelId(t('skills.filter.label')), 'aria-labelledby': tabButtonId(t('skills.filter.label'), filter), tabIndex: 0 }, body),
  )
}

function SkillsHead(props: { readonly face: ViewFace; readonly busy: boolean; readonly onRefresh: () => void }): ReactNode {
  const { face } = props
  const { t } = face
  return createElement(ViewHead, {
    title: t('skills.title'),
    lede: t('skills.lede'),
    actions: createElement('button', { type: 'button', className: 'evo-btn', disabled: props.busy, onClick: props.onRefresh }, props.busy ? t('common.loading') : t('common.refresh')),
  })
}

/** The skills view: list on the left, detail on the right. */
export function SkillsView(props: { readonly face: ViewFace; readonly focus?: { readonly name: string; readonly seq: number } | undefined }): ReactNode {
  const { face } = props
  const { t } = face
  const listQuery = useResource(face.store, 'history.skills', () => face.api.query('history.skills'))
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<SkillFilter>('all')
  const [selected, setSelected] = useState<string | null>(null)
  const focusSeq = props.focus?.seq
  const focusName = props.focus?.name
  useEffect(() => {
    if (focusName !== undefined) { setSelected(focusName); setQuery(''); setFilter('all') }
    // Only a new focus request re-selects; typing in the search box must not be overwritten.
  }, [focusSeq, focusName])
  const rows = (listQuery.resource?.data?.skills ?? []).map((row: HistorySkillRow) => toSkillRow(row))
  const busy = listQuery.resource?.refreshing === true
  const refreshAll = (): void => { face.store.invalidate(['history.', 'skills.', 'overview']) }
  const listReady = listQuery.resource?.data !== undefined
  return createElement('div', { className: 'evo-view' },
    createElement(SkillsHead, { face, busy, onRefresh: () => { listQuery.refresh(); face.store.invalidate(['skills.detail:', 'history.versions:']) } }),
    createElement('div', { className: 'evo-skills-split' },
      createElement('div', { className: 'evo-skills-aside' },
        listQuery.resource?.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: listQuery.resource.lastFailure, onRetry: listQuery.retry }),
        !listReady
          ? (listQuery.resource?.phase === 'failed' && listQuery.resource.failure !== undefined
            ? createElement(FailureBlock, { t, lang: face.lang, failure: listQuery.resource.failure, onRetry: listQuery.retry })
            : createElement(Spinner, { t }))
          : createElement(ListPane, {
            face, rows, selected, filter, query,
            onSelect: (name: string) => { setSelected(name) },
            onFilter: setFilter,
            onQuery: setQuery,
          }),
      ),
      createElement('div', { className: 'evo-skills-main' },
        selected === null
          ? (listReady && rows.length > 0 ? createElement('p', { className: 'evo-muted evo-empty-pick' }, t('skills.empty.pick')) : null)
          : createElement(SkillDetail, {
            key: selected,
            face,
            name: selected,
            row: rows.find(row => row.name === selected),
            onBack: () => { setSelected(null) },
            onChanged: refreshAll,
          }),
      ),
    ),
  )
}
