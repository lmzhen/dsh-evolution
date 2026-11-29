/**
 * Test-only NodeFsPort for exercising the file kernel against a real filesystem.
 * Production uses the platform ctx.fs adapter; this file is never exported from
 * the package entry and must not be imported by src/.
 */

import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { FsPort } from '../../src/kernel/index.ts'

async function retryRename(source: string, target: string): Promise<void> {
  let last: unknown
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      await rename(source, target)
      return
    } catch (error) {
      last = error
      const code = (error as { code?: string }).code
      if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }
  throw last
}

async function atomicWrite(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = join(dirname(path), `.tmp-${randomBytes(6).toString('hex')}`)
  try {
    await writeFile(temp, data)
    await retryRename(temp, path)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

export class NodeFsPort implements FsPort {
  async readText(path: string): Promise<string | undefined> {
    try {
      return await readFile(path, 'utf8')
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return undefined
      throw error
    }
  }

  async writeTextAtomic(path: string, text: string): Promise<void> {
    await atomicWrite(path, text)
  }

  async readBytes(path: string): Promise<Uint8Array | undefined> {
    try {
      return new Uint8Array(await readFile(path))
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return undefined
      throw error
    }
  }

  async writeBytesAtomic(path: string, bytes: Uint8Array): Promise<void> {
    await atomicWrite(path, bytes)
  }

  async list(path: string): Promise<readonly string[]> {
    try {
      return (await readdir(path)).sort()
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === 'ENOENT' || code === 'ENOTDIR') return []
      throw error
    }
  }

  async remove(path: string): Promise<void> {
    await rm(path, { force: true })
  }

  async exists(path: string): Promise<boolean> {
    try {
      await stat(path)
      return true
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return false
      throw error
    }
  }
}
