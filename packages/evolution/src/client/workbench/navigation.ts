import type { WorkbenchViewId } from '../platform/context.ts'

export interface NavItem { readonly view: WorkbenchViewId; readonly labelKey: string }
export interface NavGroup { readonly id: string; readonly labelKey: string; readonly items: readonly NavItem[] }
export const NAV_GROUPS: readonly NavGroup[] = [
  { id: 'work', labelKey: 'nav.group.work', items: [
    { view: 'overview', labelKey: 'nav.overview' }, { view: 'skills', labelKey: 'nav.skills' }, { view: 'memory', labelKey: 'nav.memory' },
  ] },
  { id: 'govern', labelKey: 'nav.group.govern', items: [
    { view: 'review', labelKey: 'nav.review' }, { view: 'approval', labelKey: 'nav.approval' }, { view: 'merge', labelKey: 'nav.merge' }, { view: 'curator', labelKey: 'nav.curator' },
  ] },
  { id: 'ops', labelKey: 'nav.group.ops', items: [
    { view: 'maintenance', labelKey: 'nav.maintenance' }, { view: 'health', labelKey: 'nav.health' }, { view: 'diagnostics', labelKey: 'nav.diagnostics' },
  ] },
]
export const WORKBENCH_ID = 'evolution.workbench'
export const WORKBENCH_ORDER = 25
export const VIEW_IDS: readonly WorkbenchViewId[] = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.view))
export const PAGE_SIZE = 20
