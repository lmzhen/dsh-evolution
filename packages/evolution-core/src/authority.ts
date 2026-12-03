/**
 * The family's one mutual-exclusion entry (W9-authority, invariant I1).
 *
 * Cross-process exclusion is the platform's writer lock (`withFileLock` from
 * `@deepseek-ai/dsh-atomic-write`): one lock per evolution home, so every scope shares it and two
 * scopes can never deadlock against each other. In-process callers queue FIFO through a promise
 * tail, so writers run in invocation order instead of racing for the platform lock.
 *
 * `scope` carries the nesting order only (`tree` outside, `state` inside — the merge shell writes
 * state while it holds the tree). Re-entrancy is explicit: `runNested` declares "this operation is
 * inside a held one", and the held context is tracked per authority instance so a second authority
 * for the same home is not mistaken for a re-entry. An undeclared re-entry throws instead of
 * waiting on the platform lock forever.
 *
 * A failed release never masks the body's outcome: an operation whose write already landed keeps
 * its result, and the failure is recorded for {@link HomeAuthority.releaseFailure} and `repair()`.
 * @module @deepseek-ai/dsh-evolution-core/authority
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { withFileLock as platformFileLock } from '@deepseek-ai/dsh-evolution-platform/values/fs'
import { isProcessAlive } from './io.ts'

/** The lock handle a serialized body receives; `release` is a no-op when a scope owns it. */
export interface TreeLock {
  readonly token: string
  readonly epoch: number
  readonly path: string
  readonly acquiredAt: number
  release(): Promise<void>
  assertHeld(): Promise<boolean>
}

/** Who holds the home lock right now, for doctor rows; `undefined` means free or unreadable. */
export async function authorityHolder(home: string): Promise<{ readonly pid: number } | undefined> {
  try {
    const raw = await readFile(join(home, '.authority', 'home.lock'), 'utf8')
    const pid = Number.parseInt(raw.trim(), 10)
    return Number.isInteger(pid) && pid > 0 ? { pid } : undefined
  } catch (error) {
    // ENOENT means free; anything else means we could not read the lock and must not call it free.
    if ((error as { code?: unknown }).code === 'ENOENT') return undefined
    throw error
  }
}

/** The write scopes the family serializes. `tree` is the outer scope, `state` the inner one. */
export type LockScope = 'tree' | 'state'

const ORDER: Readonly<Record<LockScope, number>> = { tree: 0, state: 1 }

const DEFAULT_WAIT_MS = 5_000

/** The scopes one authority holds in the current async call context. */
interface HeldContext {
  readonly owner: HomeAuthority
  readonly scopes: ReadonlySet<LockScope>
}

const CONTEXT = new AsyncLocalStorage<HeldContext>()

/** The platform lock timed out: another writer holds the home. */
export class AuthorityBusyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthorityBusyError'
  }
}

/** A caller took a scope it already holds without declaring the nesting. */
export class AuthorityReentryError extends Error {
  constructor(scope: LockScope) {
    super('authority: "' + scope + '" would be re-entered; use runNested() inside a held operation')
    this.name = 'AuthorityReentryError'
  }
}

/** A caller took the outer scope while already holding the inner one. */
export class AuthorityOrderError extends Error {
  constructor(outer: LockScope, inner: LockScope) {
    super('lock order violation: scope "' + inner + '" is held but "' + outer + '" was requested; take tree before state')
    this.name = 'AuthorityOrderError'
  }
}

export interface HomeAuthorityOptions {
  /** Evolution home; the lock lives under `<home>/.authority/`. */
  readonly home: string
  /** How long to wait for the home lock. Default 5000 ms. */
  readonly waitMs?: number
  /** Test seam: the platform lock primitive. Production omits it. */
  readonly lock?: typeof platformFileLock
}

/** A release that failed after the body ran; never a reason to report the write as failed. */
export interface AuthorityReleaseFailure {
  readonly scope: LockScope
  readonly error: Error
}

