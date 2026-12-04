/**
 * Platform-backed `EvolutionIo` provider.
 *
 * This is the Phase-B bridge: business code keeps its existing `EvolutionIoLike`
 * seam, while the production backend becomes the platform filesystem
 * (`ctx.fs`, implemented by `@deepseek-ai/dsh-fs-local`) instead of the family's
 * own `node:fs` writer. Target identity, per-target locks and atomic publication
 * therefore have one owner: the platform.
 *
 * Structural `PlatformFs` is deliberate: this package consumes the platform
 * service shape without adding a runtime dependency; every operation is a
 * one-to-one mapping, and no plugin-local write primitive is introduced.
 *
 * @module @deepseek-ai/dsh-evolution-core/io-platform
 */

import type { Context } from '@deepseek-ai/cordis'
import { withFileLock } from '@deepseek-ai/dsh-evolution-platform/values/fs'
import type { EvolutionIo } from './io-registry.ts'


interface PlatformTarget {
  readonly targetKey: string
  readonly displayPath: string
}

interface PlatformInfo {
  readonly version: string
  readonly type: string
  readonly size?: number
}

interface PlatformWriteIntent {
  readonly kind: 'createIfAbsent' | 'replaceIfVersion'
  readonly version?: string
}

/** The public subset of `ctx.fs` this adapter consumes. */
export interface PlatformFs {
  resolve(path: string): Promise<PlatformTarget>
  stat(target: PlatformTarget): Promise<PlatformInfo | undefined>
  readText(target: PlatformTarget): Promise<string>
  writeText(target: PlatformTarget, content: string, expected?: PlatformWriteIntent): Promise<unknown>
  deleteFile(target: PlatformTarget, expected?: { readonly version: string }): Promise<unknown>
  listDir(target: PlatformTarget): Promise<Array<{ readonly name: string }>>
  moveFile(source: PlatformTarget, destination: PlatformTarget, options: unknown): Promise<{ readonly sourceDeleted: boolean }>
  lstat(path: string): Promise<{ readonly type: string } | undefined>
}

const MISSING_CODES = new Set(['FS_NOT_FOUND', 'FS_NOT_DIRECTORY', 'ENOENT', 'ENOTDIR'])

function codeOf(error: unknown): string {
  return typeof (error as { code?: unknown } | undefined)?.code === 'string' ? String((error as { code: string }).code) : ''
}

function isMissing(error: unknown): boolean {
  return MISSING_CODES.has(codeOf(error))
}

function eexist(message: string): Error {
  return Object.assign(new Error(message), { code: 'EEXIST' })
}

/** The platform backend is text-file-only; trees must not be silently text-copied. */
function unsupported(message: string): Error {
  return Object.assign(new Error(message), { code: 'EVOLUTION_IO_UNSUPPORTED' })
}

/** The seam's copy/rename contract is a whole target; the platform backend can only
 * move/copy regular text files. A directory or special file is refused loudly
 * instead of being read as text (C7-02). */
async function requireTextFile(fs: PlatformFs, path: string): Promise<PlatformTarget> {
  const target = await fs.resolve(path)
  let info: PlatformInfo | undefined
  try {
    info = await fs.stat(target)
  } catch (error) {
    if (isMissing(error)) throw new Error('cannot copy missing file: ' + path)
    throw error
  }
  if (info === undefined) throw new Error('cannot copy missing file: ' + path)
  if (info.type !== 'file') {
    throw unsupported('platform io cannot copy/rename ' + info.type + ' target as text: ' + path + ' (use the node backend for directory trees)')
  }
  return target
}

