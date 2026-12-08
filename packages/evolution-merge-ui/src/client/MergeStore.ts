/** Keyed read store for the merge panel. It never writes and keeps DOM state out. */
import { beginRead, createReadTickets, hasData, initialLoadable, readBlocked, readFailed, readFailedKeeping, readSucceeded, type LoadableState } from '@deepseek-ai/dsh-evolution-client-kit'
import type { MergeBody, MergeBlocked, MergeFailure, MergeHistoryItem, MergeOutcome, MergeQueue, MergeRowView, MergeViewPayload, QueuePage } from './api.ts'

export interface MergeSource {
  view(): Promise<MergeOutcome<MergeViewPayload>>
  rows(queue: MergeQueue, cursor?: string, expiredOnly?: boolean): Promise<MergeOutcome<QueuePage>>
  body(name: string, side: 'live' | 'archive', rowId?: string): Promise<MergeOutcome<MergeBody>>
  history(): Promise<MergeOutcome<{ items: MergeHistoryItem[] }>>
}
/** One queue page read: the family five-state read plus the opaque next-page cursor. */
export interface QueueState extends LoadableState<MergeRowView[], MergeFailure> {
  readonly nextCursor?: string | undefined
}
export interface BodyTarget { readonly name: string; readonly side: 'live' | 'archive' }
/** The three overlays, each one five-state read (SYS-G13-STATES). */
export type OverlayState =
  | { kind: 'body'; name: string; side: 'live' | 'archive'; state: LoadableState<MergeBody, MergeFailure> }
  | { kind: 'pair'; a: BodyTarget; b: BodyTarget; state: LoadableState<{ aBody: MergeBody; bBody: MergeBody }, MergeFailure> }
  | { kind: 'history'; state: LoadableState<MergeHistoryItem[], MergeFailure> }

/**
 * SYS-G13-MERGE-STATE: the ONE discriminant the panel renders. Transition table (documented in
 * `g13-sys-design.md`), priority preserved from the old eight-branch derivation:
 * blocked (view or rows) > view error > view loading > rows error > rows loading > rows empty > ready.
 */
export type PanelState =
  | { readonly kind: 'blocked'; readonly failure: MergeBlocked }
  | { readonly kind: 'error'; readonly failure: MergeFailure }
  | { readonly kind: 'loading' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'ready'; readonly failure?: MergeFailure | undefined; readonly refreshing: boolean }

export interface StoreSnapshot {
  view: MergeViewPayload
  viewState: LoadableState<MergeViewPayload, MergeFailure>
  queue: MergeQueue
  expiredOnly: boolean
  current: QueueState
  overlay?: OverlayState | undefined
  /** The one presentation state derived inside the store (never re-derived by the panel). */
  panel: PanelState
}

const emptyView = (): MergeViewPayload => ({
  counts: { verify: 0, pending: 0, fuse: 0, skipped: 0 }, expired: 0,
  commands: [], startCommands: { scan: '/evolution merge scan', pair: '/evolution merge pair <a> <b>' },
  notes: [], degraded: false, approval: { mergeApproval: false },
})
const keyOf = (queue: MergeQueue, expiredOnly: boolean): string => queue + ':' + (expiredOnly ? '1' : '0')
const loadingQueue = (): QueueState => initialLoadable<MergeRowView[], MergeFailure>()

/**
 * Derive the panel's one state. Priority is the OLD condition order, kept on purpose: a blocked
 * readiness read outranks everything, then a first view failure, then a view read in flight, then the
 * rows, then the current tab's own page.
 */
function panelOf(viewState: LoadableState<MergeViewPayload, MergeFailure>, current: QueueState): PanelState {
  if (viewState.phase === 'blocked' && viewState.failure !== undefined && viewState.failure.kind === 'blocked') return { kind: 'blocked', failure: viewState.failure }
  if (current.phase === 'blocked' && current.failure !== undefined && current.failure.kind === 'blocked') return { kind: 'blocked', failure: current.failure }
  if (viewState.phase === 'failed') return { kind: 'error', failure: viewState.failure ?? { kind: 'problem', code: 'server', status: 0 } }
  if (viewState.phase === 'loading') return { kind: 'loading' }
  if (current.phase === 'failed') return { kind: 'error', failure: current.failure ?? { kind: 'problem', code: 'server', status: 0 } }
  if (current.phase === 'loading') return { kind: 'loading' }
  if (current.phase === 'empty') return { kind: 'empty' }
  const failure = viewState.lastFailure ?? current.lastFailure
  return { kind: 'ready', ...(failure === undefined ? {} : { failure }), refreshing: current.refreshing }
}

