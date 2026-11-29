/** Curation domain: pending → approve/reject/expire → apply, all through the kernel. */

import { randomUUID } from 'node:crypto'
import {
  StoreFailure,
  type CommitId,
  type DomainCodec,
  type StoreKernel,
} from '../../kernel/index.ts'

export type CurationState = 'pending' | 'approved' | 'rejected' | 'expired' | 'applied'

export interface CurationRecord {
  readonly schemaVersion: 1
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly state: CurationState
  readonly createdAt: string
  readonly updatedAt: string
  readonly reason?: string
  readonly payload?: unknown
}

const PREFIX = 'curation/'

const codec: DomainCodec<CurationRecord> = {
  id: 'curation',
  version: 1,
  encode: value => value,
  decode: raw => raw as CurationRecord,
}

function key(id: string): string { return `${PREFIX}${id}` }

function requireId(id: string): string {
  if (typeof id !== 'string' || id.length === 0 || id.includes('/') || id.includes('\\')) {
    throw new StoreFailure('store-invalid-value', 'user', `invalid curation id: ${id}`)
  }
  return id
}

export interface CurationWriteOptions {
  readonly opId: string
  readonly expectedHead?: CommitId
}

export interface ImportCurationInput {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly state: CurationState
  readonly createdAt: string
  readonly updatedAt: string
  readonly reason?: string
  readonly payload?: unknown
}

export class CurationService {
  private readonly kernel: StoreKernel
  private readonly now: () => number
  private readonly newId: () => string

  constructor(kernel: StoreKernel, options: { readonly now?: () => number; readonly newId?: () => string } = {}) {
    this.kernel = kernel
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
    kernel.registerCodec(codec)
  }

  async create(input: { readonly kind: string; readonly title: string; readonly payload?: unknown }, options: CurationWriteOptions): Promise<CurationRecord> {
    const id = this.newId()
    requireId(id)
    if (input.kind.trim().length === 0 || input.title.trim().length === 0) {
      throw new StoreFailure('store-invalid-value', 'user', 'curation kind and title are required')
    }
    const at = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'create'), tx => {
      const record: CurationRecord = {
        schemaVersion: 1,
        id,
        kind: input.kind,
        title: input.title,
        state: 'pending',
        createdAt: at,
        updatedAt: at,
        ...(input.payload === undefined ? {} : { payload: input.payload }),
      }
      tx.put(codec, key(id), record)
      return record
    })
  }

  async list(state?: CurationState): Promise<readonly CurationRecord[]> {
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(codec)
      .filter(k => k.startsWith(PREFIX))
      .map(k => snapshot.query(codec, k))
      .filter((record): record is CurationRecord => record !== undefined)
      .filter(record => state === undefined || record.state === state)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  }

  async get(id: string): Promise<CurationRecord | undefined> {
    requireId(id)
    return (await this.kernel.snapshot()).query(codec, key(id))
  }

  /** Import one historical curation record; existing ids are returned unchanged. */
  async importRecord(input: ImportCurationInput, options: CurationWriteOptions): Promise<CurationRecord> {
    requireId(input.id)
    return await this.kernel.transact(this.spec(options, 'import'), tx => {
      const existing = tx.get(codec, key(input.id))
      if (existing !== undefined) return existing
      const record: CurationRecord = {
        schemaVersion: 1,
        id: input.id,
        kind: input.kind,
        title: input.title,
        state: input.state,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(input.payload === undefined ? {} : { payload: input.payload }),
      }
      tx.put(codec, key(input.id), record)
      return record
    })
  }

  async decide(id: string, state: 'approved' | 'rejected' | 'expired', reason: string | undefined, options: CurationWriteOptions): Promise<CurationRecord> {
    requireId(id)
    const at = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'decide'), tx => {
      const current = this.requirePending(tx, id)
      const next: CurationRecord = {
        ...current,
        state,
        updatedAt: at,
        ...(reason === undefined ? {} : { reason }),
      }
      tx.put(codec, key(id), next)
      return next
    })
  }

  async apply(id: string, options: CurationWriteOptions): Promise<CurationRecord> {
    requireId(id)
    const at = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'apply'), tx => {
      const current = tx.get(codec, key(id))
      if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `curation item not found: ${id}`)
      if (current.state !== 'approved') {
        throw new StoreFailure('store-conflict', 'user', `curation item ${id} is ${current.state}, not approved`)
      }
      const next: CurationRecord = { ...current, state: 'applied', updatedAt: at }
      tx.put(codec, key(id), next)
      return next
    })
  }

  private spec(options: CurationWriteOptions, action: string) {
    return {
      reads: ['curation'] as const,
      writes: ['curation'] as const,
      opId: options.opId,
      idempotencyKey: `curation.${action}:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }
  }

  private requirePending(tx: { get<T>(codec: DomainCodec<T>, key: string): T | undefined }, id: string): CurationRecord {
    const current = tx.get(codec, key(id))
    if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `curation item not found: ${id}`)
    if (current.state !== 'pending') {
      throw new StoreFailure('store-conflict', 'user', `curation item ${id} is already ${current.state}`)
    }
    return current
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString()
  }
}
