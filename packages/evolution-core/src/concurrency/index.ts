/**
 * The family's one ordered write entry.
 *
 * Lock order is a contract, not a convention:
 *
 *   HomeFence (cross-process) → in-process serial → target/root lock → task
 *
 * A write that needs only the fence (journals, indexes, sidecars) still enters
 * through here, so the order has one owner. Reads never enter this module: a
 * reader must not take a writer's fence.
 *
 * @module @deepseek-ai/dsh-evolution-core/concurrency
 */
import type { MutationLockLease, MutationLockPort } from '../unit-kernel.ts'
import { withFileLock } from '@deepseek-ai/dsh-evolution-platform/values/fs'

/** Structural fence port: the real HomeFence satisfies it. */
export interface WriteFencePort {
  run<T>(body: () => Promise<T>): Promise<T>
}

export interface WritePorts {
  /** Cross-process home fence; absent only in tests that already hold one. */
  readonly fence?: WriteFencePort | undefined
  /** Process-local serial queue; must be entered AFTER the fence. */
  readonly serial?: (<T>(task: () => Promise<T>) => Promise<T>) | undefined
  /** Per-target/root lock; must be entered AFTER the fence and serial. */
  readonly lock?: MutationLockPort | undefined
  /** Platform file lock wrapper (RMW lock), entered AFTER fence/serial. */
  readonly fileLock?: (<T>(task: () => Promise<T>) => Promise<T>) | undefined
  /** Target keys handed to the lock port. */
  readonly targets?: readonly string[] | undefined
}

/**
 * Run one write under the canonical order. Release order is the reverse of
 * acquisition; a failed task still releases every layer.
 * @param ports - the available layers; absent layers are skipped (tests/read-only callers).
 * @param task - the durable write.
 */
export async function withWrite<T>(ports: WritePorts, task: () => Promise<T>): Promise<T> {
  const underLock = async (): Promise<T> => {
    let lease: MutationLockLease | undefined
    if (ports.lock !== undefined) lease = await ports.lock.acquire(ports.targets)
    try {
      return await task()
    } finally {
      await lease?.release()
    }
  }
  const fileLocked = ports.fileLock === undefined ? underLock : async (): Promise<T> => await ports.fileLock!(underLock)
  const serialized = ports.serial === undefined ? fileLocked : async (): Promise<T> => await ports.serial!(fileLocked)
  return ports.fence === undefined ? await serialized() : await ports.fence.run(serialized)
}

/** A keyed process-local serial queue; the key's chain is removed when it drains. */
export function makeKeyedSerialQueue(): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const chains = new Map<string, Promise<unknown>>()
  return <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const previous = chains.get(key) ?? Promise.resolve()
    const run = previous.then(task, task)
    const next = run.then(() => undefined, () => undefined)
    chains.set(key, next)
    void next.then(() => { if (chains.get(key) === next) chains.delete(key) })
    return run
  }
}

/** The platform RMW file lock, wrapped so callers do not import the platform seam directly. */
export async function withPlatformFileLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  return await withFileLock(path, task)
}

/** A read is deliberately lock-free; this marker keeps the intent explicit at call sites. */
export async function withRead<T>(task: () => Promise<T>): Promise<T> {
  return await task()
}
