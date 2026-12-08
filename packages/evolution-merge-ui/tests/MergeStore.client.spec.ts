// @tier fast
import { describe, expect, it, vi } from 'vitest'
import type { MergeBody, MergeHistoryItem, MergeOutcome, MergeQueue, MergeRowView, MergeViewPayload, QueuePage } from '../src/client/api.ts'
import { MergeStore, type MergeSource } from '../src/client/MergeStore.ts'

const view = (): MergeViewPayload => ({
  counts: { verify: 0, pending: 1, fuse: 0, skipped: 0 }, expired: 0,
  commands: [], startCommands: { scan: 's', pair: 'p' }, notes: [], degraded: false, approval: { mergeApproval: false },
})
const row = (id: string): MergeRowView => ({
  id, pairKey: id, a: 'a', b: 'b', state: 'pending', queue: 'pending', stage: null, label: id,
  updatedAt: '2026-01-01T00:00:00.000Z', actions: [],
})
const problem = (code: 'server' | 'body-missing') => ({ kind: 'problem' as const, code, status: 500 })
const source = (overrides: Partial<MergeSource> = {}): MergeSource => ({
  view: vi.fn(async () => ({ ok: true, payload: view() } as MergeOutcome<MergeViewPayload>)),
  rows: vi.fn(async (_queue, _cursor, _expired): Promise<MergeOutcome<QueuePage>> => ({ ok: true, payload: { queue: 'pending', expiredOnly: false, items: [row('r1')], counts: view().counts } })),
  body: vi.fn(async (): Promise<MergeOutcome<MergeBody>> => ({ ok: true, payload: { name: 'a', side: 'live', text: 'body', markdown: false, truncated: false, totalBytes: 4 } })),
  history: vi.fn(async (): Promise<MergeOutcome<{ items: MergeHistoryItem[] }>> => ({ ok: true, payload: { items: [] } })),
  ...overrides,
})

