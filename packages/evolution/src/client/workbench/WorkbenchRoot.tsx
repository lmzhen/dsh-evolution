import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { pendingApprovalCount, resolveLanding, type LandingCounts } from '../core/landing.ts'
import { q } from '../core/queries.ts'
import { Button } from '../ui/primitives/Button.tsx'
import { cx } from '../ui/primitives/index.tsx'
import { HelpPopover } from './HelpPopover.tsx'
import { PageFrame } from './PageFrame.tsx'
import { VIEW_IDS, NAV_GROUPS } from './navigation.ts'
export { WORKBENCH_ID, WORKBENCH_ORDER } from './navigation.ts'
import { OverviewPage } from './pages/Overview.tsx'
import { SkillsPage } from './pages/Skills.tsx'
import { MemoryPage } from './pages/Memory.tsx'
import { ReviewPage } from './pages/Review.tsx'
import { ApprovalPage } from './pages/Approval.tsx'
import { MergePage } from './pages/Merge.tsx'
import { CuratorPage } from './pages/Curator.tsx'
import { MaintenancePage } from './pages/Maintenance.tsx'
import { HealthPage } from './pages/Health.tsx'
import { DiagnosticsPage } from './pages/Diagnostics.tsx'
import { ViewBoundary } from './ViewBoundary.tsx'
import { useQuery, useUi, WorkbenchLayoutContext } from './hooks.tsx'
import { useRuntime, useT } from './runtime.tsx'
import type { WorkbenchViewId } from './ui-state.ts'
import type { ViewProps } from './view-props.ts'


export function WorkbenchIcon(props: { readonly size?: number; readonly section?: boolean }): ReactNode {
  const size = props.size ?? 16
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={props.section === true ? 1.6 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.2l1.9 5.5 5.6 1.9-5.6 1.9L12 18l-1.9-5.5L4.5 10.6l5.6-1.9L12 3.2z" />
      <path d="M18.6 16.2l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z" />
    </svg>
  )
}
function HelpIcon(): ReactNode {
  return <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M9.6 9.2a2.5 2.5 0 1 1 3.7 2.2c-.8.4-1.3 1-1.3 1.9" /><path d="M12 16.8v.2" /></svg>
}
const VIEW_SET: ReadonlySet<WorkbenchViewId> = new Set(VIEW_IDS)

function renderActiveView(view: WorkbenchViewId, props: ViewProps): ReactNode {
  switch (view) {
    case 'overview': return <OverviewPage {...props} />
    case 'skills': return <SkillsPage {...props} />
    case 'memory': return <MemoryPage {...props} />
    case 'review': return <ReviewPage {...props} />
    case 'approval': return <ApprovalPage {...props} />
    case 'merge': return <MergePage {...props} />
    case 'curator': return <CuratorPage {...props} />
    case 'maintenance': return <MaintenancePage {...props} />
    case 'health': return <HealthPage {...props} />
    case 'diagnostics': return <DiagnosticsPage {...props} />
  }
}

