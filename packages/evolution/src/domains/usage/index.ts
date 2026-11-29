/** Usage domain: counters and quality scores; projections/caches must be rebuildable. */

import { StoreFailure, type CommitId, type DomainCodec, type StoreKernel } from '../../kernel/index.ts'

export interface UsageRecord {
  readonly schemaVersion: 1
  readonly key: string
  readonly count: number
  readonly score?: number
  readonly updatedAt: string
}

const PREFIX = 'usage/'

const codec: DomainCodec<UsageRecord> = {
  id: 'usage',
  version: 1,
  encode: value => value,
  decode: raw => raw as UsageRecord,
}

function keyOf(key: string): string { return `${PREFIX}${key}` }

function requireKey(key: string): string {
  if (typeof key !== 'string' || key.trim().length === 0 || key.includes('/') || key.includes('\\')) {
    throw new StoreFailure('store-invalid-value', 'user', `invalid usage key: ${key}`)
  }
  return key
}

export interface UsageWriteOptions {
  readonly opId: string
  readonly expectedHead?: CommitId
}

export class UsageService {
  private readonly kernel: StoreKernel
  private readonly now: () => number

  constructor(kernel: StoreKernel, options: { readonly now?: () => number } = {}) {
    this.kernel = kernel
    this.now = options.now ?? Date.now
    kernel.registerCodec(codec)
  }

  async increment(key: string, delta: number, options: UsageWriteOptions): Promise<UsageRecord> {
    requireKey(key)
    if (!Number.isSafeInteger(delta) || delta === 0) {
      throw new StoreFailure('store-invalid-value', 'user', 'usage delta must be a non-zero integer')
    }
    return await this.kernel.transact(this.spec(options, 'increment'), tx => {
      const current = tx.get(codec, keyOf(key))
      const count = (current?.count ?? 0) + delta
      if (count < 0) throw new StoreFailure('store-invalid-value', 'user', `usage count would become negative: ${key}`)
      const next: UsageRecord = {
        schemaVersion: 1,
        key,
        count,
        ...(current?.score === undefined ? {} : { score: current.score }),
        updatedAt: this.timestamp(),
      }
      tx.put(codec, keyOf(key), next)
      return next
    })
  }

  async setScore(key: string, score: number, options: UsageWriteOptions): Promise<UsageRecord> {
    requireKey(key)
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
      throw new StoreFailure('store-invalid-value', 'user', 'usage score must be between 0 and 1')
    }
    return await this.kernel.transact(this.spec(options, 'setScore'), tx => {
      const current = tx.get(codec, keyOf(key))
      const next: UsageRecord = {
        schemaVersion: 1,
        key,
        count: current?.count ?? 0,
        score,
        updatedAt: this.timestamp(),
      }
      tx.put(codec, keyOf(key), next)
      return next
    })
  }

  async get(key: string): Promise<UsageRecord | undefined> {
    requireKey(key)
    return (await this.kernel.snapshot()).query(codec, keyOf(key))
  }

  async list(): Promise<readonly UsageRecord[]> {
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(codec)
      .filter(key => key.startsWith(PREFIX))
      .map(key => snapshot.query(codec, key))
      .filter((record): record is UsageRecord => record !== undefined)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.key.localeCompare(b.key))
  }

  private spec(options: UsageWriteOptions, action: string) {
    return {
      reads: ['usage'] as const,
      writes: ['usage'] as const,
      opId: options.opId,
      idempotencyKey: `usage.${action}:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString()
  }
}