describe('MergeStore', () => {
  it('keys rows by queue and expiredOnly and does not show a stale tab response', async () => {
    let resolvePending: ((value: MergeOutcome<QueuePage>) => void) | undefined
    let resolveFuse: ((value: MergeOutcome<QueuePage>) => void) | undefined
    const rows = vi.fn((queue: string): Promise<MergeOutcome<QueuePage>> => new Promise(resolve => {
      if (queue === 'pending') resolvePending = resolve
      else resolveFuse = resolve
    }))
    const store = new MergeStore(source({ rows }))
    const pending = store.loadQueue('pending', false)
    store.select('fuse')
    resolvePending?.({ ok: true, payload: { queue: 'pending', expiredOnly: false, items: [row('old')], counts: view().counts } })
    await pending
    expect(store.read().current.phase).toBe('loading')
    resolveFuse?.({ ok: true, payload: { queue: 'fuse', expiredOnly: false, items: [row('new')], counts: view().counts } })
    await Promise.resolve()
    expect((store.read().current.data ?? []).map(item => item.id)).toEqual(['new'])
    expect(store.read().queue).toBe('fuse')
  })

  it('keeps body/history errors local to the overlay', async () => {
    const store = new MergeStore(source({ body: vi.fn(async () => ({ ok: false, failure: problem('body-missing') } as MergeOutcome<MergeBody>)) }), { view: view(), rows: [row('r1')] })
    await store.openBody('a', 'live')
    expect(store.read().overlay).toMatchObject({ kind: 'body', state: { phase: 'failed' } })
    expect(store.read().viewState.phase).toBe('ready')
    expect(store.read().current.data).toHaveLength(1)
  })

  it('loads both bodies for one view-both overlay', async () => {
    const body = vi.fn(async (name: string): Promise<MergeOutcome<MergeBody>> => ({ ok: true, payload: { name, side: name === 'a' ? 'live' : 'archive', text: name, markdown: false, truncated: false, totalBytes: 1 } }))
    const store = new MergeStore(source({ body }), { view: view(), rows: [row('r1')] })
    await store.openPair({ name: 'a', side: 'live' }, { name: 'b', side: 'archive' })
    expect(body).toHaveBeenCalledTimes(2)
    expect(store.read().overlay).toMatchObject({ kind: 'pair', state: { phase: 'ready' }, a: { name: 'a' }, b: { name: 'b' } })
  })

  it('a failed background view read keeps the readable view and rows', async () => {
    const read = vi.fn()
      .mockResolvedValueOnce({ ok: true, payload: view() } as MergeOutcome<MergeViewPayload>)
      .mockResolvedValueOnce({ ok: false, failure: problem('view-lost' as never) } as MergeOutcome<MergeViewPayload>)
    const store = new MergeStore(source({ view: read }), { view: view(), rows: [row('r1')] })
    await store.loadView()
    expect(store.read().viewState.phase).toBe('ready')
    await store.loadView()
    expect(store.read().viewState.phase).toBe('ready')
    expect(store.read().current.data).toHaveLength(1)
    expect(store.read().viewState.lastFailure).toMatchObject({ code: 'view-lost' })
    // SYS-G13-MERGE-STATE: a stale view failure stays VISIBLE in the ready panel.
    expect(store.read().panel).toMatchObject({ kind: 'ready', failure: { code: 'view-lost' } })
  })

  it('moves the whole panel to blocked and clears rows', async () => {
    const store = new MergeStore(source({ view: vi.fn(async () => ({ ok: false, failure: { kind: 'blocked', code: 'merge-state-blocked', readiness: { code: 'merge-state-migration-blocked', message: 'raw' } } } as MergeOutcome<MergeViewPayload>)) }), { view: view(), rows: [row('r1')] })
    await store.loadView()
    expect(store.read().viewState.phase).toBe('blocked')
    expect(store.read().current.data ?? []).toEqual([])
    expect(store.read().panel.kind).toBe('blocked')
  })

  it('P2-16: recovers the queue after a blocked rows response', async () => {
    let blocked = true
    const rows = vi.fn(async () => blocked
      ? ({ ok: false, failure: { kind: 'blocked', code: 'merge-state-blocked', readiness: { code: 'merge-state-migration-blocked', message: 'raw' } } } as MergeOutcome<QueuePage>)
      : ({ ok: true, payload: { queue: 'pending', expiredOnly: false, items: [row('r1')], counts: view().counts } } as MergeOutcome<QueuePage>))
    const store = new MergeStore(source({ rows }), { view: view(), rows: [row('old')] })
    await store.loadQueue('pending', false)
    expect(store.read().viewState.phase).toBe('blocked')
    expect(store.read().current.phase).toBe('loading')
    expect(store.read().panel.kind).toBe('blocked')
    blocked = false
    await store.loadView(false)
    await Promise.resolve()
    await Promise.resolve()
    expect(store.read().viewState.phase).toBe('ready')
    expect(store.read().current.phase).toBe('ready')
    expect((store.read().current.data ?? []).map(item => item.id)).toEqual(['r1'])
    expect(store.read().panel.kind).toBe('ready')
  })

  it('M1-01: switching back to a blank cached tab re-reads it after recovery', async () => {
    let blocked = true
    const rows = vi.fn(async (queue: MergeQueue) => blocked
      ? ({ ok: false, failure: { kind: 'blocked', code: 'merge-state-blocked', readiness: { code: 'merge-state-migration-blocked', message: 'raw' } } } as MergeOutcome<QueuePage>)
      : ({ ok: true, payload: { queue, expiredOnly: false, items: [row('r1')], counts: view().counts } } as MergeOutcome<QueuePage>))
    const store = new MergeStore(source({ rows }), { view: view(), rows: [row('old')], queue: 'verify' })
    await store.loadQueue('pending', false)
    expect(store.read().viewState.phase).toBe('blocked')
    blocked = false
    store.select('pending')
    await Promise.resolve()
    await Promise.resolve()
    expect(rows).toHaveBeenLastCalledWith('pending', undefined, false)
    expect(store.read().current.phase).toBe('ready')
  })

  it('appends pages with an opaque cursor', async () => {
    const pages = new Map<string | undefined, QueuePage>([
      [undefined, { queue: 'pending', expiredOnly: false, items: [row('p1')], counts: view().counts, nextCursor: 'cursor-2' }],
      ['cursor-2', { queue: 'pending', expiredOnly: false, items: [row('p2')], counts: view().counts }],
    ])
    const rows = vi.fn(async (_queue, cursor) => ({ ok: true, payload: pages.get(cursor)! } as MergeOutcome<QueuePage>))
    const store = new MergeStore(source({ rows }))
    await store.loadQueue('pending', false)
    store.loadMore()
    await Promise.resolve()
    expect((store.read().current.data ?? []).map(item => item.id)).toEqual(['p1', 'p2'])
    expect(rows).toHaveBeenCalledWith('pending', 'cursor-2', false)
  })

  it('keeps already loaded rows and the cursor when a later page fails', async () => {
    let call = 0
    const rows = vi.fn(async (): Promise<MergeOutcome<QueuePage>> => {
      call += 1
      if (call === 1) return { ok: true, payload: { queue: 'pending', expiredOnly: false, items: [row('p1')], counts: view().counts, nextCursor: 'cursor-2' } }
      return { ok: false, failure: problem('server') }
    })
    const store = new MergeStore(source({ rows }))
    await store.loadQueue('pending', false)
    const before = store.read().current
    expect((before.data ?? []).map(item => item.id)).toEqual(['p1'])
    expect(before.nextCursor).toBe('cursor-2')
    store.loadMore()
    await Promise.resolve()
    await Promise.resolve()
    const after = store.read().current
    expect(after.phase).toBe('ready')
    expect((after.data ?? []).map(item => item.id)).toEqual(['p1'])
    expect(after.nextCursor).toBe('cursor-2')
    expect(after.lastFailure?.kind).toBe('problem')
    expect(rows).toHaveBeenCalledWith('pending', 'cursor-2', false)
  })

  it('switches to empty and ready without overlap', async () => {
    const store = new MergeStore(source({ rows: vi.fn(async () => ({ ok: true, payload: { queue: 'pending', expiredOnly: false, items: [], counts: view().counts } } as MergeOutcome<QueuePage>)) }))
    await store.loadQueue('pending', false)
    expect(store.read().current.phase).toBe('empty')
    // The view has not answered yet, so the PANEL is still loading: the documented priority puts a
    // view read in flight above the rows' empty phase (SYS-G13-MERGE-STATE transition table).
    expect(store.read().panel.kind).toBe('loading')
    await store.loadView()
    expect(store.read().panel.kind).toBe('empty')
  })

  it('SYS-G13-MERGE-STATE: the panel transition table keeps blocked first and each failure visible', async () => {
    // blocked outranks a view failure
    const store = new MergeStore(source(), { view: view(), rows: [row('r1')] })
    expect(store.read().panel.kind).toBe('ready')
    await store.loadQueue('pending', false)
    expect(store.read().panel.kind).toBe('ready')
    const blockedRows = vi.fn(async () => ({ ok: false, failure: { kind: 'blocked', code: 'merge-state-blocked', readiness: { code: 'merge-state-fwd', message: 'raw' } } } as MergeOutcome<QueuePage>))
    const blockedStore = new MergeStore(source({ rows: blockedRows }), { view: view(), rows: [row('r1')] })
    await blockedStore.loadQueue('pending', false)
    expect(blockedStore.read().panel).toMatchObject({ kind: 'blocked', failure: { code: 'merge-state-blocked' } })
    // a first view failure is an error panel; a rows failure with no rows is too
    const firstView = new MergeStore(source({ view: async () => ({ ok: false, failure: problem('server') } as MergeOutcome<MergeViewPayload>) }))
    await firstView.loadView()
    expect(firstView.read().panel).toMatchObject({ kind: 'error' })
    const firstRows = new MergeStore(source({ rows: async () => ({ ok: false, failure: problem('server') } as MergeOutcome<QueuePage>) }), { view: view() })
    await firstRows.loadQueue('pending', false)
    expect(firstRows.read().panel).toMatchObject({ kind: 'error' })
  })

  it('SYS-G13-TICKETS: a superseded overlay read cannot replace a newer one', async () => {
    let resolveBody: ((value: MergeOutcome<MergeBody>) => void) | undefined
    const body = vi.fn((name: string): Promise<MergeOutcome<MergeBody>> => name === 'slow'
      ? new Promise(resolve => { resolveBody = resolve })
      : Promise.resolve({ ok: true, payload: { name, side: 'live', text: 'fast', markdown: false, truncated: false, totalBytes: 4 } }))
    const store = new MergeStore(source({ body }), { view: view(), rows: [row('r1')] })
    const slow = store.openBody('slow', 'live')
    await store.openBody('fast', 'live')
    expect(store.read().overlay).toMatchObject({ kind: 'body', name: 'fast', state: { phase: 'ready' } })
    resolveBody?.({ ok: true, payload: { name: 'slow', side: 'live', text: 'late', markdown: false, truncated: false, totalBytes: 4 } })
    await slow
    expect(store.read().overlay).toMatchObject({ kind: 'body', name: 'fast' })
  })
})