/** A held home lock in lease form, for call sites that span several awaits. */
export interface AuthorityLease {
  assertHeld(): boolean
  /** Resolves after the home lock is released; a release failure is recorded, not thrown. */
  release(): Promise<void>
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/** True when the platform lock refused within its wait budget. */
function isBusy(error: unknown): boolean {
  return error instanceof Error && /timed out waiting for the writer lock/.test(error.message)
}

/**
 * One home-wide writer authority. Every durable writer calls {@link HomeAuthority.runExclusive};
 * an operation that runs inside another held operation calls {@link HomeAuthority.runNested}.
 */
/**
 * Per-target cross-process locks for the scoped authority.
 *
 * Each key gets its own platform writer lock under
 * `<home>/.authority/targets/<sha256(key)>.lock`; keys are acquired in lexical
 * order. Different keys therefore do not exclude each other across processes,
 * while one key remains mutually exclusive. This class is the kernel only; the
 * mutation authority wires it into UnitTransaction after its behavior is
 * proven.
 */
export class TargetLockSet {
  private readonly tails = new Map<string, Promise<unknown>>()
  private releaseError: Error | undefined
  private readonly brokenKeys = new Set<string>()

  /** Last release failure; diagnostics only, never a reason to wedge the key queue. */
  get lastReleaseError(): Error | undefined { return this.releaseError }

  constructor(
    private readonly home: string,
    private readonly waitMs = DEFAULT_WAIT_MS,
    private readonly lock: typeof platformFileLock = platformFileLock,
  ) {}

  /**
   * Run a task under all supplied target keys.
   * @param keys - canonical target keys; duplicate/unsorted input is normalized.
   * @param body - the critical section.
   * @returns the body's value.
   */
  async run<T>(keys: readonly string[], body: () => Promise<T>): Promise<T> {
    const ordered = [...new Set(keys)].sort()
    return await this.acquire(ordered, 0, body)
  }

  /** Held target queues, for leak assertions. */
  get size(): number {
    return this.tails.size
  }

  /**
   * Acquire a lease over one or more target keys without running a body.
   * Keys are normalized/sorted; a failed acquisition releases every already-held key.
   */
  async acquireLease(keys: readonly string[]): Promise<{ release(): Promise<void> }> {
    const ordered = [...new Set(keys)].sort()
    const leases: Array<() => Promise<void>> = []
    try {
      for (const key of ordered) leases.push(await this.acquireKey(key))
    } catch (error) {
      for (const release of leases.reverse()) {
        try { await release() } catch { /* keep releasing the remaining keys */ }
      }
      throw error
    }
    let released = false
    return {
      release: async () => {
        if (released) return
        released = true
        for (const release of leases.reverse()) await release()
      },
    }
  }

  private async acquireKey(key: string): Promise<() => Promise<void>> {
    const prior = this.tails.get(key) ?? Promise.resolve()
    let releaseGate!: () => void
    const gate = new Promise<void>((resolve) => { releaseGate = resolve })
    const tail = prior.then(() => gate)
    this.tails.set(key, tail)
    await prior

    let releaseLock!: () => void
    const held = new Promise<void>((resolve) => { releaseLock = resolve })
    let acquiredResolve!: () => void
    const acquired = new Promise<void>((resolve) => { acquiredResolve = resolve })
    const done = this.withLockFile(key, async () => {
      acquiredResolve()
      await held
    })
    done.catch(() => {})

    try {
      await Promise.race([acquired, done])
    } catch (error) {
      releaseGate()
      if (this.tails.get(key) === tail) this.tails.delete(key)
      throw error
    }

    let released = false
    return async () => {
      if (released) return
      released = true
      releaseLock()
      try {
        await done
      } catch (error) {
        this.releaseError = error instanceof Error ? error : new Error(String(error))
        this.brokenKeys.add(key)
      } finally {
        releaseGate()
        if (this.tails.get(key) === tail) this.tails.delete(key)
      }
    }
  }

  private async acquire<T>(keys: readonly string[], index: number, body: () => Promise<T>): Promise<T> {
    const key = keys[index]
    if (key === undefined) return await body()
    const prior = this.tails.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const tail = prior.then(() => gate)
    this.tails.set(key, tail)
    await prior
    try {
      return await this.withLockFile(key, async () => await this.acquire(keys, index + 1, body))
    } finally {
      release()
      if (this.tails.get(key) === tail) this.tails.delete(key)
    }
  }

  /**
   * Remove target lock files left by a release failure, but only when the
   * recorded owner process is gone. A live owner is reported as skipped.
   */
  async repair(): Promise<{ readonly repaired: readonly string[]; readonly skipped: readonly string[] }> {
    const repaired: string[] = []
    const skipped: string[] = []
    for (const key of [...this.brokenKeys]) {
      const path = this.lockPath(key) + '.lock'
      let removed = false
      try {
        removed = await removeExitedLock(path)
      } catch {
        removed = false
      }
      if (removed) {
        this.brokenKeys.delete(key)
        repaired.push(key)
      } else skipped.push(key)
    }
    return { repaired, skipped }
  }