export interface MergeStoreInitial {
  view?: MergeViewPayload
  rows?: MergeRowView[]
  queue?: MergeQueue
  expiredOnly?: boolean
}

export class MergeStore {
  private readonly source: MergeSource
  private readonly listeners = new Set<() => void>()
  private readonly cache = new Map<string, QueueState>()
  /** Keys whose rows read is actually in flight (a blank cache after a blocked reset is NOT a read). */
  private readonly rowsInFlight = new Set<string>()
  /** SYS-G13-TICKETS: the family's one read-ticket primitive drives view/rows/overlay. */
  private readonly tickets = createReadTickets()
  /** Whether a VIEW read has ever SUCCEEDED; an initial test payload is not a read. */
  private viewReadLanded = false
  private snapshot: StoreSnapshot
  private started = false
  private disposed = false

  constructor(source: MergeSource, initial: MergeStoreInitial = {}) {
    this.source = source
    const queue = initial.queue ?? 'pending'
    const expiredOnly = queue === 'pending' ? (initial.expiredOnly ?? false) : false
    const initialRows = initial.rows
    const current: QueueState = initialRows === undefined
      ? loadingQueue()
      : { ...readSucceeded<MergeRowView[], MergeFailure>(initialRows, initialRows.length === 0) }
    if (initialRows !== undefined) this.cache.set(keyOf(queue, expiredOnly), current)
    const viewState: LoadableState<MergeViewPayload, MergeFailure> = initial.view === undefined
      ? initialLoadable<MergeViewPayload, MergeFailure>()
      : readSucceeded<MergeViewPayload, MergeFailure>(initial.view)
    this.snapshot = {
      view: initial.view ?? emptyView(),
      viewState,
      queue,
      expiredOnly,
      current,
      panel: panelOf(viewState, current),
    }
  }

  readonly read = (): StoreSnapshot => this.snapshot
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(): void {
    if (this.disposed) return
    for (const listener of this.listeners) listener()
  }
  private set(next: Omit<StoreSnapshot, 'panel'>): void {
    this.snapshot = { ...next, panel: panelOf(next.viewState, next.current) }
    this.emit()
  }
  private isCurrent(queue: MergeQueue, expiredOnly: boolean): boolean {
    return this.snapshot.queue === queue && this.snapshot.expiredOnly === expiredOnly
  }

  start(): void {
    if (this.disposed) return
    // The store survives an unmounted tab; a remount must re-read instead of showing the
    // snapshot it left behind. The first mount still does exactly one load.
    if (this.started) {
      this.refresh()
      return
    }
    this.started = true
    void this.loadView()
    void this.loadQueue(this.snapshot.queue, this.snapshot.expiredOnly)
  }

  async loadView(showLoading = true): Promise<void> {
    const ticket = this.tickets.bump('view')
    if (showLoading) {
      // A readable view stays readable and is marked as refreshing; only a first read shows loading.
      this.set({ ...this.snapshot, viewState: hasData(this.snapshot.viewState)
        ? beginRead(this.snapshot.viewState)
        : { phase: 'loading', refreshing: true } })
    }
    const outcome = await this.source.view()
    if (this.disposed || !this.tickets.isCurrent('view', ticket)) return
    const previous = this.snapshot
    if (!outcome.ok) {
      if (outcome.failure.kind === 'blocked') {
        this.resetToBlocked(outcome.failure)
        return
      }
      // A failed BACKGROUND refresh keeps the readable view and reports an inline error;
      // only a first load with nothing to read may enter the error state.
      this.set({ ...previous, viewState: this.viewReadLanded
        ? readFailedKeeping(previous.viewState, outcome.failure)
        : readFailed<MergeViewPayload, MergeFailure>(outcome.failure) })
      return
    }
    const wasBlocked = previous.viewState.phase === 'blocked'
    this.viewReadLanded = true
    const viewState = readSucceeded<MergeViewPayload, MergeFailure>(outcome.payload)
    this.set({ ...previous, view: outcome.payload, viewState })
    if (wasBlocked && !hasData(previous.current)) void this.loadQueue(previous.queue, previous.expiredOnly)
  }

