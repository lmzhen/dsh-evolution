/** Storage backends behind the kernel. Commit/head/object layout is backend-independent. */

import type { FsPort } from './fs.ts'
import { decodeObject, encodeObject, MAX_OBJECT_BYTES, MAX_ROOT_BYTES } from './object.ts'

export type ObjectKind = 'root' | 'blob'

export interface KernelStorage {
  readHeadText(): Promise<string | undefined>
  writeHeadText(text: string): Promise<void>
  readCommitText(commitId: string): Promise<string | undefined>
  writeCommitText(commitId: string, text: string): Promise<void>
  readObject(hash: string): Promise<Uint8Array | undefined>
  writeObject(hash: string, bytes: Uint8Array, kind?: ObjectKind): Promise<void>
  listCommitIds(): Promise<readonly string[]>
  listObjectHashes(): Promise<readonly string[]>
  removeCommit(commitId: string): Promise<void>
  removeObject(hash: string): Promise<void>
}

/** In-memory backend; used by kernel contract tests and by test-only compositions. */
export class MemoryStorage implements KernelStorage {
  private head: string | undefined
  private readonly commits = new Map<string, string>()
  private readonly objects = new Map<string, string>()

  async readHeadText(): Promise<string | undefined> { return this.head }
  async writeHeadText(text: string): Promise<void> { this.head = text }
  async readCommitText(commitId: string): Promise<string | undefined> { return this.commits.get(commitId) }
  async writeCommitText(commitId: string, text: string): Promise<void> { this.commits.set(commitId, text) }
  async readObject(hash: string): Promise<Uint8Array | undefined> {
    const text = this.objects.get(hash)
    return text === undefined ? undefined : decodeObject(text, hash)
  }
  async writeObject(hash: string, bytes: Uint8Array, kind: ObjectKind = 'blob'): Promise<void> {
    this.objects.set(hash, encodeObject(bytes, kind === 'root' ? MAX_ROOT_BYTES : MAX_OBJECT_BYTES))
  }
  async listCommitIds(): Promise<readonly string[]> { return [...this.commits.keys()] }
  async listObjectHashes(): Promise<readonly string[]> { return [...this.objects.keys()] }
  async removeCommit(commitId: string): Promise<void> { this.commits.delete(commitId) }
  async removeObject(hash: string): Promise<void> { this.objects.delete(hash) }
}

/**
 * File layout:
 *   <root>/head.json
 *   <root>/commits/<commitId>.json
 *   <root>/objects/<sha256>
 */
export class FileStorage implements KernelStorage {
  private readonly root: string

  constructor(private readonly fs: FsPort, root: string) {
    this.root = root.replace(/[\\/]+$/, '')
  }

  async readHeadText(): Promise<string | undefined> { return await this.fs.readText(this.path('head.json')) }
  async writeHeadText(text: string): Promise<void> { await this.fs.writeTextAtomic(this.path('head.json'), text) }
  async readCommitText(commitId: string): Promise<string | undefined> {
    return await this.fs.readText(this.path(`commits/${commitId}.json`))
  }
  async writeCommitText(commitId: string, text: string): Promise<void> {
    await this.fs.writeTextAtomic(this.path(`commits/${commitId}.json`), text)
  }
  async readObject(hash: string): Promise<Uint8Array | undefined> {
    const text = await this.fs.readText(this.path(`objects/${hash}`))
    return text === undefined ? undefined : decodeObject(text, hash)
  }
  async writeObject(hash: string, bytes: Uint8Array, kind: ObjectKind = 'blob'): Promise<void> {
    const maxBytes = kind === 'root' ? MAX_ROOT_BYTES : MAX_OBJECT_BYTES
    await this.fs.writeTextAtomic(this.path(`objects/${hash}`), encodeObject(bytes, maxBytes))
  }
  async listCommitIds(): Promise<readonly string[]> {
    return (await this.fs.list(this.path('commits'))).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5))
  }
  async listObjectHashes(): Promise<readonly string[]> { return await this.fs.list(this.path('objects')) }
  async removeCommit(commitId: string): Promise<void> { await this.fs.remove(this.path(`commits/${commitId}.json`)) }
  async removeObject(hash: string): Promise<void> { await this.fs.remove(this.path(`objects/${hash}`)) }

  private path(relative: string): string {
    return `${this.root}/${relative}`
  }
}
