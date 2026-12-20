/**
 * RevisionWatcher — cross-process content invalidation for the skills provider
 * (28 §6.2; DCR-G1b-07). Polls the latest content A revision
 * (`contentRevision()`, never full `meta.revision`; B state writes do not advance
 * it) and calls `invalidate()` when it changes. It also subscribes to in-process
 * commits so A-class transactions invalidate immediately; B-class events are
 * ignored. The watcher never takes the home write lock.
 *
 * Failure isolation: a failing poll is warned once per failure streak, retried
 * with exponential backoff, and after `maxConsecutiveFailures` the timer is
 * paused with a `watcher.paused` diagnostic; `resume()`/`start()` restart it.
 * `dispose()` clears the timer and the subscription. All timing, subscription
 * and invalidation surfaces are injected so tests can drive `tick()` with a
 * deterministic clock; defaults use the wall clock and `setInterval` (unref).
 * The interval is clamped to 250–2000 ms (default 1000).
 */
export const REVISION_WATCHER_MIN_INTERVAL_MS = 250
export const REVISION_WATCHER_MAX_INTERVAL_MS = 2000
export const REVISION_WATCHER_DEFAULT_INTERVAL_MS = 1000
export const REVISION_WATCHER_DEFAULT_MAX_FAILURES = 5
const BACKOFF_CAP_FACTOR = 8

/** Minimal diagnostics sink surface (InMemoryDiagnostics/DomainHost satisfy it). */
export interface RevisionWatcherDiagnostics {
  record(area: string, event: { code: string; detail?: string | undefined; at?: number | undefined }): void
}

/** Home publish event subset consumed here (`class` decides A vs B). */
export interface RevisionWatcherEvent {
  readonly rev?: number | undefined
  readonly txId?: string | undefined
  readonly class: 'A' | 'B'
  readonly kind?: string | undefined
}

/** Injected ports (tests pass fakes or the real HomeKernel methods). */
export interface RevisionWatcherDeps {
  /** Latest content A revision (HomeKernel.contentRevision); must not take the lock. */
  readonly contentRevision: () => number
  /** Called when the content revision changed or an in-process A commit landed. */
  readonly invalidate: () => void
  /** Optional in-process subscription (HomeKernel.subscribe); returns an unsubscribe function. */
  readonly subscribe?: ((listener: (event: RevisionWatcherEvent) => void) => () => void) | undefined
  readonly diagnostics?: RevisionWatcherDiagnostics | undefined
  /** Clock used for backoff/tick timestamps; defaults to `Date.now`. */
  readonly now?: (() => number) | undefined
  /** Timer injection for fake timers; defaults to unref'ed `setInterval`. */
  readonly setInterval?: ((callback: () => void, ms: number) => unknown) | undefined
  readonly clearInterval?: ((handle: unknown) => void) | undefined
}

/** Watcher options: interval clamp, failure pause threshold, optional auto-start. */
export interface RevisionWatcherOptions {
  /** Poll interval in ms; clamped to 250–2000 (default 1000). */
  readonly intervalMs?: number | undefined
  /** Consecutive poll failures before the timer is paused (default 5). */
  readonly maxConsecutiveFailures?: number | undefined
  /** Maximum backoff delay between retries (default `intervalMs * 8`). */
  readonly backoffMaxMs?: number | undefined
  /** Call `start()` in the constructor (default false; rows calls start explicitly). */
  readonly autoStart?: boolean | undefined
}

/** Point-in-time watcher state for doctor/status (no second persisted state). */
export interface RevisionWatcherStatus {
  readonly running: boolean
  readonly paused: boolean
  readonly disposed: boolean
  readonly lastRev: number | null
  readonly lastTickAt: number | null
  readonly consecutiveFailures: number
  readonly totalFailures: number
  readonly invalidations: number
  readonly lastError: string | null
}

function errorDetail(error: unknown): string {
  let raw: string
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code
    raw = typeof code === 'string' && code !== '' ? code : error.message
  } else {
    raw = String(error)
  }
  return raw.slice(0, 160)
}

function positiveInt(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.floor(value)) : fallback
}