  /** A blocked readiness read is global: the view, every cached tab and the current tab go blank. */
  private resetToBlocked(failure: MergeBlocked): void {
    for (const key of this.cache.keys()) this.cache.set(key, loadingQueue())
    const current = loadingQueue()
    this.set({ ...this.snapshot, viewState: readBlocked<MergeViewPayload, MergeFailure>(failure), current })
  }

  async loadQueue(queue: MergeQueue, expiredOnly: boolean, cursor?: string): Promise<void> {
    const key = keyOf(queue, expiredOnly)
    const ticket = this.tickets.bump('rows:' + key)
    this.rowsInFlight.add(key)
    try {
      const previous = this.cache.get(key) ?? loadingQueue()
      const hasRows = (previous.data?.length ?? 0) > 0
      const next: QueueState = cursor === undefined
        ? hasRows
          ? { ...beginRead(previous), ...(previous.nextCursor === undefined ? {} : { nextCursor: previous.nextCursor }) }
          : loadingQueue()
        : {
          phase: 'loading',
          refreshing: true,
          ...(previous.data === undefined ? {} : { data: previous.data }),
          ...(previous.nextCursor === undefined ? {} : { nextCursor: previous.nextCursor }),
        }
      this.cache.set(key, next)
      if (this.isCurrent(queue, expiredOnly)) this.set({ ...this.snapshot, current: next })
      const outcome = await this.source.rows(queue, cursor, queue === 'pending' && expiredOnly)
      if (this.disposed || !this.tickets.isCurrent('rows:' + key, ticket)) return
      if (!outcome.ok) {
        if (outcome.failure.kind === 'blocked') {
          this.resetToBlocked(outcome.failure)
          return
        }
        const failed: QueueState = hasRows
          ? {
            ...readFailedKeeping<MergeRowView[], MergeFailure>(previous, outcome.failure),
            ...(previous.nextCursor === undefined ? {} : { nextCursor: previous.nextCursor }),
          }
          : { ...readFailed<MergeRowView[], MergeFailure>(outcome.failure) }
        this.cache.set(key, failed)
        if (this.isCurrent(queue, expiredOnly)) this.set({ ...this.snapshot, current: failed })
        return
      }
      const items = cursor === undefined ? outcome.payload.items : [...(previous.data ?? []), ...outcome.payload.items]
      const ready: QueueState = {
        ...readSucceeded<MergeRowView[], MergeFailure>(items, items.length === 0),
        ...(outcome.payload.nextCursor === undefined ? {} : { nextCursor: outcome.payload.nextCursor }),
      }
      this.cache.set(key, ready)
      if (this.isCurrent(queue, expiredOnly)) this.set({ ...this.snapshot, current: ready, expiredOnly, queue })
    } finally {
      this.rowsInFlight.delete(key)
    }
  }

  select(queue: MergeQueue): void {
    const expiredOnly = queue === 'pending' ? this.snapshot.expiredOnly : false
    if (queue === this.snapshot.queue && expiredOnly === this.snapshot.expiredOnly) return
    const key = keyOf(queue, expiredOnly)
    const cached = this.cache.get(key)
    const current = cached ?? loadingQueue()
    this.set({ ...this.snapshot, queue, expiredOnly, current, overlay: undefined })
    // M1-01: a blocked view/reset leaves every cached tab blank; switching back must re-read
    // instead of showing a blank tab until a manual refresh. A ready cache is shown immediately but
    // re-read in the background: the view counters are fresh, so a cache-only tab would show stale
    // rows beside a new count without saying so (P2-25).
    if (!this.rowsInFlight.has(key)) void this.loadQueue(queue, expiredOnly)
  }

