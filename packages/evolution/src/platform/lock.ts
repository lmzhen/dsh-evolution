/**
 * Platform adapter for kernel HomeLock: wraps the unmodified rc.2 `withFileLock`
 * (`@deepseek-ai/dsh-atomic-write`; lock file `<anchor>.lock`, record `<pid>\n`).
 * - FILE_LOCK_TIMEOUT -> LockContentionError (kernel maps HOME_BUSY);
 * - release failure after fn returned -> LockReleaseError (kernel commit-aware warning);
 * - operation error stays primary (even when the platform's finally rm also threw);
 * - own-PID residual repair only on double-read `<this pid>\n`, never another PID/malformed/changed.
 */
import { readFile, rm } from 'node:fs/promises'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { LockContentionError, LockReleaseError, type LockPort, type LockWaitOptions } from '../kernel/lock.ts'

export function lockPathFor(anchor: string): string {
  return `${anchor}.lock`
}

export function createPlatformLockPort(deps: { pid?: number; withFileLockImpl?: typeof withFileLock; readRecord?: (path: string) => Promise<string> } = {}): LockPort {
  const pid = deps.pid ?? process.pid
  const lockImpl = deps.withFileLockImpl ?? withFileLock
  const readRecord = deps.readRecord ?? ((path: string) => readFile(path, 'utf8'))

  return {
    async withLock<T>(anchor: string, opts: LockWaitOptions, fn: () => Promise<T>): Promise<T> {
      const lockPath = lockPathFor(anchor)
      const waitMs = opts.waitMs ?? 15_000
      let opError: unknown
      let returned = false
      try {
        const value = await lockImpl(
          anchor,
          async () => {
            try {
              const result = await fn()
              returned = true
              return result
            } catch (e) {
              opError = e
              throw e
            }
          },
          { waitMs, ...(opts.signal ? { signal: opts.signal } : {}) },
        )
        return value as T
      } catch (e) {
        if (opError !== undefined) throw opError
        if (returned) {
          throw new LockReleaseError({ lockPath, cause: (e as { code?: string; message?: string })?.code ?? (e as Error)?.message ?? String(e) }, e)
        }
        if ((e as { code?: string })?.code === 'FILE_LOCK_TIMEOUT') {
          throw new LockContentionError({ lockPath, waitMs })
        }
        throw e
      }
    },

    async tryRepairOwnStaleLock(anchor: string): Promise<'repaired' | 'absent' | 'unsafe'> {
      const lockPath = lockPathFor(anchor)
      const expected = `${pid}\n`
      const read = async (): Promise<{ ok: true; record: string } | { ok: false; reason: 'absent' | 'unsafe' }> => {
        try {
          return { ok: true, record: await readRecord(lockPath) }
        } catch (e) {
          return { ok: false, reason: (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'absent' : 'unsafe' }
        }
      }
      const first = await read()
      if (!first.ok) return first.reason === 'absent' ? 'absent' : 'unsafe'
      if (first.record !== expected) return 'unsafe'
      // Re-read confirmation before unlink: another process may have taken over / re-acquired.
      const second = await read()
      if (!second.ok) return second.reason === 'absent' ? 'absent' : 'unsafe'
      if (second.record !== expected) return 'unsafe'
      try {
        await rm(lockPath, { force: true })
      } catch {
        return 'unsafe'
      }
      return 'repaired'
    },
  }
}