  private lockPath(key: string): string {
    const digest = createHash('sha256').update(key).digest('hex')
    return join(this.home, '.authority', 'targets', digest)
  }

  private async withLockFile<T>(key: string, body: () => Promise<T>): Promise<T> {
    const path = this.lockPath(key)
    await mkdir(dirname(path), { recursive: true })
    return await this.lock(path, body, { waitMs: this.waitMs })
  }
}

/**
 * Remove a lock file only through the platform's takeover claim protocol: write a claim named
 * after the exact recorded holder, re-read under it, then remove only if the record and its dead
 * PID are unchanged. A repair that rm()s directly can delete a lock another contender acquired
 * after the dead holder's.
 * @param lockPath - the lock file to remove.
 * @returns true when this call removed it (or it was already absent).
 */
async function removeExitedLock(lockPath: string): Promise<boolean> {
  let record: string
  try {
    record = await readFile(lockPath, 'utf8')
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return true
    throw error
  }
  const pid = Number.parseInt(record.trim(), 10)
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isProcessAlive(pid)) return false
  const claim = lockPath + '.takeover-' + createHash('sha256').update(record).digest('hex').slice(0, 16)
  try {
    await writeFile(claim, String(process.pid) + '\n', { mode: 0o600, flag: 'wx' })
  } catch (error) {
    const code = (error as { code?: unknown }).code
    if (code === 'EEXIST' || code === 'EPERM') return false
    throw error
  }
  try {
    let again: string
    try {
      again = await readFile(lockPath, 'utf8')
    } catch (error) {
      if ((error as { code?: unknown }).code === 'ENOENT') return true
      throw error
    }
    if (again !== record) return false
    const againPid = Number.parseInt(again.trim(), 10)
    if (Number.isInteger(againPid) && againPid > 0 && againPid !== process.pid && isProcessAlive(againPid)) return false
    try {
      await rm(lockPath, { force: true })
    } catch {
      return false
    }
    try {
      await readFile(lockPath, 'utf8')
      return false
    } catch (error) {
      return (error as { code?: unknown }).code === 'ENOENT'
    }
  } finally {
    await rm(claim, { force: true }).catch(() => {})
  }
}

export class HomeAuthority {
  private readonly options: HomeAuthorityOptions
  private readonly held = new Map<LockScope, number>()
  private tail: Promise<void> = Promise.resolve()
  private pending: AuthorityReleaseFailure | undefined

  constructor(options: HomeAuthorityOptions) {
    this.options = options
  }

  /** The lock path the platform primitive writes its `<path>.lock` beside. */
  private get lockBase(): string {
    return join(this.options.home, '.authority', 'home')
  }

  /** The last release failure, if any; diagnostics only. */
  get releaseFailure(): AuthorityReleaseFailure | undefined {
    return this.pending
  }

  /** True while the current call context (or this instance) holds `scope`. */
  assertHeld(scope: LockScope): boolean {
    const context = CONTEXT.getStore()
    if (context?.owner === this) return context.scopes.has(scope)
    return (this.held.get(scope) ?? 0) > 0
  }

  /** True only when THIS async call context already holds `scope` (re-entrant nesting). */
  holdsInContext(scope: LockScope): boolean {
    const context = CONTEXT.getStore()
    return context?.owner === this && context.scopes.has(scope)
  }

  /** True while this instance holds the home lock for any scope. */
  get holding(): boolean {
    return this.held.size > 0
  }

  /**
   * Run `body` inside a held operation: order-checked, no lock acquisition.
   * @param scope - the nested scope; must not be an outer scope of the held one.
   * @param body - the operation to run inline.
   * @returns the body's result.
   */
  async runNested<T>(scope: LockScope, body: () => Promise<T>): Promise<T> {
    const context = CONTEXT.getStore()
    if (context?.owner !== this) throw new AuthorityReentryError(scope)
    for (const outer of context.scopes) {
      if (ORDER[outer] > ORDER[scope]) throw new AuthorityOrderError(outer, scope)
    }
    const scopes = new Set(context.scopes)
    scopes.add(scope)
    return await CONTEXT.run({ owner: this, scopes }, body)
  }