  toggleExpired(): void {
    if (this.snapshot.queue !== 'pending') return
    const expiredOnly = !this.snapshot.expiredOnly
    const key = keyOf('pending', expiredOnly)
    const cached = this.cache.get(key)
    const current = cached ?? loadingQueue()
    this.set({ ...this.snapshot, expiredOnly, current, overlay: undefined })
    if (cached === undefined || (cached.phase === 'loading' && !this.rowsInFlight.has(key))) void this.loadQueue('pending', expiredOnly)
  }

  refresh(): void {
    if (this.disposed) return
    void this.loadView(true)
    void this.loadQueue(this.snapshot.queue, this.snapshot.expiredOnly)
  }

  loadMore(): void {
    const current = this.snapshot.current
    if (current.nextCursor === undefined || current.phase === 'loading' || this.snapshot.viewState.phase === 'blocked') return
    void this.loadQueue(this.snapshot.queue, this.snapshot.expiredOnly, current.nextCursor)
  }

  async openBody(name: string, side: 'live' | 'archive', rowId?: string): Promise<void> {
    const ticket = this.tickets.bump('overlay')
    this.set({ ...this.snapshot, overlay: { kind: 'body', name, side, state: { phase: 'loading', refreshing: true } } })
    const outcome = await this.source.body(name, side, rowId)
    if (this.disposed || !this.tickets.isCurrent('overlay', ticket)) return
    if (!outcome.ok) {
      if (outcome.failure.kind === 'blocked') {
        this.resetToBlocked(outcome.failure)
        return
      }
      this.set({ ...this.snapshot, overlay: { kind: 'body', name, side, state: readFailed<MergeBody, MergeFailure>(outcome.failure) } })
      return
    }
    this.set({ ...this.snapshot, overlay: { kind: 'body', name, side, state: readSucceeded<MergeBody, MergeFailure>(outcome.payload) } })
  }

  async openPair(a: BodyTarget, b: BodyTarget, rowId?: string): Promise<void> {
    const ticket = this.tickets.bump('overlay')
    this.set({ ...this.snapshot, overlay: { kind: 'pair', a, b, state: { phase: 'loading', refreshing: true } } })
    const [left, right] = await Promise.all([
      this.source.body(a.name, a.side, rowId),
      this.source.body(b.name, b.side, rowId),
    ])
    if (this.disposed || !this.tickets.isCurrent('overlay', ticket)) return
    if (!left.ok || !right.ok) {
      const failure = !left.ok ? left.failure : !right.ok ? right.failure : undefined
      if (failure?.kind === 'blocked') {
        this.resetToBlocked(failure)
        return
      }
      const failed: LoadableState<{ aBody: MergeBody; bBody: MergeBody }, MergeFailure> = readFailed(failure ?? { kind: 'problem', code: 'server', status: 0 })
      this.set({ ...this.snapshot, overlay: { kind: 'pair', a, b, state: failed } })
      return
    }
    this.set({
      ...this.snapshot,
      overlay: { kind: 'pair', a, b, state: readSucceeded<{ aBody: MergeBody; bBody: MergeBody }, MergeFailure>({ aBody: left.payload, bBody: right.payload }) },
    })
  }

  async openHistory(): Promise<void> {
    const ticket = this.tickets.bump('overlay')
    this.set({ ...this.snapshot, overlay: { kind: 'history', state: { phase: 'loading', refreshing: true } } })
    const outcome = await this.source.history()
    if (this.disposed || !this.tickets.isCurrent('overlay', ticket)) return
    if (!outcome.ok) {
      if (outcome.failure.kind === 'blocked') {
        this.resetToBlocked(outcome.failure)
        return
      }
      this.set({ ...this.snapshot, overlay: { kind: 'history', state: readFailed<MergeHistoryItem[], MergeFailure>(outcome.failure) } })
      return
    }
    this.set({
      ...this.snapshot,
      overlay: { kind: 'history', state: readSucceeded<MergeHistoryItem[], MergeFailure>(outcome.payload.items, outcome.payload.items.length === 0) },
    })
  }

  closeOverlay(): void {
    this.tickets.bump('overlay')
    this.set({ ...this.snapshot, overlay: undefined })
  }

  dispose(): void {
    this.disposed = true
    this.listeners.clear()
  }
}
