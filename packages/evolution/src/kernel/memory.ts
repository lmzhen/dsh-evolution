/**
 * In-memory reference kernel for the refactor.
 *
 * The file-backed kernel must satisfy the same contract; this implementation
 * exists so transaction, conflict, idempotency, crash and GC semantics can be
 * specified and tested without a platform fs. It deliberately keeps the same
 * commit/head/object shapes as the production design.
 */

import { canonicalJson, deepFreeze, sha256Hex } from './canonical.ts'
import {
  StoreConflictError,
  StoreCorruptError,
  StoreFailure,
  StoreNotInitializedError,
  StoreUnavailableError,
} from './errors.ts'
import type {
  Actor,
  BlobRef,
  Commit,
  CommitId,
  CommitPayload,
  DomainCodec,
  DomainId,
  DomainRoot,
  Head,
  Snapshot,
  StoreKernel,
  Tx,
  TxSpec,
} from './types.ts'
import { DOMAIN_IDS } from './types.ts'

const SCHEMA_VERSION = 1 as const

export type FaultPoint = 'after-objects' | 'before-commit' | 'after-commit' | 'before-head' | 'after-head'

export interface KernelHooks {
  /** Test seam: throw to simulate a crash at that boundary. */
  onFault?(point: FaultPoint): void
}

export interface MemoryKernelOptions {
  readonly home?: string
  readonly now?: () => number
  readonly hooks?: KernelHooks
}

interface TxState {
  readonly base: ReadonlyMap<string, unknown>
  readonly values: Map<string, unknown>
}

function isDomainId(value: string): value is DomainId {
  return (DOMAIN_IDS as readonly string[]).includes(value)
}

function domainRecords(root: DomainRoot): Record<string, unknown> {
  return { ...root.records }
}

function parseRoot(bytes: Uint8Array, domain: DomainId): DomainRoot {
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes))
  } catch (error) {
    throw new StoreCorruptError(`domain ${domain} is not valid JSON`, { domain })
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new StoreCorruptError(`domain ${domain} root must be an object`, { domain })
  }
  const record = raw as { schemaVersion?: unknown; records?: unknown }
  if (record.schemaVersion !== SCHEMA_VERSION) {
    throw new StoreCorruptError(`domain ${domain} has unsupported schema version`, { domain })
  }
  if (typeof record.records !== 'object' || record.records === null || Array.isArray(record.records)) {
    throw new StoreCorruptError(`domain ${domain} records must be an object`, { domain })
  }
  return { schemaVersion: SCHEMA_VERSION, records: record.records as Record<string, unknown> }
}

/**
 * Memory implementation of the store kernel. `home` is only diagnostic; all
 * state lives in maps for deterministic tests.
 */
export class MemoryKernel implements StoreKernel {
  readonly home: string
  private readonly now: () => number
  private readonly hooks: KernelHooks
  private readonly objects = new Map<string, Uint8Array>()
  private readonly commits = new Map<string, Commit>()
  private readonly idempotent = new Map<string, unknown>()
  private readonly codecs = new Map<DomainId, DomainCodec<unknown>>()
  private currentHead: Head | undefined
  private closed = false

  constructor(options: MemoryKernelOptions = {}) {
    this.home = options.home ?? ':memory:'
    this.now = options.now ?? (() => Date.now())
    this.hooks = options.hooks ?? {}
  }

  head(): ReturnType<StoreKernel['head']> {
    if (this.closed) {
      return { kind: 'unavailable', failure: new StoreUnavailableError('store is closed') }
    }
    if (this.currentHead === undefined) return { kind: 'not-initialized' }
    return { kind: 'ok', value: deepFreeze({ ...this.currentHead }) }
  }

  snapshot(): Snapshot {
    return this.openSnapshot()
  }

