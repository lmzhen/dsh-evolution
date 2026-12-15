/**
 * The single workbench page: one left navigation over the ten views (overview, skills, memory,
 * review, approval, merge, curator, maintenance, health, diagnostics), a shared face, and the
 * first-landing logic. Landing reads the pending count and the merge count independently
 * (`landing.ts`): pending work outranks merge work, an unknown count never decides, and a merge
 * failure cannot swallow a known pending count. Visited views stay mounted (hidden) so search,
 * paging and expanded previews survive a trip to another view; a landing change only applies
 * while the reader has not chosen a view yet.
 */
import { createElement, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Lang, Translate } from './i18n/index.ts'
import { makeT } from './i18n/index.ts'
import type { ViewFace, WorkbenchViewId } from './context.ts'
import { mergeCountOf, resolveLanding, type LandingCounts, type LandingView } from './landing.ts'
import { useLocaleTick } from './ui/hooks.ts'
import { cx } from './ui/primitives.ts'
import { OverviewView } from './views/overview.ts'
import { SkillsView } from './views/skills.ts'
import { MemoryView } from './views/memory.ts'
import { ReviewView } from './views/review.ts'
import { ApprovalView } from './views/approval.ts'
import { MergeView } from './views/merge.ts'
import { CuratorView } from './views/curator.ts'
import { MaintenanceView } from './views/maintenance.ts'
import { HealthView } from './views/health.ts'
import { DiagnosticsView } from './views/diagnostics.ts'

/** Stable page id used by the sidebar row, the main keyed occupant and navigation params. */
export const WORKBENCH_ID = 'evolution.workbench'
/** Sidebar order (the platform's own panels sit around it; the old workbench used 35). */
export const WORKBENCH_ORDER = 35

/** Base face (everything but the per-render copy and the shell's own navigation); built once in `apply`. */
export type WorkbenchBase = Omit<ViewFace, 't' | 'lang' | 'openView' | 'openSkill'>

export interface WorkbenchProps {
  readonly base: WorkbenchBase
  readonly language: () => Lang
  readonly subscribeLocale: (listener: () => void) => () => void
}

type ViewComponent = (props: { readonly face: ViewFace; readonly focus?: { readonly name: string; readonly seq: number } | undefined }) => ReactNode

const VIEW_ORDER: readonly WorkbenchViewId[] = ['overview', 'skills', 'memory', 'review', 'approval', 'merge', 'curator', 'maintenance', 'health', 'diagnostics']
const VIEW_COMPONENT: Readonly<Record<WorkbenchViewId, ViewComponent>> = {
  overview: OverviewView, skills: SkillsView, memory: MemoryView, review: ReviewView, approval: ApprovalView,
  merge: MergeView, curator: CuratorView, maintenance: MaintenanceView, health: HealthView, diagnostics: DiagnosticsView,
}
const NAV_GROUPS: readonly { readonly key: 'nav.group.work' | 'nav.group.govern' | 'nav.group.ops'; readonly views: readonly WorkbenchViewId[] }[] = [
  { key: 'nav.group.work', views: ['overview', 'skills', 'memory'] },
  { key: 'nav.group.govern', views: ['review', 'approval', 'merge', 'curator'] },
  { key: 'nav.group.ops', views: ['maintenance', 'health', 'diagnostics'] },
]
const NAV_KEYS: Readonly<Record<WorkbenchViewId, 'nav.overview' | 'nav.skills' | 'nav.memory' | 'nav.review' | 'nav.approval' | 'nav.merge' | 'nav.curator' | 'nav.maintenance' | 'nav.health' | 'nav.diagnostics'>> = {
  overview: 'nav.overview', skills: 'nav.skills', memory: 'nav.memory', review: 'nav.review', approval: 'nav.approval',
  merge: 'nav.merge', curator: 'nav.curator', maintenance: 'nav.maintenance', health: 'nav.health', diagnostics: 'nav.diagnostics',
}

interface NavBadge {
  readonly count: number
  readonly label: string
}

function NavItem(props: { readonly t: Translate; readonly id: WorkbenchViewId; readonly active: boolean; readonly badge?: NavBadge; readonly onSelect: () => void }): ReactNode {
  const { t } = props
  return createElement('button', {
    type: 'button',
    className: cx('evo-nav-item', props.active && 'evo-nav-item-active'),
    'aria-current': props.active ? 'page' : undefined,
    onClick: props.onSelect,
  },
    createElement('span', { className: 'evo-nav-label' }, t(NAV_KEYS[props.id])),
    props.badge === undefined
      ? null
      : createElement('span', { className: 'evo-nav-badge', 'aria-label': props.badge.label, title: props.badge.label }, String(props.badge.count)),
  )
}

