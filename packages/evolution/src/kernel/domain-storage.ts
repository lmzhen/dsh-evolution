/** KernelStorage over platform storage-domain KV tables; no ctx.fs writes. */

import type { KernelStorage } from './storage.ts'
import { decodeObject, encodeObject, MAX_OBJECT_BYTES, MAX_ROOT_BYTES } from './object.ts'

export interface KvTableLike {
  get(key: string): unknown
  put(key: string, value: unknown): Promise<void>
  keys(): Iterable<string>
  delete(key: string): Promise<boolean>
}

export interface DomainLike {
  table(name: string): KvTableLike
  close(): Promise<void>
}

interface TextRecord {
  readonly text: string
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const text = (value as { text?: unknown }).text
  return typeof text === 'string' ? text : undefined
}

export class DomainKernelStorage implements KernelStorage {
  constructor(private readonly domain: DomainLike) {}

  private table(name: string): KvTableLike {
    return this.domain.table(name)
  }

  async readHeadText(): Promise<string | undefined> {
    return textOf(this.table('head').get('head'))
  }

  async writeHeadText(text: string): Promise<void> {
    await this.table('head').put('head', { text } satisfies TextRecord)
  }

  async readCommitText(commitId: string): Promise<string | undefined> {
    return textOf(this.table('commits').get(commitId))
  }

  async writeCommitText(commitId: string, text: string): Promise<void> {
    await this.table('commits').put(commitId, { text } satisfies TextRecord)
  }

  async readObject(hash: string): Promise<Uint8Array | undefined> {
    const text = textOf(this.table('objects').get(hash))
    if (text === undefined) return undefined
    return decodeObject(text, hash)
  }

  async writeObject(hash: string, bytes: Uint8Array, kind: 'root' | 'blob' = 'blob'): Promise<void> {
    await this.table('objects').put(hash, { text: encodeObject(bytes, kind === 'root' ? MAX_ROOT_BYTES : MAX_OBJECT_BYTES) })
  }

  async listCommitIds(): Promise<readonly string[]> {
    return [...this.table('commits').keys()]
  }

  async listObjectHashes(): Promise<readonly string[]> {
    return [...this.table('objects').keys()]
  }

  async removeCommit(commitId: string): Promise<void> {
    await this.table('commits').delete(commitId)
  }

  async removeObject(hash: string): Promise<void> {
    await this.table('objects').delete(hash)
  }

  async close(): Promise<void> {
    await this.domain.close()
  }
}