export function WorkbenchRoot(): ReactNode {
  const runtime = useRuntime()
  const t = useT()
  const [shell, patchShell] = useUi('shell')
  const rootRef = useRef<HTMLElement | null>(null)
  const helpTriggerRef = useRef<HTMLButtonElement | null>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const el = rootRef.current
    if (el === null) return
    const read = (): void => { setCompact(el.getBoundingClientRect().width < 860) }
    read()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => { window.removeEventListener('resize', read) } }
    const ro = new ResizeObserver(read); ro.observe(el)
    return () => { ro.disconnect() }
  }, [])
  const approvalAll = useQuery(q.approvalAll, undefined)
  const mergeView = useQuery(q.mergeView, undefined)
  const counts = useMemo<LandingCounts>(() => ({
    pending: approvalAll.snapshot.data === undefined ? undefined : pendingApprovalCount(approvalAll.snapshot.data.rows),
    merge: mergeView.snapshot.data === undefined ? undefined : (Number.isFinite(mergeView.snapshot.data.counts.pending) ? mergeView.snapshot.data.counts.pending : undefined),
  }), [approvalAll.snapshot.data, mergeView.snapshot.data])
  useEffect(() => {
    if (shell.landingSettled) return
    const target = resolveLanding(counts)
    if (target === undefined) return
    if (shell.explicitChoice) { patchShell({ landingSettled: true }); return }
    patchShell(target === 'overview' ? { landingSettled: true } : { view: target, landingSettled: true })
  }, [shell.landingSettled, shell.explicitChoice, counts, patchShell])
  const requestFocus = useCallback((target: 'page' | 'skillDetail', view: WorkbenchViewId): void => { runtime.requestFocus(target, view) }, [runtime])
  const clearFocus = useCallback((seq: number): void => { runtime.clearFocus(seq) }, [runtime])
  const openView = useCallback((view: WorkbenchViewId, opts?: { readonly focusHeading?: boolean; readonly resetSkills?: boolean }): void => {
    if (opts?.resetSkills === true) runtime.ui.patch('skills', { query: '', filter: 'all', limit: 20, selected: null, detailOpen: false, openVersion: null })
    patchShell({ view, explicitChoice: true, landingSettled: true, helpOpen: false, ...(opts?.focusHeading === true ? {} : { focusRequest: null }) })
    if (opts?.focusHeading === true) requestFocus('page', view)
  }, [patchShell, requestFocus, runtime])
  const openSkill = useCallback((name: string): void => {
    runtime.ui.patch('skills', { selected: name, detailOpen: true, query: '', filter: 'all', limit: 20, openVersion: null })
    patchShell({ view: 'skills', explicitChoice: true, landingSettled: true, helpOpen: false, focusRequest: null })
    requestFocus('skillDetail', 'skills')
  }, [patchShell, requestFocus, runtime])
  const badges: Partial<Record<WorkbenchViewId, number>> = {}
  if (counts.pending !== undefined && counts.pending > 0) badges.approval = counts.pending
  if (counts.merge !== undefined && counts.merge > 0) badges.merge = counts.merge
  const viewProps: ViewProps = { openView, openSkill, clearFocus, focusRequest: shell.focusRequest }
  const activeView = VIEW_SET.has(shell.view) ? shell.view : 'overview'
  return (
    <WorkbenchLayoutContext.Provider value={compact}>
      <section className="evo-workbench" ref={rootRef} data-layout={compact ? 'compact' : 'wide'} aria-label={t('能力进化工作台')}>
        <nav className="evo-nav" aria-label={t('工作台页面')}>
          {NAV_GROUPS.map((group) => (
            <div className="evo-nav-group" key={group.id}>
              <p className="evo-nav-group-title">{t(group.labelKey)}</p>
              {group.items.map((item) => {
                const badge = badges[item.view]
                return (
                  <button key={item.view} type="button" className={cx('evo-nav-item', activeView === item.view && 'is-active')} aria-current={activeView === item.view ? 'page' : undefined} onClick={() => { openView(item.view) }}>
                    <span className="evo-nav-label">{t(item.labelKey)}</span>
                    {badge === undefined ? null : <span className="evo-nav-badge" aria-label={t('nav.badge.aria', { n: badge })} title={t('nav.badge.aria', { n: badge })}>{badge}</span>}
                  </button>
                )
              })}
            </div>
          ))}
          <div className="evo-nav-spacer" />
          <button ref={helpTriggerRef} type="button" className="evo-help-trigger" aria-expanded={shell.helpOpen ? 'true' : 'false'} aria-controls="evo-help-pop" onClick={() => { patchShell({ helpOpen: !shell.helpOpen }) }}>
            <HelpIcon /><span>{t('help.trigger')}</span>
          </button>
          {shell.helpOpen ? <HelpPopover id="evo-help-pop" triggerRef={helpTriggerRef} onClose={() => { patchShell({ helpOpen: false }) }} /> : null}
        </nav>
        <main className="evo-main">
          <ViewBoundary key={activeView} view={activeView}>
            {renderActiveView(activeView, viewProps)}
          </ViewBoundary>
        </main>
      </section>
    </WorkbenchLayoutContext.Provider>
  )
}

export { Button, PageFrame }