  async transact<T>(spec: TxSpec, run: (tx: Tx) => Promise<T> | T): Promise<T> {
    if (this.closed) throw new StoreUnavailableError('store is closed')
    this.validateSpec(spec)
    if (this.idempotent.has(spec.idempotencyKey)) {
      return this.idempotent.get(spec.idempotencyKey) as T
    }

    const previous = this.currentHead
    const baseCommit = previous === undefined ? undefined : this.commits.get(previous.commitId)
    if (previous !== undefined && baseCommit === undefined) {
      throw new StoreCorruptError('current head commit is missing', { commitId: previous.commitId })
    }
    if (spec.expectedHead !== undefined && previous?.commitId !== spec.expectedHead) {
      throw new StoreConflictError('expected head does not match the published head', {
        expected: spec.expectedHead,
        actual: previous?.commitId ?? 'none',
      })
    }

    const transaction = new Transaction(this, spec, baseCommit)
    const result = await run(transaction)

    const current = this.currentHead
    const expectedAtCommit = spec.expectedHead ?? previous?.commitId
    if (current?.commitId !== expectedAtCommit) {
      throw new StoreConflictError('head changed while the transaction was running', {
        expected: expectedAtCommit ?? 'none',
        actual: current?.commitId ?? 'none',
      })
    }

    const domainHashes: Partial<Record<DomainId, string>> = {}
    const pendingObjects = transaction.takeObjects()
    for (const [domain, records] of transaction.writes()) {
      const root: DomainRoot = { schemaVersion: SCHEMA_VERSION, records }
      const bytes = new TextEncoder().encode(canonicalJson(root))
      const hash = sha256Hex(bytes)
      this.objects.set(hash, bytes)
      domainHashes[domain] = hash
    }
    for (const [hash, bytes] of pendingObjects) this.objects.set(hash, bytes)

    this.hooks.onFault?.('after-objects')

    const payload: CommitPayload = {
      schemaVersion: SCHEMA_VERSION,
      parent: current?.commitId ?? null,
      createdAt: this.isoNow(),
      domains: domainHashes,
      opId: spec.opId,
      idempotencyKey: spec.idempotencyKey,
      ...(spec.actor === undefined ? {} : { actor: spec.actor }),
    }
    const commitId = sha256Hex(canonicalJson(payload)) as CommitId
    const commit: Commit = { ...payload, commitId }
    const commitSha256 = sha256Hex(canonicalJson(commit))

    this.hooks.onFault?.('before-commit')
    this.commits.set(commitId, commit)
    this.hooks.onFault?.('after-commit')

    const head: Head = {
      schemaVersion: SCHEMA_VERSION,
      generation: (previous?.generation ?? 0) + 1,
      commitId,
      commitSha256,
      updatedAt: this.isoNow(),
    }
    this.hooks.onFault?.('before-head')
    this.currentHead = head
    this.hooks.onFault?.('after-head')

    this.idempotent.set(spec.idempotencyKey, result)
    return result
  }

  async collectGarbage(retain = 1): Promise<{ removedCommits: number; removedObjects: number }> {
    if (this.closed) throw new StoreUnavailableError('store is closed')
    if (!Number.isSafeInteger(retain) || retain < 1) {
      throw new StoreFailure('store-invalid-value', 'user', 'retain must be a positive integer')
    }
    const keep = new Set<string>()
    let cursor = this.currentHead?.commitId
    let count = 0
    while (cursor !== undefined && count < retain) {
      const commit = this.commits.get(cursor)
      if (commit === undefined) break
      keep.add(commit.commitId)
      cursor = commit.parent ?? undefined
      count += 1
    }

    const liveObjects = new Set<string>()
    for (const commitId of keep) {
      const commit = this.commits.get(commitId)
      if (commit === undefined) continue
      for (const domain of DOMAIN_IDS) {
        const hash = commit.domains[domain]
        if (hash === undefined) continue
        liveObjects.add(hash)
        const bytes = this.objects.get(hash)
        if (bytes === undefined) continue
        const codec = this.codecs.get(domain)
        if (codec === undefined) continue
        for (const raw of Object.values(parseRoot(bytes, domain).records)) {
          const value = codec.decode(raw)
          for (const ref of codec.referencedBlobs?.(value) ?? []) liveObjects.add(ref.sha256)
        }
      }
    }

    let removedCommits = 0
    for (const commitId of this.commits.keys()) {
      if (!keep.has(commitId)) {
        this.commits.delete(commitId)
        removedCommits += 1
      }
    }
    let removedObjects = 0
    for (const hash of this.objects.keys()) {
      if (!liveObjects.has(hash)) {
        this.objects.delete(hash)
        removedObjects += 1
      }
    }
    return { removedCommits, removedObjects }
  }