async function readOrNull(fs: PlatformFs, path: string): Promise<string | null> {
  const target = await fs.resolve(path)
  try {
    return await fs.readText(target)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

/**
 * Adapt one platform filesystem service to the family's existing IO seam.
 * @param fs - the platform filesystem service (structurally `ctx.fs`).
 * @returns the provider, ready for `ctx.evolutionIo.registerProvider`.
 */
export function platformEvolutionIo(
  fs: PlatformFs,
  options: { readonly withFileLock?: <T>(path: string, task: () => Promise<T>) => Promise<T> } = {},
): EvolutionIo {
  const lock = options.withFileLock
  return {
    name: 'platform',
    processScope: lock === undefined ? 'single-process' : 'cross-process',
    async readText(path) {
      return await readOrNull(fs, path)
    },
    async writeText(path, content) {
      const target = await fs.resolve(path)
      await fs.writeText(target, content)
    },
    async remove(path) {
      const target = await fs.resolve(path)
      try {
        const info = await fs.stat(target)
        if (info?.type === 'directory') throw unsupported('platform io cannot remove a directory target: ' + path + ' (use the node backend for directory trees)')
        await fs.deleteFile(target)
      } catch (error) {
        if (isMissing(error)) return
        throw error
      }
    },
    async list(path) {
      const target = await fs.resolve(path)
      try {
        return (await fs.listDir(target)).map((entry) => entry.name)
      } catch (error) {
        // EvolutionIoLike contract: a missing directory reads as empty; any
        // other failure surfaces so an unreadable tree is never silent.
        if (isMissing(error)) return []
        throw error
      }
    },
    async exists(path) {
      const target = await fs.resolve(path)
      try {
        return (await fs.stat(target)) !== undefined
      } catch (error) {
        if (isMissing(error)) return false
        throw error
      }
    },
    async rename(path, destination) {
      const source = await requireTextFile(fs, path)
      const target = await fs.resolve(destination)
      const outcome = await fs.moveFile(source, target, {})
      if (outcome.sourceDeleted !== true) throw new Error('platform move retained the source: ' + path)
    },
    async copy(path, destination) {
      const source = await requireTextFile(fs, path)
      const content = await fs.readText(source)
      const target = await fs.resolve(destination)
      await fs.writeText(target, content)
    },
    async size(path) {
      const target = await fs.resolve(path)
      const info = await fs.stat(target)
      return info === undefined || info.type !== 'file' ? null : info.size ?? null
    },
    async isSymlink(path) {
      const info = await fs.lstat(path)
      return info === undefined ? null : info.type === 'symlink'
    },
    async createTextIfAbsent(path, content) {
      const target = await fs.resolve(path)
      try {
        await fs.writeText(target, content, { kind: 'createIfAbsent' })
      } catch (error) {
        if (codeOf(error) === 'FS_ALREADY_EXISTS' || codeOf(error) === 'FS_STALE_VERSION' || codeOf(error) === 'FS_NOT_OBSERVED') {
          throw eexist('target appeared before create: ' + path)
        }
        throw error
      }
    },
    async transact(path, task) {
      const run = async (): Promise<void> => {
      const target = await fs.resolve(path)
      const info = await fs.stat(target)
      const current = info === undefined ? null : await fs.readText(target)
      const next = await task(current)
      if (next === current) return
      if (next === null) {
        if (info === undefined) return
        await fs.deleteFile(target, { version: info.version })
        return
      }
      if (info === undefined) {
        try {
          await fs.writeText(target, next, { kind: 'createIfAbsent' })
        } catch (error) {
          if (codeOf(error) === 'FS_ALREADY_EXISTS' || codeOf(error) === 'FS_STALE_VERSION' || codeOf(error) === 'FS_NOT_OBSERVED') {
            throw eexist('target appeared before write: ' + path)
          }
          throw error
        }
        return
      }
      // G04/C7-02: always replace the whole file with the exact bytes the task
      // returned. `editText` re-derives the write from the old text and can
      // "preserve" a line-ending style the task deliberately changed.
      await fs.writeText(target, next, { kind: 'replaceIfVersion', version: info.version })
      }
      if (lock === undefined) await run()
      else await lock(path, run)
    },
  }
}

export const name = 'evolution-io-platform'
export const inject = ['evolutionIo', 'fs']

/**
 * Register the platform provider as an OPTIONAL backend. It is not the default:
 * `io-node` is the one provider that declares `default: true`, so a host with
 * both mounted still resolves the node backend for a nameless `provider()`.
 * @param ctx - plugin context carrying `evolutionIo` and `fs`.
 */
export function apply(ctx: Context): void {
  const fs = (ctx as unknown as { readonly fs?: PlatformFs }).fs
  if (fs === undefined) throw new Error('evolution-io-platform requires the platform fs service')
  ctx.effect(() => ctx.evolutionIo.registerProvider(platformEvolutionIo(fs, { withFileLock })), 'evolution-io-platform.provider')
}
