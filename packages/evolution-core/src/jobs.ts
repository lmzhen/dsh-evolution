/**
 * The family's one background-execution gate (S3c).
 *
 * Review, curation and maintenance each grew their own timer/queue/guard.
 * `Jobs` centralizes the invariants they share: one run per (kind,key) at a
 * time, a cancellable timeout, and a failure debt the caller can persist.
 * It does not own a scheduler; a caller supplies the cadence and calls `run`.
 *
 * @module @deepseek-ai/dsh-evolution-core/jobs
 */

/** One job's terminal outcome; skipped is not a failure. */
export type JobOutcome<T> =
  | { readonly status: 'succeeded'; readonly value: T }
  | { readonly status: 'skipped'; readonly reason: 'running' }
  | { readonly status: 'failed'; readonly error: Error }
  | { readonly status: 'timeout'; readonly timeoutMs: number }

/** A failure worth retrying later; the caller decides where to persist it. */
export interface JobDebt {
  readonly kind: string
  readonly key: string
  readonly status: 'failed' | 'timeout'
  readonly message: string
}

export interface JobSpec<T> {
  /** What the job does; receives a signal that aborts at the timeout. */
  readonly run: (signal: AbortSignal) => Promise<T>
  readonly timeoutMs?: number | undefined
  /** Called once for failed/timeout; a throw here must not replace the outcome. */
  readonly onDebt?: ((debt: JobDebt) => void | Promise<void>) | undefined
}

/** A cadence owned by Jobs; `immediate` also runs once on schedule. */
export interface ScheduledJobSpec<T> extends JobSpec<T> {
  readonly intervalMs: number
  readonly immediate?: boolean | undefined
}

/** Content-free visibility row for doctor/status surfaces. */
export interface JobStatusView {
  readonly kind: string
  readonly key: string
  readonly startedAt: number
}

const jobKey = (kind: string, key: string): string => kind + '\u0000' + key

/**
 * Run at most one job per (kind,key); a second caller observes `skipped`.
 * Timeout aborts the signal and releases the slot, so the next attempt can run.
 */
export class Jobs {
  private readonly inflight = new Map<string, { readonly startedAt: number; readonly done: Promise<JobOutcome<unknown>> }>()
  private readonly timers = new Map<string, NodeJS.Timeout>()

  /**
   * Execute one job.
   * @param kind - job family (curator/review/maintenance).
   * @param key - the single-flight key within the family.
   * @param spec - body, timeout and optional debt sink.
   * @returns the terminal outcome; never throws for a job failure.
   */
  async run<T>(kind: string, key: string, spec: JobSpec<T>): Promise<JobOutcome<T>> {
    const id = jobKey(kind, key)
    if (this.inflight.has(id)) return { status: 'skipped', reason: 'running' }
    const startedAt = Date.now()
    const { outcome, finished } = this.execute(kind, key, spec)
    this.inflight.set(id, { startedAt, done: outcome as Promise<JobOutcome<unknown>> })
    // The timeout returns early, but the SLOT belongs to the body: a body that
    // ignores the abort must not make a second execution start under the same
    // key. The slot is released only when the body actually settles.
    void finished.then(() => this.inflight.delete(id))
    return await outcome
  }

  /** Snapshot of running jobs; safe to render in diagnostics. */
  status(): readonly JobStatusView[] {
    return [...this.inflight.entries()].map(([id, entry]) => {
      const [kind = '', key = ''] = id.split('\u0000')
      return { kind, key, startedAt: entry.startedAt }
    })
  }

  /**
   * Own one cadence for `(kind,key)`; the timer starts here, not at the caller.
   * A second schedule for the same pair is refused (one cadence per job).
   * @returns a disposer that clears the timer.
   */
  schedule<T>(kind: string, key: string, spec: ScheduledJobSpec<T>): () => void {
    const id = jobKey(kind, key)
    if (this.timers.has(id)) throw new Error('Jobs.schedule: duplicate cadence for ' + kind + '/' + key)
    const tick = (): void => { void this.run(kind, key, spec) }
    const timer = setInterval(tick, spec.intervalMs)
    timer.unref?.()
    this.timers.set(id, timer)
    if (spec.immediate === true) tick()
    return () => {
      if (this.timers.get(id) !== timer) return
      clearInterval(timer)
      this.timers.delete(id)
    }
  }

  /** Stop every cadence this instance owns; in-flight jobs finish but are not rescheduled. */
  dispose(): void {
    for (const timer of this.timers.values()) clearInterval(timer)
    this.timers.clear()
  }

  private execute<T>(kind: string, key: string, spec: JobSpec<T>): { readonly outcome: Promise<JobOutcome<T>>; readonly finished: Promise<void> } {
    const controller = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const timeout = spec.timeoutMs === undefined || spec.timeoutMs <= 0
      ? undefined
      : new Promise<JobOutcome<T>>((resolve) => {
        timer = setTimeout(() => {
          controller.abort()
          resolve({ status: 'timeout', timeoutMs: spec.timeoutMs! })
        }, spec.timeoutMs)
        timer.unref?.()
      })
    let body: Promise<T>
    try {
      body = Promise.resolve(spec.run(controller.signal))
    } catch (error) {
      body = Promise.reject(error)
    }
    // The body may reject after the timeout won; observe it so it cannot
    // surface as an unhandled rejection.
    body.catch(() => {})
    const finished = body.then(() => undefined, () => undefined)
    const raced = timeout === undefined
      ? this.settled(body)
      : Promise.race([this.settled(body), timeout])
    const outcome = raced.then(async (value) => {
      if (timer !== undefined) clearTimeout(timer)
      if (value.status === 'failed' || value.status === 'timeout') await this.debt(kind, key, value, spec)
      return value
    })
    return { outcome, finished }
  }

  private async settled<T>(body: Promise<T>): Promise<JobOutcome<T>> {
    try {
      return { status: 'succeeded', value: await body }
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error : new Error(String(error)) }
    }
  }

  private async debt<T>(kind: string, key: string, outcome: JobOutcome<T>, spec: JobSpec<T>): Promise<void> {
    if (spec.onDebt === undefined) return
    if (outcome.status !== 'failed' && outcome.status !== 'timeout') return
    const debt: JobDebt = outcome.status === 'timeout'
      ? { kind, key, status: 'timeout', message: 'timed out after ' + outcome.timeoutMs + 'ms' }
      : { kind, key, status: 'failed', message: outcome.error.message }
    try {
      await spec.onDebt(debt)
    } catch {
      // A debt sink failure must not replace the job outcome; the caller's
      // status surface still reports failed/timeout.
    }
  }
}