  async close(): Promise<void> {
    this.closed = true
  }

  /** Test/diagnostics: number of stored commits and objects. */
  inspect(): { readonly commits: number; readonly objects: number; readonly head: CommitId | null } {
    return {
      commits: this.commits.size,
      objects: this.objects.size,
      head: this.currentHead?.commitId ?? null,
    }
  }

  // ---- internal ---------------------------------------------------------

  assertDomain(id: DomainId): void {
    if (!isDomainId(id)) throw new StoreFailure('store-invalid-domain', 'bug', `unknown domain ${id}`)
  }

  registerCodec<T>(codec: DomainCodec<T>): void {
    this.assertDomain(codec.id)
    this.codecs.set(codec.id, codec as DomainCodec<unknown>)
  }

  headCommit(): Commit | undefined {
    if (this.currentHead === undefined) return undefined
    return this.commits.get(this.currentHead.commitId)
  }

  readDomain(domain: DomainId): Map<string, unknown> {
    return this.readDomainFrom(this.headCommit(), domain)
  }

  readDomainFrom(commit: Commit | undefined, domain: DomainId): Map<string, unknown> {
    if (commit === undefined) return new Map()
    const hash = commit.domains[domain]
    if (hash === undefined) return new Map()
    const bytes = this.objects.get(hash)
    if (bytes === undefined) throw new StoreCorruptError(`domain ${domain} object is missing`, { domain, hash })
    return new Map(Object.entries(domainRecords(parseRoot(bytes, domain))))
  }

  readBlob(ref: BlobRef): Uint8Array {
    const bytes = this.objects.get(ref.sha256)
    if (bytes === undefined) throw new StoreCorruptError('blob object is missing', { sha256: ref.sha256 })
    if (bytes.byteLength !== ref.bytes) throw new StoreCorruptError('blob size does not match reference', { sha256: ref.sha256 })
    return new Uint8Array(bytes)
  }

  storeBlob(bytes: Uint8Array): BlobRef {
    const copy = new Uint8Array(bytes)
    const sha256 = sha256Hex(copy)
    this.objects.set(sha256, copy)
    return { sha256, bytes: copy.byteLength }
  }

  private openSnapshot(): Snapshot {
    if (this.closed) throw new StoreUnavailableError('store is closed')
    if (this.currentHead === undefined) throw new StoreNotInitializedError()
    const head = this.currentHead
    const commit = this.commits.get(head.commitId)
    if (commit === undefined) throw new StoreCorruptError('head commit is missing', { commitId: head.commitId })
    if (sha256Hex(canonicalJson(commit)) !== head.commitSha256) {
      throw new StoreCorruptError('head commit hash does not match', { commitId: head.commitId })
    }
    if (sha256Hex(canonicalJson(commitPayloadOf(commit))) !== commit.commitId) {
      throw new StoreCorruptError('commit id does not match its payload', { commitId: commit.commitId })
    }
    const roots = new Map<DomainId, Map<string, unknown>>()
    for (const domain of DOMAIN_IDS) {
      const hash = commit.domains[domain]
      if (hash === undefined) continue
      const bytes = this.objects.get(hash)
      if (bytes === undefined) throw new StoreCorruptError(`domain ${domain} object is missing`, { domain })
      roots.set(domain, new Map(Object.entries(domainRecords(parseRoot(bytes, domain)))))
    }
    const kernel = this
    return {
      head: commit.commitId,
      createdAt: commit.createdAt,
      query<T>(codec: DomainCodec<T>, key: string): T | undefined {
        kernel.assertDomain(codec.id)
        const root = roots.get(codec.id)
        if (root === undefined || !root.has(key)) return undefined
        return deepFreeze(codec.decode(root.get(key)))
      },
      keys<T>(codec: DomainCodec<T>): readonly string[] {
        kernel.assertDomain(codec.id)
        return [...(roots.get(codec.id)?.keys() ?? [])].sort()
      },
      blob(ref: BlobRef): Uint8Array {
        return kernel.readBlob(ref)
      },
    }
  }