  /**
   * Run `body` while holding the home lock, in invocation order among this instance's callers.
   * @param scope - the write scope; `tree` must be taken before `state`.
   * @param body - the operation to serialize.
   * @returns the body's result; a release failure is recorded, never thrown over it.
   */
  async runExclusive<T>(scope: LockScope, body: () => Promise<T>): Promise<T> {
    if (CONTEXT.getStore()?.owner === this) throw new AuthorityReentryError(scope)
    const previous = this.tail
    let releaseNext: () => void = () => {}
    this.tail = new Promise<void>(resolve => { releaseNext = resolve })
    await previous
    try {
      return await this.acquireAndRun(scope, body)
    } finally {
      releaseNext()
    }
  }

  private async acquireAndRun<T>(scope: LockScope, body: () => Promise<T>): Promise<T> {
    const lock = this.options.lock ?? platformFileLock
    await mkdir(dirname(this.lockBase), { recursive: true })
    let outcome: { readonly landed: true; readonly value: T } | { readonly landed: false; readonly error: unknown } | undefined
    let releaseError: unknown
    try {
      await lock(this.lockBase, async () => {
        this.held.set(scope, 1)
        try {
          outcome = { landed: true, value: await CONTEXT.run({ owner: this, scopes: new Set([scope]) }, body) }
        } catch (error) {
          outcome = { landed: false, error }
        } finally {
          this.held.delete(scope)
        }
      }, { waitMs: this.options.waitMs ?? DEFAULT_WAIT_MS })
    } catch (error) {
      releaseError = error
    }
    if (outcome === undefined) {
      const error = releaseError === undefined ? new Error('authority: the lock body never ran') : releaseError
      throw isBusy(error) ? new AuthorityBusyError(asError(error).message) : asError(error)
    }
    if (releaseError !== undefined) this.pending = { scope, error: asError(releaseError) }
    if (outcome.landed) return outcome.value
    throw outcome.error
  }

  /**
   * Hold the home lock until {@link AuthorityLease.release}. The platform lock is callback-scoped,
   * so the lease parks the callback on a gate while the caller works.
   * @param scope - the write scope.
   * @returns the lease.
   */
  async lease(scope: LockScope = 'tree'): Promise<AuthorityLease> {
    let enter: () => void = () => {}
    const entered = new Promise<void>(resolve => { enter = resolve })
    let leave: () => void = () => {}
    const gate = new Promise<void>(resolve => { leave = resolve })
    let failure: Error | undefined
    const running = this.runExclusive(scope, async () => {
      enter()
      await gate
    }).then(() => undefined, (error: unknown) => { failure = asError(error) })
    const raced = await Promise.race([
      entered.then(() => 'entered' as const),
      running.then(() => 'ended' as const),
    ])
    if (raced === 'ended') throw failure ?? new Error('authority: the lease ended before it was granted')
    return {
      assertHeld: () => this.assertHeld(scope),
      release: async () => {
        leave()
        await running
      },
    }
  }

  /**
   * Remove a lock file left behind by a failed release, when no live process holds it.
   * @returns `repaired` when a stale lock was removed, `noop` when nothing needed removing.
   */
  async repair(): Promise<'noop' | 'repaired'> {
    if (this.pending === undefined || this.held.size > 0) return 'noop'
    const lockPath = this.lockBase + '.lock'
    if (!await removeExitedLock(lockPath)) return 'noop'
    this.pending = undefined
    return 'repaired'
  }
}

/** Adapt an authority lease to the `TreeLock` handle older call sites use. */
export function leaseAsTreeLock(lease: AuthorityLease): TreeLock {
  return {
    token: 'authority',
    epoch: 0,
    path: 'authority:tree',
    acquiredAt: Date.now(),
    assertHeld: async () => lease.assertHeld(),
    release: async () => { await lease.release() },
  }
}

/**
 * C4-06: one authority per home INSIDE this process. The re-entrancy context is
 * tracked per instance, so four independent instances over the same home made a
 * nested scope wait on the platform lock (a 5s false-busy). Callers that do not
 * need an isolated lock (all production mounts) share this one.
 * @param options - home and optional wait budget; the first caller's options win.
 * @returns the shared authority for the canonicalized home.
 */
const SHARED_AUTHORITIES = new Map<string, HomeAuthority>()
export function sharedHomeAuthority(options: HomeAuthorityOptions): HomeAuthority {
  const key = resolve(options.home)
  let existing = SHARED_AUTHORITIES.get(key)
  if (existing === undefined) {
    existing = new HomeAuthority({ ...options, home: key })
    SHARED_AUTHORITIES.set(key, existing)
  }
  return existing
}
