// @tier fast
/**
 * G04 test fixture: a minimal `ctx.fs` over the real temp tree. `targetKey` is
 * the realpath identity the platform backend produces; `displayPath` keeps the
 * host spelling. The version token is the content hash, deliberately not the
 * platform's private stat tuple — the listener must treat it as opaque.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { Context } from '@deepseek-ai/cordis'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { contentHash } from '@deepseek-ai/dsh-evolution-core'

export function observationVersion(path: string): string | undefined {
  try { return contentHash(readFileSync(path, 'utf8')) } catch { return undefined }
}

function targetOf(path: string): FsTarget {
  let targetKey = path
  try { targetKey = realpathSync.native(path) } catch { /* missing path: keep raw */ }
  return { targetKey, displayPath: path } as FsTarget
}

const fakeFs = {
  async resolve(path: string): Promise<FsTarget> { return targetOf(path) },
  async readText(target: FsTarget): Promise<string> { return readFileSync(target.displayPath, 'utf8') },
  async stat(target: FsTarget): Promise<{ version: string; type: 'file' | 'other'; size?: number } | undefined> {
    try {
      const info = statSync(target.displayPath)
      const version = observationVersion(target.displayPath)
      if (version === undefined) return undefined
      return info.isFile() ? { version, type: 'file', size: info.size } : { version, type: 'other' }
    } catch {
      return undefined
    }
  },
}

/** The fake platform fs, for suites that mount the real tool plugin. */
export const fakeObservationFs = fakeFs

/** A context whose platform fs reads the real temp files. */
export function observedContext(): Context {
  const ctx = new Context()
  ;(ctx.provide as unknown as (name: string, value: unknown) => void).call(ctx, 'fs', fakeFs)
  return ctx
}

/** Let the queued observation tasks run to completion. */
export async function flushObservations(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
}
