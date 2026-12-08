// @tier pre-tag
// @vitest-environment jsdom
/**
 * The panel's state machine, RENDERED: the family of behaviour neither \`tsc\` nor the bundle build can
 * see. 0.11.3 cost exactly that gap — the first installed pass restored the content correctly, re-read
 * the rows correctly, and never showed the curator's sentence, because the reload that follows a
 * restore cleared the state it had just set. Only rendering the component shows the order of two
 * state updates.
 *
 * The face is a plain fixture: the panel takes copy plus callbacks and never sees the context, so a
 * spec drives it exactly like the slot renderer does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement, useMemo, useRef, useState } from 'react'
import { createFocusTargets } from '@deepseek-ai/dsh-evolution-client-kit'
import { SkillHistoryPanel, type PanelFace } from '../src/panels/history/client/Panel.ts'
import { createSkillStatsStore } from '../src/panels/history/client/stats-store.ts'
import { dictionaries } from '../src/panels/history/client/messages.ts'
const zh = dictionaries.zh
import type { SkillRow, VersionRow, VersionsPayload } from '../src/panels/history/client/api.ts'

/** One in-flight read a spec resolves by hand. */
interface Deferred<T> {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((settle, fail) => { resolve = settle; reject = fail })
  return { promise, resolve, reject }
}

const skill = (name: string, versions: number, description: string, lastAt: string, age: { unit: string; n: number }): SkillRow => {
  const facts = { name, versions, description, managed: true, protectedBy: null, protectionUnknown: false, age }
  return { ...facts, lastAt }
}

const skills: readonly SkillRow[] = [
  skill('alpha', 2, 'first skill', 'T2', { unit: 'hours', n: 3 }),
  skill('beta', 1, 'second skill', 'T1', { unit: 'days', n: 1 }),
]

const row = (v: number, undoable: boolean): VersionRow => {
  const facts = { v, actionKind: 'update', age: { unit: 'hours', n: v } }
  return {
    ...facts, at: '2026-09-27T10:00:00Z', action: 'update', hash: 'h' + String(v), chars: 10, undoable,
  }
}

const payload = (): VersionsPayload => ({ content: [row(1, false), row(2, true)], support: [] })

/** The face as the slot renderer hands it over: keys as words, so assertions name the exact copy. */
function makeFace(overrides: Partial<PanelFace> = {}): PanelFace {
  return {
    t: key => key,
    format: (key, values) => key + '(' + Object.values(values).join(',') + ')',
    markdownWords: { copy: 'copy', copied: 'copied', footnotes: 'footnotes', codeLabel: 'code', wrapLabel: 'wrap', unwrapLabel: 'unwrap' },
    loadSkills: async () => skills,
    loadVersions: async () => payload(),
    loadDiff: async () => ({ v: 1, against: null, linesAdded: 0, linesRemoved: 0, hunks: [], truncated: false }),
    loadBody: async () => ({ v: 1, display: '# one', chars: 5, truncated: false }),
    undo: async () => 'UNDONE',
    selected: undefined,
    subscribeOpen: () => () => {},
    onSelect: () => {},
    query: '',
    onQuery: () => {},
    focus: createFocusTargets(),
    ...overrides,
  }
}

/**
 * P1-12/G13 harness: the panel no longer owns selection/search or the open action, so the spec owns
 * them here exactly as the workbench does. `onSelect` records the selection AND emits the open event —
 * a repeated click emits again, which is what drives the re-read (SYS-G13-HISTORY).
 */
