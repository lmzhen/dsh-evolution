/** Discovery domain: scan sessions and candidate records; no sidecar index file. */

import { randomUUID } from 'node:crypto'
import {
  StoreFailure,
  type CommitId,
  type DomainCodec,
  type StoreKernel,
} from '../../kernel/index.ts'

export type DiscoveryState = 'running' | 'succeeded' | 'failed' | 'cancelled'

export interface DiscoveryCandidate {
  readonly key: string
  readonly name: string
  readonly sessions: number
  readonly score?: number
}

export interface DiscoverySession {
  readonly schemaVersion: 1
  readonly id: string
  readonly state: DiscoveryState
  readonly startedAt: string
  readonly endedAt?: string
  readonly candidates: readonly DiscoveryCandidate[]
  readonly error?: string
}

const PREFIX = 'session/'

const codec: DomainCodec<DiscoverySession> = {
  id: 'discovery',
  version: 1,
  encode: value => value,
  decode: raw => raw as DiscoverySession,
}

function key(id: string): string { return `${PREFIX}${id}` }

function requireId(id: string): string {
  if (typeof id !== 'string' || id.length === 0 || id.includes('/') || id.includes('\\')) {
    throw new StoreFailure('store-invalid-value', 'user', `invalid discovery session id: ${id}`)
  }
  return id
}

function normalizeCandidates(candidates: readonly DiscoveryCandidate[]): readonly DiscoveryCandidate[] {
  const seen = new Set<string>()
  return candidates.map(candidate => {
    if (typeof candidate.key !== 'string' || candidate.key.length === 0) {
      throw new StoreFailure('store-invalid-value', 'user', 'discovery candidate key is required')
    }
    if (seen.has(candidate.key)) throw new StoreFailure('store-invalid-value', 'user', `duplicate discovery candidate: ${candidate.key}`)
    seen.add(candidate.key)
    if (typeof candidate.name !== 'string' || candidate.name.length === 0) {
      throw new StoreFailure('store-invalid-value', 'user', 'discovery candidate name is required')
    }
    if (!Number.isSafeInteger(candidate.sessions) || candidate.sessions < 0) {
      throw new StoreFailure('store-invalid-value', 'user', 'discovery candidate sessions must be a non-negative integer')
    }
    return {
      key: candidate.key,
      name: candidate.name,
      sessions: candidate.sessions,
      ...(candidate.score === undefined ? {} : { score: candidate.score }),
    }
  })
}

export interface DiscoveryWriteOptions {
  readonly opId: string
  readonly expectedHead?: CommitId
}

export class DiscoveryService {
  private readonly kernel: StoreKernel
  private readonly now: () => number
  private readonly newId: () => string

  constructor(kernel: StoreKernel, options: { readonly now?: () => number; readonly newId?: () => string } = {}) {
    this.kernel = kernel
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
    kernel.registerCodec(codec)
  }

  async start(options: DiscoveryWriteOptions): Promise<DiscoverySession> {
    const id = this.newId()
    requireId(id)
    const startedAt = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'start'), tx => {
      const session: DiscoverySession = {
        schemaVersion: 1,
        id,
        state: 'running',
        startedAt,
        candidates: [],
      }
      tx.put(codec, key(id), session)
      return session
    })
  }

  async finish(id: string, input: {
    readonly state: 'succeeded' | 'failed' | 'cancelled'
    readonly candidates?: readonly DiscoveryCandidate[]
    readonly error?: string
  }, options: DiscoveryWriteOptions): Promise<DiscoverySession> {
    requireId(id)
    const endedAt = this.timestamp()
    return await this.kernel.transact(this.spec(options, 'finish'), tx => {
      const current = tx.get(codec, key(id))
      if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `discovery session not found: ${id}`)
      if (current.state !== 'running') throw new StoreFailure('store-conflict', 'user', `discovery session ${id} is already ${current.state}`)
      const next: DiscoverySession = {
        ...current,
        state: input.state,
        endedAt,
        candidates: normalizeCandidates(input.candidates ?? []),
        ...(input.error === undefined ? {} : { error: input.error }),
      }
      tx.put(codec, key(id), next)
      return next
    })
  }

  async get(id: string): Promise<DiscoverySession | undefined> {
    requireId(id)
    return (await this.kernel.snapshot()).query(codec, key(id))
  }

  async list(state?: DiscoveryState): Promise<readonly DiscoverySession[]> {
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(codec)
      .filter(k => k.startsWith(PREFIX))
      .map(k => snapshot.query(codec, k))
      .filter((session): session is DiscoverySession => session !== undefined)
      .filter(session => state === undefined || session.state === state)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
  }

  private spec(options: DiscoveryWriteOptions, action: string) {
    return {
      reads: ['discovery'] as const,
      writes: ['discovery'] as const,
      opId: options.opId,
      idempotencyKey: `discovery.${action}:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString()
  }
}
