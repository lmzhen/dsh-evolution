// @tier fast
import { describe, expect, it } from 'vitest'
import { beginRead, createFocusTargets, initialLoadable, readBlocked, readFailed, readFailedKeeping, readSucceeded } from '@deepseek-ai/dsh-evolution-client-kit'
import { createWorkbenchStore } from '../src/panels/history/client/WorkbenchStore.ts'

describe('the five-state base (SYS-G13-STATES)', () => {
  it('keeps the previous answer and marks it refreshing on a re-read', () => {
    const ready = readSucceeded<readonly string[], string>(['a'])
    expect(ready).toMatchObject({ phase: 'ready', data: ['a'], refreshing: false })
    expect(beginRead(ready)).toMatchObject({ phase: 'ready', data: ['a'], refreshing: true })
    expect(beginRead(initialLoadable<readonly string[], string>())).toMatchObject({ phase: 'loading', refreshing: true })
  })

  it('has empty as its own phase, and a refresh failure keeps the old table plus lastFailure', () => {
    expect(readSucceeded<readonly string[], string>([], true)).toMatchObject({ phase: 'empty', data: [] })
    const refused = readFailedKeeping(readSucceeded<readonly string[], string>(['a']), 'offline')
    expect(refused).toMatchObject({ phase: 'ready', data: ['a'], refreshing: false, lastFailure: 'offline' })
    expect(refused.failure).toBeUndefined()
    expect(readFailed<readonly string[], string>('offline')).toMatchObject({ phase: 'failed', failure: 'offline' })
  })

  it('blocked is the one global state and outranks every other phase', () => {
    const blocked = readBlocked<readonly string[], string>('merge-state-blocked')
    expect(blocked).toMatchObject({ phase: 'blocked', failure: 'merge-state-blocked', refreshing: false })
    // A blocked state never carries readable data, so a panel cannot render stale rows under it.
    expect(blocked.data).toBeUndefined()
  })

  it('the focus ref table resolves by NAME, never by a class query', () => {
    const focus = createFocusTargets()
    const node = { focus: () => undefined, scrollIntoView: () => undefined } as unknown as HTMLElement
    focus.register('history-title')(node)
    expect(focus.focus('history-title')).toBe(true)
    expect(focus.focus('missing')).toBe(false)
    focus.register('history-title')(null)
    expect(focus.focus('history-title')).toBe(false)
  })
})

describe('workbench store navigation state', () => {
  it('keeps data view state in the store and clears it only on an explicit patch', () => {
    const store = createWorkbenchStore()
    store.setDataView({ query: 'dsh', filter: 'attention', sort: { key: 'lastAt', dir: 'asc' }, scrollTop: 120 })
    expect(store.getState().data).toEqual({ query: 'dsh', filter: 'attention', sort: { key: 'lastAt', dir: 'asc' }, scrollTop: 120 })
    store.setDataView({ query: '' })
    expect(store.getState().data).toMatchObject({ query: '', filter: 'attention', scrollTop: 120 })
  })

  it('shows the list when the user switches from data to the history tab', () => {
    const store = createWorkbenchStore()
    store.openHistory('alpha', 'data')
    store.setView('data')
    expect(store.getState().selectedSkill).toBe('alpha')
    store.setView('history')
    expect(store.getState().selectedSkill).toBeUndefined()
    expect(store.getState().origin).toBeUndefined()
  })

  it('emits one explicit open event per click, including a repeated same-skill click (SYS-G13-HISTORY)', () => {
    const store = createWorkbenchStore()
    const opens: Array<string | undefined> = []
    const stop = store.subscribeOpen(open => { opens.push(open.skill) })
    store.openHistory('alpha', 'list')
    store.openHistory('alpha', 'list')
    expect(opens).toEqual(['alpha', 'alpha'])
    expect(store.getState().origin).toBe('list')
    store.openHistory(undefined)
    expect(opens).toEqual(['alpha', 'alpha', undefined])
    // The event, not a revision counter, is what makes the second click read again.
    expect('selectionRevision' in store.getState()).toBe(false)
    stop()
    store.openHistory('beta', 'list')
    expect(opens).toEqual(['alpha', 'alpha', undefined])
    expect(store.getState().selectedSkill).toBe('beta')
    store.backToList()
    expect(store.getState().view).toBe('history')
    expect(store.getState().selectedSkill).toBeUndefined()
    expect(store.getState().origin).toBeUndefined()
  })
})