function WorkbenchNav(props: { readonly t: Translate; readonly view: WorkbenchViewId; readonly counts: LandingCounts; readonly onSelect: (view: WorkbenchViewId) => void }): ReactNode {
  const { t, counts } = props
  const badges: Partial<Record<WorkbenchViewId, NavBadge>> = {}
  if (counts.pending !== undefined && counts.pending > 0) badges.approval = { count: counts.pending, label: t('nav.attention') }
  if (counts.merge !== undefined && counts.merge > 0) badges.merge = { count: counts.merge, label: t('nav.attention') }
  return createElement('nav', { className: 'evo-nav', 'aria-label': t('workbench.menu') },
    NAV_GROUPS.map(group => createElement('div', { key: group.key, className: 'evo-nav-group' },
      createElement('p', { className: 'evo-nav-group-title' }, t(group.key)),
      group.views.map(id => createElement(NavItem, {
        key: id, t, id, active: props.view === id,
        ...(badges[id] === undefined ? {} : { badge: badges[id] }),
        onSelect: () => { props.onSelect(id) },
      })),
    )),
  )
}

function WorkbenchIcon(props: { readonly size?: number; readonly active?: boolean }): ReactNode {
  const size = props.size ?? 16
  return createElement('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
    createElement('path', {
      d: 'M2 3.5h12M2 8h12M2 12.5h8', fill: 'none', stroke: 'currentColor',
      strokeWidth: props.active === true ? 1.7 : 1.4, strokeLinecap: 'round',
    }),
  )
}

export { WorkbenchIcon }

/** The workbench page (sidebar panel body; the platform mounts it in `main`). */
export function WorkbenchPage(props: WorkbenchProps): ReactNode {
  const { base, language, subscribeLocale } = props
  useLocaleTick(subscribeLocale)
  const lang = language()
  const t = makeT(lang)
  const [view, setView] = useState<WorkbenchViewId>('overview')
  const [visited, setVisited] = useState<readonly WorkbenchViewId[]>(['overview'])
  const [focus, setFocus] = useState<{ readonly name: string; readonly seq: number } | undefined>(undefined)
  const [counts, setCounts] = useState<LandingCounts>({})
  const explicit = useRef(false)
  const countsRef = useRef<LandingCounts>({})
  const viewRef = useRef<WorkbenchViewId>('overview')
  viewRef.current = view
  const show = (next: WorkbenchViewId, explicitChoice: boolean): void => {
    if (explicitChoice) explicit.current = true
    setView(next)
    setVisited(previous => previous.includes(next) ? previous : [...previous, next])
  }
  const openView = (next: WorkbenchViewId): void => { show(next, true) }
  const openSkill = (name: string): void => {
    explicit.current = true
    setFocus(previous => ({ name, seq: (previous?.seq ?? 0) + 1 }))
    show('skills', true)
  }
  useEffect(() => {
    let alive = true
    const settle = (patch: Partial<LandingCounts>): void => {
      if (!alive) return
      const next: LandingCounts = { ...countsRef.current, ...patch }
      countsRef.current = next
      setCounts(next)
      if (explicit.current || viewRef.current !== 'overview') return
      const target = resolveLanding(next) as LandingView | undefined
      if (target !== undefined && target !== 'overview') show(target, false)
    }
    void base.api.query('approval.pending', { status: 'pending' }).then(result => {
      settle({ pending: result.ok ? result.data.rows.filter(row => row.expired !== true).length : undefined })
    })
    void base.api.query('merge.view').then(result => {
      settle({ merge: result.ok ? mergeCountOf(result.data.counts) : undefined })
    })
    return () => { alive = false }
  }, [base])
  const face: ViewFace = { ...base, lang, t, openView, openSkill }
  return createElement('section', { className: 'evolution-page-surface evo-workbench' },
    createElement('header', { className: 'evo-workbench-head' },
      createElement('h1', { className: 'evo-workbench-title' }, t('workbench.title')),
      createElement('p', { className: 'evo-workbench-subtitle' }, t('workbench.subtitle')),
    ),
    createElement('div', { className: 'evo-workbench-layout' },
      createElement(WorkbenchNav, { t, view, counts, onSelect: openView }),
      createElement('div', { className: 'evo-workbench-main' },
        VIEW_ORDER.filter(id => visited.includes(id)).map(id => {
          const Component = VIEW_COMPONENT[id]
          return createElement('div', { key: id, className: 'evo-view-pane', hidden: id !== view },
            createElement(Component, { face, ...(id === 'skills' ? { focus } : {}) }),
          )
        }),
      ),
    ),
  )
}

/** Re-exported so the registration module can assert the ten view ids stay covered. */
export const WORKBENCH_VIEWS: readonly WorkbenchViewId[] = VIEW_ORDER
