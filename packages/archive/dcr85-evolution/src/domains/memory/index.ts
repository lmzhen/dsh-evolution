/** Memory domain: documents live as blobs; metadata and body are committed together. */

import { randomUUID } from 'node:crypto'
import {
  StoreFailure,
  type BlobRef,
  type CommitId,
  type DomainCodec,
  type StoreKernel,
} from '../../kernel/index.ts'

export interface MemoryRecord {
  readonly schemaVersion: 1
  readonly id: string
  readonly title: string
  readonly body: BlobRef
  readonly tags: readonly string[]
  readonly createdAt: string
  readonly updatedAt: string
}

const PREFIX = 'memory/'

const codec: DomainCodec<MemoryRecord> = {
  id: 'memory',
  version: 1,
  encode: value => value,
  decode: raw => raw as MemoryRecord,
  referencedBlobs: value => [value.body],
}

function key(id: string): string { return `${PREFIX}${id}` }

function requireId(id: string): string {
  if (typeof id !== 'string' || id.length === 0 || id.includes('/') || id.includes('\\')) {
    throw new StoreFailure('store-invalid-value', 'user', `invalid memory id: ${id}`)
  }
  return id
}

function normalizeTags(tags: readonly string[] | undefined): readonly string[] {
  if (tags === undefined) return []
  const unique = new Set<string>()
  for (const tag of tags) {
    if (typeof tag !== 'string' || tag.trim().length === 0) throw new StoreFailure('store-invalid-value', 'user', 'memory tags must be non-empty')
    unique.add(tag.trim())
  }
  return [...unique].sort()
}

export interface MemoryWriteOptions {
  readonly opId: string
  readonly expectedHead?: CommitId
}

export class MemoryService {
  private readonly kernel: StoreKernel
  private readonly now: () => number
  private readonly newId: () => string

  constructor(kernel: StoreKernel, options: { readonly now?: () => number; readonly newId?: () => string } = {}) {
    this.kernel = kernel
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
    kernel.registerCodec(codec)
  }

  async create(input: { readonly title: string; readonly body: string; readonly tags?: readonly string[] }, options: MemoryWriteOptions): Promise<MemoryRecord> {
    if (typeof input.title !== 'string' || input.title.trim().length === 0) {
      throw new StoreFailure('store-invalid-value', 'user', 'memory title is required')
    }
    if (typeof input.body !== 'string') throw new StoreFailure('store-invalid-value', 'user', 'memory body must be text')
    const id = this.newId()
    requireId(id)
    const at = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'create'), tx => {
      const record: MemoryRecord = {
        schemaVersion: 1,
        id,
        title: input.title,
        body: tx.blob(new TextEncoder().encode(input.body)),
        tags: normalizeTags(input.tags),
        createdAt: at,
        updatedAt: at,
      }
      tx.put(codec, key(id), record)
      return record
    })
  }

  async update(id: string, input: { readonly title?: string; readonly body?: string; readonly tags?: readonly string[] }, options: MemoryWriteOptions): Promise<MemoryRecord> {
    requireId(id)
    const at = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'update'), tx => {
      const current = tx.get(codec, key(id))
      if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `memory not found: ${id}`)
      const next: MemoryRecord = {
        ...current,
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.body === undefined ? {} : { body: tx.blob(new TextEncoder().encode(input.body)) }),
        ...(input.tags === undefined ? {} : { tags: normalizeTags(input.tags) }),
        updatedAt: at,
      }
      tx.put(codec, key(id), next)
      return next
    })
  }

  async get(id: string): Promise<MemoryRecord | undefined> {
    requireId(id)
    return (await this.kernel.snapshot()).query(codec, key(id))
  }

  async list(input: { readonly tag?: string } = {}): Promise<readonly MemoryRecord[]> {
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(codec)
      .filter(key => key.startsWith(PREFIX))
      .map(key => snapshot.query(codec, key))
      .filter((record): record is MemoryRecord => record !== undefined)
      .filter(record => input.tag === undefined || record.tags.includes(input.tag))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
  }

  async readBody(id: string): Promise<string> {
    const record = await this.get(id)
    if (record === undefined) throw new StoreFailure('store-invalid-value', 'user', `memory not found: ${id}`)
    return new TextDecoder().decode(await this.kernel.readBlob(record.body))
  }

  async delete(id: string, options: MemoryWriteOptions): Promise<void> {
    requireId(id)
    await this.kernel.transact(this.spec(options, 'delete'), tx => {
      if (tx.get(codec, key(id)) === undefined) throw new StoreFailure('store-invalid-value', 'user', `memory not found: ${id}`)
      tx.delete(codec, key(id))
    })
  }

  private spec(options: MemoryWriteOptions, action: string) {
    return {
      reads: ['memory'] as const,
      writes: ['memory'] as const,
      opId: options.opId,
      idempotencyKey: `memory.${action}:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString()
  }
}
