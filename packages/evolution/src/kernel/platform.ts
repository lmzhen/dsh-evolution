/**
 * Structural adapters for platform seams. They are generic over the platform's
 * FsTarget so src/ stays free of platform imports; runtime supplies the concrete
 * ctx.fs/withFileLock implementations.
 */

import { StoreUnavailableError } from './errors.ts'
import type { FsPort } from './fs.ts'
import type { FencePort } from './types.ts'

const MISSING = new Set(['ENOENT', 'ENOTDIR', 'FS_NOT_FOUND', 'FS_NOT_DIRECTORY'])

function missing(error: unknown): boolean {
  const code = typeof (error as { code?: unknown } | undefined)?.code === 'string'
    ? String((error as { code: string }).code)
    : ''
  return MISSING.has(code)
}

const RETRYABLE = new Set(['EPERM', 'EACCES', 'EBUSY'])

async function retryWrite<T>(operation: () => Promise<T>): Promise<T> {
  let last: unknown
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      last = error
      const code = typeof (error as { code?: unknown } | undefined)?.code === 'string'
        ? String((error as { code: string }).code)
        : ''
      if (!RETRYABLE.has(code)) throw error
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }
  throw last
}

export interface PlatformFsLike<Target> {
  resolve(path: string): Promise<Target>
  readText(target: Target): Promise<string>
  writeText(target: Target, content: string, expected?: unknown): Promise<unknown>
  listDir(target: Target): Promise<ReadonlyArray<{ readonly name: string }>>
  deleteFile(target: Target, expected?: unknown): Promise<unknown>
  stat?(target: Target): Promise<unknown | undefined>
  lstat?(path: string): Promise<unknown | undefined>
  readBytes?(target: Target, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array>
  /** P-ADR-02: absent on the current platform; the adapter fails loud instead of base64 fallback. */
  writeBytes?(target: Target, bytes: Uint8Array, expected?: unknown): Promise<unknown>
}

export class PlatformFsPort<Target> implements FsPort {
  constructor(private readonly fs: PlatformFsLike<Target>) {}

  async readText(path: string): Promise<string | undefined> {
    const target = await this.resolve(path)
    if (target === undefined) return undefined
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.fs.readText(target)
      } catch (error) {
        if (missing(error) && attempt < 2) {
          await new Promise(resolve => setTimeout(resolve, 5))
          continue
        }
        if (missing(error)) return undefined
        throw new StoreUnavailableError(`platform fs read failed: ${path}`, error)
      }
    }
  }

  async writeTextAtomic(path: string, text: string): Promise<void> {
    const target = await this.resolve(path)
    if (target === undefined) throw new StoreUnavailableError(`platform fs cannot resolve path: ${path}`)
    try {
      await retryWrite(async () => await this.fs.writeText(target, text))
    } catch (error) {
      throw new StoreUnavailableError(`platform fs write failed: ${path}`, error)
    }
  }

  async readBytes(path: string): Promise<Uint8Array | undefined> {
    const target = await this.resolve(path)
    if (target === undefined) return undefined
    if (this.fs.readBytes === undefined) {
      throw new StoreUnavailableError('platform fs has no readBytes; binary objects cannot be read')
    }
    try {
      return new Uint8Array(await this.fs.readBytes(target, undefined, 128 * 1024 * 1024))
    } catch (error) {
      if (missing(error)) return undefined
      throw new StoreUnavailableError(`platform fs binary read failed: ${path}`, error)
    }
  }

  async writeBytesAtomic(path: string, bytes: Uint8Array): Promise<void> {
    const target = await this.resolve(path)
    if (target === undefined) throw new StoreUnavailableError(`platform fs cannot resolve path: ${path}`)
    if (this.fs.writeBytes === undefined) {
      // Do not base64/UTF-8 a binary object just to fit the current text-only
      // platform surface: that would hide the missing seam and inflate storage.
      throw new StoreUnavailableError('platform fs has no writeBytes; P-ADR-02 is required for binary objects')
    }
    try {
      await retryWrite(async () => await this.fs.writeBytes!(target, bytes))
    } catch (error) {
      throw new StoreUnavailableError(`platform fs binary write failed: ${path}`, error)
    }
  }

  async list(path: string): Promise<readonly string[]> {
    const target = await this.resolve(path)
    if (target === undefined) return []
    try {
      return (await this.fs.listDir(target)).map(entry => entry.name).sort()
    } catch (error) {
      if (missing(error)) return []
      throw new StoreUnavailableError(`platform fs list failed: ${path}`, error)
    }
  }

  async remove(path: string): Promise<void> {
    const target = await this.resolve(path)
    if (target === undefined) return
    try {
      await this.fs.deleteFile(target)
    } catch (error) {
      if (missing(error)) return
      throw new StoreUnavailableError(`platform fs delete failed: ${path}`, error)
    }
  }

  async exists(path: string): Promise<boolean> {
    const target = await this.resolve(path)
    if (target === undefined) return false
    if (this.fs.stat !== undefined) {
      try {
        return (await this.fs.stat(target)) !== undefined
      } catch (error) {
        if (missing(error)) return false
        throw error
      }
    }
    return (await this.readText(path)) !== undefined
  }

  private async resolve(path: string): Promise<Target | undefined> {
    try {
      return await this.fs.resolve(path)
    } catch (error) {
      if (missing(error)) return undefined
      throw new StoreUnavailableError(`platform fs resolve failed: ${path}`, error)
    }
  }
}

export type PlatformLock = <T>(
  path: string,
  body: () => Promise<T>,
  options?: { readonly waitMs?: number },
) => Promise<T>

/** Adapter over platform withFileLock; the lock path is a platform-resolved path. */
export class PlatformFence implements FencePort {
  constructor(private readonly lock: PlatformLock, private readonly path: string, private readonly waitMs?: number) {}

  async run<T>(body: () => Promise<T>): Promise<T> {
    return await this.lock(this.path, body, this.waitMs === undefined ? undefined : { waitMs: this.waitMs })
  }
}
