import { AsyncLocalStorage } from 'node:async_hooks'
import { EvolutionError } from '../shared/errors.ts'

export interface LockWaitOptions {
  waitMs?: number
  signal?: AbortSignal
}

/** Platform lock adapter contract (implemented in src/platform/lock.ts). */
export interface LockPort {
  withLock<T>(anchor: string, opts: LockWaitOptions, fn: () => Promise<T>): Promise<T>
  /** Only called when this process holds no active writer; must verify own PID + re-read before unlink. */
  tryRepairOwnStaleLock(anchor: string): Promise<'repaired' | 'absent' | 'unsafe'>
}

/** Thrown by a LockPort when lock acquisition fails (contended/timeout). */
export class LockContentionError extends Error {
  readonly code = 'HOME_BUSY'
  readonly params: Record<string, unknown>
  constructor(params: Record<string, unknown> = {}) {
    super('HOME_BUSY')
    this.name = 'LockContentionError'
    this.params = params
  }
}

/** Thrown by a LockPort when the operation ran but releasing the lock failed (16a DCR-1). */
export class LockReleaseError extends Error {
  readonly code = 'LOCK_RELEASE_FAILED'
  readonly params: Record<string, unknown>
  constructor(params: Record<string, unknown> = {}, cause?: unknown) {
    super('LOCK_RELEASE_FAILED', cause !== undefined ? { cause } : undefined)
    this.name = 'LockReleaseError'
    this.params = params
  }
}

const insideLock = new AsyncLocalStorage<boolean>()

export function isInsideHomeLock(): boolean {
  return insideLock.getStore() === true
}

interface Waiter {
  resolve: (release: () => void) => void
  reject: (error: unknown) => void
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * In-process FIFO + platform lock. Nested acquisition from inside a lock callback throws NESTED_TX;
 * concurrent external calls queue. waitMs bounds both the in-process queue and the platform lock wait.
 */
export class HomeLock {
  readonly #port: LockPort
  readonly #anchor: string
  readonly #defaultWaitMs: number
  #busy = false
  #queue: Waiter[] = []
  #idleResolvers: Array<() => void> = []

  constructor(port: LockPort, anchor: string, opts: { defaultWaitMs?: number } = {}) {
    this.#port = port
    this.#anchor = anchor
    this.#defaultWaitMs = opts.defaultWaitMs ?? 15000
  }

  get isHeldByThisProcess(): boolean {
    return this.#busy
  }

  get waiting(): number {
    return this.#queue.length
  }

  async run<T>(fn: () => Promise<T>, opts: LockWaitOptions = {}): Promise<T> {
    if (insideLock.getStore() === true) {
      throw new EvolutionError('NESTED_TX', { reason: 'nested-lock-acquisition' })
    }
    const waitMs = opts.waitMs ?? this.#defaultWaitMs
    const releaseTurn = await this.#acquire(waitMs, opts.signal)
    let result!: T
    let hasResult = false
    let opError: unknown
    try {
      result = await this.#port.withLock(
        this.#anchor,
        { waitMs, ...(opts.signal ? { signal: opts.signal } : {}) },
        async () => {
          try {
            const value = await insideLock.run(true, fn)
            result = value
            hasResult = true
            return value
          } catch (e) {
            opError = e
            throw e
          }
        },
      )
      return result
    } catch (e) {
      if (e instanceof LockReleaseError) {
        // Release failed after fn returned: callers with a committed result must treat it as a warning.
        if (opError !== undefined) throw opError
        if (hasResult) {
          const wrapped = new LockReleaseError(e.params, e)
          ;(wrapped as LockReleaseError & { result?: T }).result = result
          throw wrapped
        }
        throw e
      }
      if (opError !== undefined) throw opError
      if (e instanceof LockContentionError) {
        // One bounded retry only when this process has no other queued/active writer and the port can prove
        // the lock is a stale file owned by this same PID (16a §3.5).
        const repaired = await this.#tryRepair()
        if (repaired === 'repaired') {
          try {
            const value = await this.#port.withLock(
              this.#anchor,
              { waitMs, ...(opts.signal ? { signal: opts.signal } : {}) },
              async () => insideLock.run(true, fn),
            )
            return value
          } catch (retryError) {
            if (retryError instanceof LockReleaseError && opError === undefined) throw retryError
            if (opError !== undefined) throw opError
            throw this.#normalize(retryError, e)
          }
        }
        throw new EvolutionError('HOME_BUSY', { ...e.params, ...(repaired !== 'absent' ? { repair: repaired } : {}) })
      }
      throw this.#normalize(e, e)
    } finally {
      releaseTurn()
    }
  }

  async #tryRepair(): Promise<'repaired' | 'absent' | 'unsafe'> {
    // This call holds the in-process writer turn; only a queued waiter makes own-PID repair unsafe.
    if (this.#queue.length > 0) return 'unsafe'
    try {
      return await this.#port.tryRepairOwnStaleLock(this.#anchor)
    } catch {
      return 'unsafe'
    }
  }

  #normalize(e: unknown, cause: unknown): EvolutionError {
    if (e instanceof EvolutionError) return e
    if (e instanceof LockContentionError) return new EvolutionError('HOME_BUSY', e.params)
    if (e instanceof LockReleaseError) return new EvolutionError('HOME_LOCK_FAILED', { release: true, ...e.params })
    return new EvolutionError('HOME_LOCK_FAILED', { cause: cause instanceof Error ? cause.message : String(cause) })
  }

  #acquire(waitMs: number, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(new EvolutionError('HOME_BUSY', { reason: 'aborted' }))
    if (!this.#busy) {
      this.#busy = true
      return Promise.resolve(() => this.#release())
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, timer: null }
      if (Number.isFinite(waitMs) && waitMs >= 0) {
        waiter.timer = setTimeout(() => {
          const idx = this.#queue.indexOf(waiter)
          if (idx >= 0) this.#queue.splice(idx, 1)
          reject(new EvolutionError('HOME_BUSY', { reason: 'queue-timeout', waitMs }))
        }, waitMs)
      }
      this.#queue.push(waiter)
    })
  }

  #release(): void {
    const next = this.#queue.shift()
    if (next) {
      if (next.timer) clearTimeout(next.timer)
      next.resolve(() => this.#release())
      return
    }
    this.#busy = false
    const resolvers = this.#idleResolvers.splice(0)
    for (const r of resolvers) r()
  }

  /** Resolve once no writer is active or queued (used by close/HMR). */
  idle(): Promise<void> {
    if (!this.#busy && this.#queue.length === 0) return Promise.resolve()
    return new Promise((resolve) => this.#idleResolvers.push(resolve))
  }
}

/** Test utility: an in-process LockPort (not for production; production uses src/platform/lock.ts). */
export function createInMemoryLockPort(): LockPort {
  let held = false
  return {
    async withLock<T>(_anchor: string, _opts: LockWaitOptions, fn: () => Promise<T>): Promise<T> {
      if (held) throw new LockContentionError({ reason: 'in-memory-held' })
      held = true
      try {
        return await fn()
      } finally {
        held = false
      }
    },
    async tryRepairOwnStaleLock(): Promise<'repaired' | 'absent' | 'unsafe'> {
      return 'absent'
    },
  }
}