function ControlledPanel(props: PanelFace): React.ReactNode {
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const [query, setQuery] = useState('')
  const focus = useMemo(() => createFocusTargets(), [])
  const listeners = useRef(new Set<(open: { readonly skill: string | undefined }) => void>()).current
  const subscribeOpen = useMemo(() => (listener: (open: { readonly skill: string | undefined }) => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, [listeners])
  const onSelect = (name: string): void => {
    setSelected(name)
    for (const listener of [...listeners]) listener({ skill: name })
  }
  return createElement(SkillHistoryPanel, { ...props, selected, onSelect, query, onQuery: setQuery, subscribeOpen, focus })
}

/** Open one skill and settle its rows, so a spec starts where the interesting part begins. */
async function openSkill(name: string): Promise<void> {
  fireEvent.click(await screen.findByText(name))
  await waitFor(() => { expect(screen.getByRole('button', { name: 'undo' })).toBeTruthy() })
}

afterEach(cleanup)

it('P1-12: a failed read renders the shared failure sentence and the command fallback', async () => {
  render(createElement(ControlledPanel, makeFace({
    t: key => (zh as Record<string,string>)[key] ?? key,
    loadSkills: async () => { throw new Error('boom') },
  })))
  await waitFor(() => { expect(document.body.textContent).toContain('读取失败') })
  expect(document.body.textContent).toContain('/evolution skill undo')
  expect(document.body.textContent).not.toContain('failureServer')
  expect(document.body.textContent).not.toContain('fallbackHint')
})

it('does not show library-wide success counts inside one skill detail', async () => {
  render(createElement(ControlledPanel, makeFace()))
  await openSkill('alpha')
  expect(document.body.textContent).not.toContain('stats.activity')
})

it('U2-04: a failed stats read leaves a visible hint, and Refresh retries it', async () => {
  let reads = 0
  const stats = createSkillStatsStore(async () => { reads += 1; throw new Error('stats down') })
  render(createElement(ControlledPanel, makeFace({ stats })))
  await waitFor(() => {
    expect(document.querySelector('[data-role="stats-unavailable"]')?.textContent).toContain('stats.failed')
    expect(document.querySelector('[data-role="stats-unavailable"]')?.textContent).toContain('stats down')
  })
  await openSkill('alpha')
  fireEvent.click(screen.getByRole('button', { name: 'refresh' }))
  await waitFor(() => { expect(reads).toBeGreaterThanOrEqual(2) })
})

describe('skill-history panel: the state machine a renderer can see', () => {
  it('G13-FEEDBACK: a list re-read success clears the read failure block, and only it', async () => {
    let fail = true
    render(createElement(ControlledPanel, makeFace({
      loadSkills: async () => { if (fail) throw new Error('list down'); return skills },
    })))
    await waitFor(() => { expect(document.querySelector('.evo-hist-failure')?.textContent).toContain('failureServer') })
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }))
    await waitFor(() => { expect(document.querySelector('.evo-hist-failure')).toBeNull() })
    expect(await screen.findByText('alpha')).toBeTruthy()
  })

  it('G13-FEEDBACK: a write failure and a list read failure stay in their OWN scopes', async () => {
    let listReads = 0
    let skillReadFails = false
    const undo = vi.fn(async () => { throw new Error('write refused') })
    render(createElement(ControlledPanel, makeFace({
      loadSkills: async () => {
        listReads += 1
        if (skillReadFails && listReads > 1) throw new Error('list down')
        return skills
      },
      undo,
    })))
    await openSkill('alpha')
    fireEvent.click(screen.getByRole('button', { name: 'undo' }))
    fireEvent.click(screen.getByRole('button', { name: 'undo.confirm' }))
    await screen.findByText('undo.failed')
    // A later READ failure must not erase the WRITE sentence: one Feedback type, two scopes.
    skillReadFails = true
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }))
    await waitFor(() => { expect(document.querySelector('.evo-hist-failure')?.textContent).toContain('failureServer') })
    expect(screen.getByText('undo.failed')).toBeTruthy()
  })

  it('keeps the localized undo sentence while the rows are read again', async () => {
    const reads: Array<Deferred<VersionsPayload>> = []
    render(createElement(ControlledPanel, makeFace({
      loadVersions: () => { const next = deferred<VersionsPayload>(); reads.push(next); return next.promise },
      undo: async () => 'UNDONE',
    })))
    fireEvent.click(await screen.findByText('alpha'))
    await waitFor(() => { expect(reads).toHaveLength(1) })
    reads[0]!.resolve(payload())
    await screen.findByRole('button', { name: 'undo' })
    fireEvent.click(screen.getByRole('button', { name: 'undo' }))
    fireEvent.click(screen.getByRole('button', { name: 'undo.confirm' }))
    await screen.findByText('undo.success(2)')
    // The re-read the restore itself triggered lands AFTER the sentence: it must not clear it.
    await waitFor(() => { expect(reads.length).toBeGreaterThan(1) })
    reads[1]!.resolve(payload())
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(screen.getByText('undo.success(2)')).toBeTruthy()
  })

  it('U2-07: a confirmed restore fires one POST even when confirm is clicked twice', async () => {
    const pending = deferred<string>()
    let calls = 0
    render(createElement(ControlledPanel, makeFace({
      undo: () => { calls += 1; return pending.promise },
    })))
    await openSkill('alpha')
    fireEvent.click(await screen.findByRole('button', { name: 'undo' }))
    const confirm = await screen.findByRole('button', { name: 'undo.confirm' })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() => { expect(calls).toBe(1) })
    pending.resolve('UNDONE')
  })

  it('does not call a successful undo failed when the follow-up list read fails', async () => {
    const reads: Array<Deferred<VersionsPayload>> = []
    render(createElement(ControlledPanel, makeFace({
      loadVersions: () => {
        const next = deferred<VersionsPayload>()
        reads.push(next)
        if (reads.length === 2) next.reject(new Error('offline'))
        return next.promise
      },
      undo: async () => 'UNDONE',
    })))
    fireEvent.click(await screen.findByText('alpha'))
    await waitFor(() => { expect(reads).toHaveLength(1) })
    reads[0]!.resolve(payload())
    await screen.findByRole('button', { name: 'undo' })
    fireEvent.click(screen.getByRole('button', { name: 'undo' }))
    fireEvent.click(screen.getByRole('button', { name: 'undo.confirm' }))
    await screen.findByText('undo.reloaded')
    expect(screen.queryByText('undo.failed')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }))
    await waitFor(() => { expect(reads).toHaveLength(3) })
    reads[2]!.resolve(payload())
    await waitFor(() => { expect(screen.queryByText('undo.reloaded')).toBeNull() })
  })

  it('clears a prior write failure after a successful undo', async () => {
    let attempts = 0
    const undo = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('offline')
      return 'UNDONE'
    })
    render(createElement(ControlledPanel, makeFace({ undo })))
    await openSkill('alpha')
    fireEvent.click(screen.getByRole('button', { name: 'undo' }))
    fireEvent.click(screen.getByRole('button', { name: 'undo.confirm' }))
    await screen.findByText('undo.failed')
    fireEvent.click(screen.getByRole('button', { name: 'undo' }))
    fireEvent.click(screen.getByRole('button', { name: 'undo.confirm' }))
    await screen.findByText('undo.success(2)')
    expect(screen.queryByText('undo.failed')).toBeNull()
  })

  it('arms the undo on the first click, cancels on demand, and writes only on the confirm', async () => {
    const undo = vi.fn(async () => 'UNDONE')
    render(createElement(ControlledPanel, makeFace({ undo })))
    await openSkill('alpha')
    fireEvent.click(screen.getByRole('button', { name: 'undo' }))
    expect(screen.getByRole('button', { name: 'undo.confirm' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'undo.no' }))
    expect(screen.getByRole('button', { name: 'undo' })).toBeTruthy()
    expect(undo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'undo' }))
    fireEvent.click(screen.getByRole('button', { name: 'undo.confirm' }))
    await waitFor(() => { expect(undo).toHaveBeenCalledTimes(1) })
  })

  it('discards a late rows reply for a skill the operator has already left', async () => {
    const slow = deferred<VersionsPayload>()
    render(createElement(ControlledPanel, makeFace({
      loadVersions: name => name === 'alpha' ? slow.promise : Promise.resolve({ content: [row(9, false)], support: [] }),
    })))
    fireEvent.click(await screen.findByText('alpha'))
    fireEvent.click(screen.getByText('beta'))
    await screen.findByText('row.version(9)')
    slow.resolve(payload())
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(screen.getByText('row.version(9)')).toBeTruthy()
    expect(screen.queryByText('row.version(1)')).toBeNull()
  })

  it('reads a preview again when a later toggle superseded it, instead of waiting forever', async () => {
    // The 0.14.0 review's P1-1: the superseded read left a `loading` entry in the cache, and the
    // cache doubles as the "do not read twice" guard — so that row said "loading" until a reload.
    const slow = deferred<{ v: number; display: string; chars: number; truncated: boolean }>()
    let firstRead = true
    const loadBody = vi.fn((_name: string, v: number) => {
      if (v !== 1) return Promise.resolve({ v, display: '# two', chars: 5, truncated: false })
      const answer = firstRead
        ? slow.promise
        : Promise.resolve({ v: 1, display: '# one', chars: 5, truncated: false })
      firstRead = false
      return answer
    })
    render(createElement(ControlledPanel, makeFace({ loadBody })))
    await openSkill('alpha')
    const previews = (): HTMLElement[] => screen.getAllByRole('button', { name: /^preview\./ })
    fireEvent.click(previews()[0]!)
    await waitFor(() => { expect(loadBody).toHaveBeenCalledWith('alpha', 1) })
    fireEvent.click(previews()[1]!)
    await screen.findByText('# two')
    // The abandoned reply lands late: it must leave nothing behind, or the row is dead.
    slow.resolve({ v: 1, display: 'late', chars: 4, truncated: false })
    await new Promise(resolve => setTimeout(resolve, 10))
    fireEvent.click(previews()[0]!)
    await waitFor(() => { expect(loadBody).toHaveBeenLastCalledWith('alpha', 1) })
    await screen.findByText('# one')
    expect(screen.queryByText('late')).toBeNull()
  })

  it('P2-10: refresh does not invalidate an already-expanded preview', async () => {
    const loadBody = vi.fn(async (_name: string, v: number) => ({ v, display: '# one', chars: 5, truncated: false }))
    const loadVersions = vi.fn(async () => payload())
    render(createElement(ControlledPanel, makeFace({ loadBody, loadVersions })))
    await openSkill('alpha')
    await screen.findByText('# one')
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }))
    await waitFor(() => { expect(loadVersions).toHaveBeenCalledTimes(2) })
    expect(screen.getByText('# one')).toBeTruthy()
    expect(loadBody).toHaveBeenCalledTimes(1)
  })

  it('F4: a failed preview is retried by clicking the same row again', async () => {
    let calls = 0
    const loadBody = vi.fn(async (_name: string, v: number) => {
      calls += 1
      if (calls === 1) throw new Error('network')
      return { v, display: '# retry', chars: 7, truncated: false }
    })
    render(createElement(ControlledPanel, makeFace({ loadBody })))
    await openSkill('alpha')
    await waitFor(() => { expect(loadBody).toHaveBeenCalled() })
    const previews = (): HTMLElement[] => screen.getAllByRole('button', { name: /^preview\./ })
    fireEvent.click(previews()[0]!)
    await screen.findByText('# retry')
    expect(loadBody.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('P2-30: a stale read cannot erase a newer generation that is already ready', async () => {
    const slow = deferred<{ v: number; display: string; chars: number; truncated: boolean }>()
    const loadBody = vi.fn((name: string, v: number) => name === 'alpha'
      ? slow.promise
      : Promise.resolve({ v, display: '# body-of-' + name, chars: 5, truncated: false }))
    render(createElement(ControlledPanel, makeFace({ loadBody })))
    await openSkill('alpha')
    await waitFor(() => { expect(loadBody).toHaveBeenCalledWith('alpha', 1) })
    await openSkill('beta')
    await screen.findByText('# body-of-beta')
    slow.resolve({ v: 1, display: '# late-alpha', chars: 4, truncated: false })
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(screen.queryByText('# body-of-beta')).not.toBeNull()
  })

  it('points at the left column while nothing is selected, and reports a refusal instead of still reading (T5-09)', async () => {
    const view = render(createElement(ControlledPanel, makeFace({
      loadVersions: async () => { throw new Error('boom') },
    })))
    // Before the listing lands there is nothing to point at; once it does, the pane says so.
    await screen.findByText('alpha')
    expect(screen.getByText('empty.pick')).toBeTruthy()
    fireEvent.click(screen.getByText('alpha'))
    // The sentence now appears TWICE on purpose — the notice and the pane both say it (see below).
    await screen.findAllByText(/boom/)
    await waitFor(() => { expect(view.queryByText('empty.pick')).toBeNull() })
    // S3.4/T5-09: the notice above told the truth, the BODY said 读取中… forever — a pane that
    // keeps claiming a read is in flight after it failed is the same lie as an empty list before
    // the first answer (E7). It now answers its own state, with the reason the host gave.
    expect(view.queryByText('loading')).toBeNull()
    expect(view.getByText(/empty.versions.failed/)).toBeTruthy()
  })

  it('G4-4.2 lazy cache keyed by skill: beta at v=1 is not served from alpha at v=1', async () => {
    const loadBody = vi.fn(async (name: string) => ({ v: 1, display: '# body-of-' + name, chars: 5, truncated: false }))
    render(createElement(ControlledPanel, makeFace({ loadBody })))
    await openSkill('alpha')
    await screen.findByText('# body-of-alpha')
    await openSkill('beta')
    await waitFor(() => { expect(loadBody).toHaveBeenCalledWith('beta', 1) })
    await screen.findByText('# body-of-beta')
  })


  it('keeps the detail column a sibling of the list, not a child of the aside', async () => {
    render(createElement(ControlledPanel, makeFace()))
    await screen.findByText('alpha')
    const root = document.querySelector('.evo-hist-root')
    const aside = document.querySelector('.evo-hist-aside')
    const main = document.querySelector('.evo-hist-main')
    expect(root).not.toBeNull()
    expect(main?.parentElement).toBe(root)
    expect(aside?.parentElement).toBe(root)
    expect(aside?.contains(main)).toBe(false)
  })

  it('S5-07 default view has no keyless sibling (React key warning)', async () => {
    const errors: string[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(' ')) })
    try {
      render(createElement(ControlledPanel, makeFace()))
      await screen.findByText('empty.pick')
      await new Promise(resolve => setTimeout(resolve, 10))
    } finally { spy.mockRestore() }
    expect(errors.filter(line => line.includes('unique'))).toEqual([])
  })
})