function defaultSetInterval(callback: () => void, ms: number): unknown {
  const timer: { unref?: () => void } = setInterval(callback, ms)
  timer.unref?.()
  return timer
}

function defaultClearInterval(handle: unknown): void {
  clearInterval(handle as ReturnType<typeof setInterval>)
}

export class RevisionWatcher {
  readonly #contentRevision: () => number
  readonly #invalidate: () => void
  readonly #subscribe: ((listener: (event: RevisionWatcherEvent) => void) => () => void) | undefined
  readonly #diagnostics: RevisionWatcherDiagnostics | undefined
  readonly #now: () => number
  readonly #setInterval: (callback: () => void, ms: number) => unknown
  readonly #clearInterval: (handle: unknown) => void
  readonly #intervalMs: number
  readonly #maxFailures: number
  readonly #backoffMaxMs: number
  #timer: unknown = null
  #unsubscribe: (() => void) | null = null
  #running = false
  #paused = false
  #disposed = false
  #lastRev: number | null = null
  #lastTickAt: number | null = null
  #lastError: string | null = null
  #nextAttemptAt = 0
  #consecutiveFailures = 0
  #totalFailures = 0
  #invalidations = 0
  #warnedFailure = false

  constructor(deps: RevisionWatcherDeps, options: RevisionWatcherOptions = {}) {
    this.#contentRevision = deps.contentRevision
    this.#invalidate = deps.invalidate
    this.#subscribe = deps.subscribe
    this.#diagnostics = deps.diagnostics
    this.#now = deps.now ?? (() => Date.now())
    this.#setInterval = deps.setInterval ?? defaultSetInterval
    this.#clearInterval = deps.clearInterval ?? defaultClearInterval
    const requested = options.intervalMs
    this.#intervalMs = typeof requested === 'number' && Number.isFinite(requested)
      ? Math.min(REVISION_WATCHER_MAX_INTERVAL_MS, Math.max(REVISION_WATCHER_MIN_INTERVAL_MS, Math.floor(requested)))
      : REVISION_WATCHER_DEFAULT_INTERVAL_MS
    this.#maxFailures = positiveInt(options.maxConsecutiveFailures, REVISION_WATCHER_DEFAULT_MAX_FAILURES)
    const backoff = options.backoffMaxMs
    this.#backoffMaxMs = typeof backoff === 'number' && Number.isFinite(backoff)
      ? Math.max(this.#intervalMs, Math.floor(backoff))
      : this.#intervalMs * BACKOFF_CAP_FACTOR
    if (options.autoStart === true) this.start()
  }

  /** Effective clamped poll interval in ms. */
  get intervalMs(): number {
    return this.#intervalMs
  }

  /** Start polling and subscribe to in-process commits; idempotent; no-op after dispose. */
  start(): void {
    if (this.#disposed || this.#running) return
    if (this.#paused) this.#resetFailureState()
    this.#running = true
    this.#bindSubscription()
    if (this.#lastRev === null) {
      try {
        const rev = this.#contentRevision()
        if (typeof rev !== 'number' || !Number.isFinite(rev)) throw new Error('contentRevision returned a non-finite value')
        this.#lastRev = rev
      } catch (error) {
        this.#onFailure(error, this.#now())
      }
    }
    if (!this.#paused) this.#armTimer()
  }

  /** Resume after a failure pause (or start when idle); resets the failure streak. */
  resume(): void {
    if (this.#disposed || (this.#running && !this.#paused)) return
    this.#resetFailureState()
    this.start()
  }

  /**
   * Run one poll immediately (the timer callback calls this). Skips while
   * disposed, paused, or inside a backoff window. A changed content revision
   * invalidates; the first successful observation is the baseline.
   */
  tick(): void {
    if (this.#disposed || this.#paused) return
    const now = this.#now()
    if (now < this.#nextAttemptAt) return
    this.#lastTickAt = now
    let rev: number
    try {
      rev = this.#contentRevision()
      if (typeof rev !== 'number' || !Number.isFinite(rev)) throw new Error('contentRevision returned a non-finite value')
    } catch (error) {
      this.#onFailure(error, now)
      return
    }
    this.#consecutiveFailures = 0
    this.#nextAttemptAt = 0
    this.#warnedFailure = false
    if (this.#lastRev === null) {
      this.#lastRev = rev
      return
    }
    if (rev === this.#lastRev) return
    this.#lastRev = rev
    this.#invalidateNow(rev)
  }

  /** Stop the timer and drop the subscription; idempotent; further ticks are no-ops. */
  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#running = false
    this.#paused = false
    this.#clearTimer()
    const off = this.#unsubscribe
    this.#unsubscribe = null
    if (off !== null) {
      try {
        off()
      } catch {
        // Unsubscribe failures cannot undo disposal.
      }
    }
  }

  /** @returns a fresh point-in-time status snapshot (doctor/status). */
  status(): RevisionWatcherStatus {
    return {
      running: this.#running,
      paused: this.#paused,
      disposed: this.#disposed,
      lastRev: this.#lastRev,
      lastTickAt: this.#lastTickAt,
      consecutiveFailures: this.#consecutiveFailures,
      totalFailures: this.#totalFailures,
      invalidations: this.#invalidations,
      lastError: this.#lastError,
    }
  }

  #bindSubscription(): void {
    if (this.#unsubscribe !== null || this.#subscribe === undefined) return
    try {
      const off = this.#subscribe((event) => this.#onHomeEvent(event))
      this.#unsubscribe = typeof off === 'function' ? off : null
    } catch (error) {
      this.#diag('watcher.error', `subscribe-failed:${errorDetail(error)}`)
    }
  }

  #onHomeEvent(event: RevisionWatcherEvent): void {
    if (this.#disposed || event.class !== 'A') return
    let rev: number | null = typeof event.rev === 'number' && Number.isFinite(event.rev) ? event.rev : null
    if (rev === null) {
      try {
        rev = this.#contentRevision()
      } catch {
        return
      }
    }
    if (typeof rev !== 'number' || !Number.isFinite(rev)) return
    if (this.#lastRev !== null && rev <= this.#lastRev) return
    this.#lastRev = rev
    this.#invalidateNow(rev)
  }

  #invalidateNow(rev?: number): void {
    this.#invalidations += 1
    try {
      this.#invalidate()
    } catch (error) {
      this.#diag('watcher.error', `invalidate-failed:${errorDetail(error)}`)
    }
    if (rev !== undefined) this.#diag('watcher.lastRev', String(rev))
  }

  #onFailure(error: unknown, now: number): void {
    const detail = errorDetail(error)
    this.#consecutiveFailures += 1
    this.#totalFailures += 1
    this.#lastError = detail
    if (!this.#warnedFailure) {
      this.#warnedFailure = true
      this.#diag('watcher.error', detail)
    }
    if (this.#consecutiveFailures >= this.#maxFailures) {
      this.#paused = true
      this.#running = false
      this.#clearTimer()
      this.#diag('watcher.paused', `consecutiveFailures=${this.#consecutiveFailures}`)
      return
    }
    const delay = Math.min(this.#backoffMaxMs, this.#intervalMs * 2 ** (this.#consecutiveFailures - 1))
    this.#nextAttemptAt = now + delay
  }

  #resetFailureState(): void {
    this.#paused = false
    this.#consecutiveFailures = 0
    this.#nextAttemptAt = 0
    this.#warnedFailure = false
    this.#lastError = null
  }

  #armTimer(): void {
    this.#clearTimer()
    try {
      this.#timer = this.#setInterval(() => this.tick(), this.#intervalMs)
    } catch {
      this.#timer = null
    }
  }

  #clearTimer(): void {
    if (this.#timer === null) return
    const timer = this.#timer
    this.#timer = null
    try {
      this.#clearInterval(timer)
    } catch {
      // Clearing a timer failure leaves it to be ignored; disposal still holds.
    }
  }

  #diag(code: string, detail?: string): void {
    try {
      this.#diagnostics?.record('watcher', { code, ...(detail === undefined ? {} : { detail }) })
    } catch {
      // Diagnostics never affect watching.
    }
  }
}
