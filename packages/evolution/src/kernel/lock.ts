/** Platform lock adapter contract (implemented in src/platform/lock.ts). */
export interface LockWaitOptions {
  waitMs?: number
  signal?: AbortSignal
}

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
