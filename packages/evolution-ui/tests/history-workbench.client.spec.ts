// @tier pre-tag
// @vitest-environment jsdom
/** The workbench owns view/selection and exposes one openHistory callback to child views. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { createFocusTargets } from '@deepseek-ai/dsh-evolution-client-kit'
const h = createElement as (...args: unknown[]) => never
import { WorkbenchPage } from '../src/panels/history/client/Workbench.ts'
import { createWorkbenchStore, resolveDefaultView } from '../src/panels/history/client/WorkbenchStore.ts'
import type { PanelFace } from '../src/panels/history/client/Panel.ts'
import type { PendingCardFace } from '../src/panels/settings/PendingCard.ts'

afterEach(cleanup)

function face(loadVersions: any = vi.fn(async () => ({ content: [], support: [] }) as never)): PanelFace {
  return {
    t: (key: string) => key,
    format: (key: string) => key,
    loadSkills: async () => [],
    loadVersions,
    loadDiff: async () => ({ v: 0, kind: 'update', added: 0, removed: 0, hunks: [] }) as never,
    loadBody: async () => ({ v: 0, chars: 0, display: '', truncated: false }),
    undo: async () => 'ok',
    markdownWords: { copy: 'copy', copied: 'copied', footnotes: 'footnotes', codeLabel: 'code', wrapLabel: 'wrap', unwrapLabel: 'unwrap' },
    subscribeOpen: () => () => {},
    selected: undefined,
    onSelect: () => {},
    query: '',
    onQuery: () => {},
    focus: createFocusTargets(),
  }
}

const pendingFace = (): PendingCardFace => ({
  t: (key: string) => key,
  api: {
    pending: async () => ({ ok: true, data: [] }),
    approve: async () => ({ ok: true, data: null }),
    reject: async () => ({ ok: true, data: null }),
    release: async () => ({ ok: true, data: null }),
    restage: async () => ({ ok: true, data: null }),
    preview: async () => ({ ok: true, data: { available: false, reason: 'n/a' } }),
  },
  confirmMode: () => 'auto',
})

describe('history workbench', () => {
  it('resolves pending over merge over history and skips an unmounted merge view', () => {
    expect(resolveDefaultView({ pending: 2, merge: 1 }, true)).toBe('pending')
    expect(resolveDefaultView({ pending: 0, merge: 1 }, true)).toBe('merge')
    expect(resolveDefaultView({ pending: 0, merge: 1 }, false)).toBe('history')
  })

  it('moves keyboard focus only across tabs that are actually visible', async () => {
    const view = render(h(WorkbenchPage, {
      t: (key: string) => key,
      store: createWorkbenchStore(),
      history: face(),
      pending: pendingFace(),
      hasView: (name: string) => name !== 'merge' && name !== 'health',
    }))
    const historyTab = document.getElementById('evo-workbench-tab-history')!
    fireEvent.keyDown(historyTab, { key: 'ArrowRight' })
    await waitFor(() => { expect(document.activeElement?.id).toBe('evo-workbench-tab-pending') })
    expect(document.getElementById('evo-workbench-tab-pending')?.getAttribute('aria-selected')).toBe('true')
    view.unmount()
  })

  it('opens history through the owner callback, including a repeated same-skill navigation', async () => {
    const loadVersions = vi.fn(async () => ({ content: [], support: [] }))
    let owner: { openHistory?: (name: string) => void } = {}
    const view = render(h(WorkbenchPage, {
      t: (key: string) => key,
      store: createWorkbenchStore(),
      history: face(loadVersions),
      pending: pendingFace(),
      renderSlot: (_name: string, next: Record<string, unknown>) => { owner = next as typeof owner; return null },
    }))
    await act(async () => { owner.openHistory?.('alpha') })
    await waitFor(() => { expect(loadVersions).toHaveBeenCalledWith('alpha') })
    const firstCalls = loadVersions.mock.calls.length
    await act(async () => { owner.openHistory?.('alpha') })
    await waitFor(() => { expect(loadVersions.mock.calls.length).toBeGreaterThan(firstCalls) })
    await act(async () => { owner.openHistory?.('beta') })
    await waitFor(() => { expect(loadVersions).toHaveBeenCalledWith('beta') })
    view.unmount()
  })

  it('lands on pending when a task exists and the user has not chosen a view', async () => {
    const view = render(h(WorkbenchPage, {
      t: (key: string) => key,
      store: createWorkbenchStore(),
      history: face(),
      pending: pendingFace(),
      loadTaskCounts: async () => ({ pending: 1, merge: 0 }),
    }))
    await waitFor(() => { expect(document.getElementById('evo-workbench-tab-pending')?.getAttribute('aria-selected')).toBe('true') })
    expect(document.querySelector('.evo-workbench-title')?.textContent).toBe('workbench.title')
    view.unmount()
  })

  it('does not let a late count override the user selection', async () => {
    let resolveCounts: ((counts: { pending: number; merge: number }) => void) | undefined
    const counts = new Promise<{ pending: number; merge: number }>((resolve) => { resolveCounts = resolve })
    const view = render(h(WorkbenchPage, {
      t: (key: string) => key,
      store: createWorkbenchStore(),
      history: face(),
      pending: pendingFace(),
      loadTaskCounts: async () => await counts,
    }))
    fireEvent.click(document.getElementById('evo-workbench-tab-history')!)
    await act(async () => { resolveCounts?.({ pending: 1, merge: 0 }) })
    await act(async () => { await counts })
    expect(document.getElementById('evo-workbench-tab-history')?.getAttribute('aria-selected')).toBe('true')
    expect(document.getElementById('evo-workbench-tab-pending')?.getAttribute('aria-selected')).toBe('false')
    view.unmount()
  })

  it('restores the view after a remount from the registration-owned store', async () => {
    const store = createWorkbenchStore()
    const props = { t: (key: string) => key, store, history: face(), pending: pendingFace() }
    const first = render(h(WorkbenchPage, props))
    fireEvent.click(document.getElementById('evo-workbench-tab-pending')!)
    expect(document.getElementById('evo-workbench-tab-pending')?.getAttribute('aria-selected')).toBe('true')
    first.unmount()
    const second = render(h(WorkbenchPage, props))
    expect(document.getElementById('evo-workbench-tab-pending')?.getAttribute('aria-selected')).toBe('true')
    second.unmount()
  })

  it('adds the merge tab when the view ledger gains the merge half', async () => {
    let merge = false
    const listeners = new Set<() => void>()
    render(h(WorkbenchPage, {
      t: (key: string) => key, store: createWorkbenchStore(), history: face(), pending: pendingFace(),
      hasView: (view: 'merge') => view === 'merge' && merge,
      subscribeViews: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    }))
    expect(document.getElementById('evo-workbench-tab-merge')).toBeNull()
    merge = true
    act(() => { for (const listener of listeners) listener() })
    await waitFor(() => { expect(document.getElementById('evo-workbench-tab-merge')).not.toBeNull() })
  })

  it('P1-1: renders the registered health surface on the health tab', async () => {
    const store = createWorkbenchStore()
    render(h(WorkbenchPage, {
      t: (key: string) => key, store, history: face(), pending: pendingFace(),
      hasView: (view: string) => view === 'health',
      renderSlot: () => h('div', { id: 'registered-view' }),
    }))
    expect(document.getElementById('evo-workbench-tab-health')).not.toBeNull()
    act(() => { store.setView('health') })
    await waitFor(() => { expect(document.getElementById('evo-workbench-tab-health')?.getAttribute('aria-selected')).toBe('true') })
    // The feature container used to stay hidden for every non-merge view.
    const feature = document.querySelector('.evo-workbench-feature')
    expect(feature?.hasAttribute('hidden')).toBe(false)
    expect(document.getElementById('registered-view')).not.toBeNull()
  })

  it('opens the data overview, navigates a name into history and updates counts only on explicit refresh', async () => {
    let errorCount = 0
    const loadStats = vi.fn(async () => ({
      rows: [{
        name: 'alpha',
        description: 'alpha desc',
        versions: 2,
        lastChangedAt: '2026-01-01T00:00:00.000Z',
        lastActivityAt: null,
        recentlyUsed: null,
        needsAttention: true,
        health: { verdict: 'warn', bodyChars: 12, bodyTokens: null, supportFiles: 1, stampDensityPerKb: null, churnPatches: null, churnReads: null, hardCapHits: null, findings: 0 },
        usage: { useCount: 0, viewCount: 3, viewCount30d: 0, patchCount: 1, lastUsedAt: null, lastViewedAt: null, lastPatchedAt: null, state: 'active', pinned: false },
        feedback: 0,
        feedback30d: errorCount,
        negativeFeedback30d: errorCount,
        feedbackRate30d: null,
        errorNotes: errorCount === 0 ? [] : [{ at: '2026-01-01T00:00:00.000Z', note: 'new report' }],
      }],
      global: {
        totals: { skills: 1, needsAttention: 1, bodyChars: 12, bodyTokens: null, supportFiles: 1, successes: { offload: 0, condense: 0, extract: 1 } },
        counts: { offload: 0, condense: 0, extract: 1 },
        governance: [],
      },
      generatedAt: '2026-01-01T00:00:00.000Z',
    }))
    const view = render(h(WorkbenchPage, {
      t: (key: string) => key,
      store: createWorkbenchStore(),
      history: face(),
      pending: pendingFace(),
      stats: { loadStats },
    }))
    fireEvent.click(document.getElementById('evo-workbench-tab-data')!)
    await waitFor(() => { expect(document.getElementById('evo-workbench-tab-data')?.getAttribute('aria-selected')).toBe('true') })
    await waitFor(() => { expect(document.querySelector('.evo-stats-skill-name')?.textContent).toContain('alpha') })
    errorCount = 1
    fireEvent.click(document.querySelector('.evo-stats-skill-name')!)
    await waitFor(() => { expect(document.getElementById('evo-workbench-tab-history')?.getAttribute('aria-selected')).toBe('true') })
    expect(document.querySelector('.evo-workbench-back')).not.toBeNull()
    // Opening a skill must not trigger a library-wide scan. An explicit refresh is the only action
    // that asks the shared stats resource for a newer snapshot.
    expect(loadStats).toHaveBeenCalledTimes(1)
    await waitFor(() => { expect(document.querySelector('.evo-hist-button')).not.toBeNull() })
    fireEvent.click(document.querySelector('.evo-hist-button')!)
    await waitFor(() => { expect(loadStats).toHaveBeenCalledTimes(2) })
    fireEvent.click(document.querySelector('.evo-workbench-back')!)
    await waitFor(() => { expect(document.getElementById('evo-workbench-tab-data')?.getAttribute('aria-selected')).toBe('true') })
    expect(document.querySelector('.evo-stats-skill-name')?.textContent).toContain('alpha')
    await waitFor(() => {
      const headers = Array.from(document.querySelectorAll('thead th')).map(cell => cell.textContent ?? '')
      const column = headers.findIndex(text => text.includes('negativeFeedback30d'))
      const dataCell = document.querySelectorAll('tbody tr')[0]?.querySelectorAll('td')[column]
      expect(dataCell?.textContent).toBe('1')
    })
    // Opening a skill invalidated the shared snapshot once; the table stayed mounted and re-rendered
    // from the same store (one more read, not a remount).
    expect(loadStats).toHaveBeenCalledTimes(2)
    view.unmount()
  })

  it('SYS-G13-STATS-STORE: the history view and the data table read ONE snapshot with one read', async () => {
    const loadStats = vi.fn(async () => ({
      rows: [], global: {
        totals: { skills: 0, needsAttention: 0, bodyChars: 0, bodyTokens: null, supportFiles: 0, successes: { offload: 0, condense: 0, extract: 0 } },
        counts: { offload: 0, condense: 0, extract: 0 }, governance: [],
      }, generatedAt: '2026-01-01T00:00:00.000Z',
    }))
    render(h(WorkbenchPage, {
      t: (key: string) => key, store: createWorkbenchStore(), history: face(), pending: pendingFace(),
      stats: { loadStats },
    }))
    fireEvent.click(document.getElementById('evo-workbench-tab-data')!)
    await waitFor(() => { expect(document.getElementById('evo-workbench-tab-data')?.getAttribute('aria-selected')).toBe('true') })
    // Mounting the second consumer must NOT trigger a second host read: one store, one snapshot.
    expect(loadStats).toHaveBeenCalledTimes(1)
    fireEvent.click(document.getElementById('evo-workbench-tab-history')!)
    fireEvent.click(document.querySelector('.evo-hist-button')!)
    await waitFor(() => { expect(loadStats).toHaveBeenCalledTimes(2) })
    fireEvent.click(document.getElementById('evo-workbench-tab-data')!)
    await waitFor(() => { expect(document.querySelector('.evo-stats-title')).not.toBeNull() })
  })

  it('SYS-G13-A11Y: keyboard order and the narrow detail focus work at all three sizes', async () => {
    const widths: Array<[number, string]> = [[1200, 'wide'], [800, 'medium'], [480, 'narrow']]
    for (const [width, name] of widths) {
      const rect = { width, height: 800, top: 0, left: 0, right: width, bottom: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
      const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect)
      try {
        let owner: { openHistory?: (name: string) => void } = {}
        const view = render(h(WorkbenchPage, {
          t: (key: string) => key, store: createWorkbenchStore(), history: face(), pending: pendingFace(),
          renderSlot: (_name: string, next: Record<string, unknown>) => { owner = next as typeof owner; return null },
        }))
        // roving tabs: ArrowRight still moves focus to the next rendered tab at every size.
        fireEvent.keyDown(document.getElementById('evo-workbench-tab-history')!, { key: 'ArrowRight' })
        await waitFor(() => { expect(document.activeElement?.id).toBe('evo-workbench-tab-pending') })
        // the narrow route focuses the detail heading when a skill opens from the list.
        if (name === 'narrow') {
          await act(async () => { owner.openHistory?.('alpha') })
          await waitFor(() => { expect(document.activeElement?.className).toContain('evo-hist-title') })
        }
        view.unmount()
      } finally {
        spy.mockRestore()
      }
    }
  })
})