  private validateSpec(spec: TxSpec): void {
    if (typeof spec.idempotencyKey !== 'string' || spec.idempotencyKey.length === 0) {
      throw new StoreFailure('store-invalid-value', 'bug', 'idempotencyKey is required')
    }
    if (typeof spec.opId !== 'string' || spec.opId.length === 0) {
      throw new StoreFailure('store-invalid-value', 'bug', 'opId is required')
    }
    for (const domain of [...spec.reads, ...spec.writes]) {
      this.assertDomain(domain)
    }
    for (const domain of spec.writes) {
      if (!spec.reads.includes(domain)) {
        throw new StoreFailure('store-invalid-value', 'bug', `write domain ${domain} must also be declared in reads`)
      }
    }
  }

  private isoNow(): string {
    return new Date(this.now()).toISOString()
  }
}

function commitPayloadOf(commit: Commit): CommitPayload {
  return {
    schemaVersion: commit.schemaVersion,
    parent: commit.parent,
    createdAt: commit.createdAt,
    domains: commit.domains,
    opId: commit.opId,
    idempotencyKey: commit.idempotencyKey,
    ...(commit.actor === undefined ? {} : { actor: commit.actor }),
  }
}

class Transaction implements Tx {
  private readonly states = new Map<DomainId, TxState>()
  private readonly pendingObjects = new Map<string, Uint8Array>()

  constructor(
    private readonly kernel: MemoryKernel,
    private readonly spec: TxSpec,
    private readonly baseCommit: Commit | undefined,
  ) {}

  get<T>(codec: DomainCodec<T>, key: string): T | undefined {
    this.kernel.assertDomain(codec.id)
    this.kernel.registerCodec(codec)
    const state = this.stateFor(codec.id)
    if (state.values.has(key)) {
      const value = state.values.get(key)
      return value === undefined ? undefined : deepFreeze(codec.decode(value))
    }
    const raw = state.base.get(key)
    return raw === undefined ? undefined : deepFreeze(codec.decode(raw))
  }

  put<T>(codec: DomainCodec<T>, key: string, value: T): void {
    this.kernel.assertDomain(codec.id)
    this.kernel.registerCodec(codec)
    this.requireWrite(codec.id)
    this.stateFor(codec.id).values.set(key, codec.encode(value))
  }

  delete<T>(codec: DomainCodec<T>, key: string): void {
    this.kernel.assertDomain(codec.id)
    this.kernel.registerCodec(codec)
    this.requireWrite(codec.id)
    this.stateFor(codec.id).values.set(key, undefined)
  }

  blob(bytes: Uint8Array): BlobRef {
    const ref = this.kernel.storeBlob(bytes)
    this.pendingObjects.set(ref.sha256, new Uint8Array(bytes))
    return ref
  }

  writes(): ReadonlyMap<DomainId, Record<string, unknown>> {
    const out = new Map<DomainId, Record<string, unknown>>()
    for (const domain of this.spec.writes) {
      const state = this.stateFor(domain)
      const records: Record<string, unknown> = Object.fromEntries(state.base)
      for (const [key, value] of state.values) {
        if (value === undefined) delete records[key]
        else records[key] = value
      }
      out.set(domain, records)
    }
    return out
  }

  takeObjects(): ReadonlyMap<string, Uint8Array> {
    return this.pendingObjects
  }

  private requireWrite(domain: DomainId): void {
    if (!this.spec.writes.includes(domain)) {
      throw new StoreFailure('store-invalid-value', 'bug', `domain ${domain} is not declared for write`)
    }
  }

  private stateFor(domain: DomainId): TxState {
    const existing = this.states.get(domain)
    if (existing !== undefined) return existing
    const state: TxState = {
      base: this.spec.reads.includes(domain) ? this.kernel.readDomainFrom(this.baseCommit, domain) : new Map(),
      values: new Map(),
    }
    this.states.set(domain, state)
    return state
  }
}

export type { Actor }
