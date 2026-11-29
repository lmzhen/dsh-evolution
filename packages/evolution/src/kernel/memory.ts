/**
 * Backend-independent kernel: one transaction, one commit, one head.
 *
 * MemoryKernel is the in-memory reference backend; the file backend will use
 * the same class over KernelStorage. No domain writes files directly.
 */

import { canonicalJson, deepFreeze, sha256Hex } from './canonical.ts'
import {
  assertCommitSelfConsistent,
  commitSha,
  createHead,
  encodeDomainRoot,
  parseCommit,
  parseDomainRoot,
  parseHead,
  sealCommit,
} from './commit.ts'
import {
  StoreConflictError,
  StoreCorruptError,
  StoreFailure,
  StoreNotInitializedError,
  StoreUnavailableError,
  type ReadState,
} from './errors.ts'
import type {
  Commit,
  CommitId,
  CommitPayload,
  ConvergeReport,
  BlobRef,
  DomainCodec,
  DomainId,
  DomainRoot,
  FencePort,
  Head,
  Snapshot,
  StoreKernel,
  Tx,
  TxSpec,
} from './types.ts'
import { DOMAIN_IDS } from './types.ts'
import { MemoryStorage, FileStorage, type KernelStorage } from './storage.ts'
import type { FsPort } from './fs.ts'

export type FaultPoint = 'after-objects' | 'before-commit' | 'after-commit' | 'before-head' | 'after-head'

export interface KernelHooks {
  /** Test seam: throw to simulate a crash at that boundary. */
  onFault?(point: FaultPoint): void
}

export interface KernelOptions {
  readonly home?: string
  readonly now?: () => number
  readonly hooks?: KernelHooks
  readonly fence?: FencePort
}

const NO_FENCE: FencePort = { run: async body => await body() }

interface IdempotencyRecord {
  readonly schemaVersion: 1
  readonly key: string
  readonly value: unknown
  readonly isVoid: boolean
  readonly createdAt: string
}

const MAX_IDEMPOTENCY_RECORDS = 4096

function blobRefsIn(value: unknown): BlobRef[] {
  const out: BlobRef[] = []
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (typeof node !== 'object' || node === null) return
    const record = node as Record<string, unknown>
    if (typeof record.sha256 === 'string' && /^[0-9a-f]{64}$/.test(record.sha256)
      && typeof record.bytes === 'number' && Number.isSafeInteger(record.bytes)) {
      out.push({ sha256: record.sha256, bytes: record.bytes })
    }
    for (const child of Object.values(record)) visit(child)
  }
  visit(value)
  return out
}

const idempotencyCodec: DomainCodec<IdempotencyRecord> = {
  id: 'meta',
  version: 1,
  encode: value => value,
  decode: raw => raw as IdempotencyRecord,
  referencedBlobs: record => blobRefsIn(record.value),
}

function isDomainId(value: string): value is DomainId {
  return (DOMAIN_IDS as readonly string[]).includes(value)
}

/**
 * One kernel implementation over a storage backend. `MemoryKernel` is the
 * in-memory composition; the file backend reuses this class with file storage.
 */
export class Kernel implements StoreKernel {
  readonly home: string
  private readonly storage: KernelStorage
  private readonly now: () => number
  private readonly hooks: KernelHooks
  private readonly fence: FencePort
  private readonly codecs = new Map<DomainId, DomainCodec<unknown>[]>()
  private readonly idempotent = new Map<string, unknown>()
  private commitChain: Promise<void> = Promise.resolve()
  private closed = false

  constructor(storage: KernelStorage, options: KernelOptions = {}) {
    this.storage = storage
    this.home = options.home ?? ':memory:'
    this.now = options.now ?? (() => Date.now())
    this.hooks = options.hooks ?? {}
    this.fence = options.fence ?? NO_FENCE
    this.registerCodec(idempotencyCodec)
  }

  async head(): Promise<ReadState<Head>> {
    if (this.closed) return { kind: 'unavailable', failure: new StoreUnavailableError('store is closed') }
    return await this.readState(async () => {
      const head = await this.requireHead()
      const commit = await this.readCommit(head.commitId)
      if (commit === undefined) throw new StoreCorruptError('current head commit is missing', { commitId: head.commitId })
      if (commitSha(commit) !== head.commitSha256) throw new StoreCorruptError('head commit hash does not match', { commitId: head.commitId })
      return head
    })
  }

  async bootstrap(): Promise<Head> {
    let existing: Head | undefined
    try {
      existing = await this.readHead()
    } catch (error) {
      if (!(error instanceof StoreCorruptError) || !error.message.includes('head is missing')) throw error
      existing = await this.recoverGenesisHead()
      if (existing === undefined) throw error
    }
    if (existing !== undefined) return existing
    try {
      await this.transact({
        reads: ['meta'],
        writes: ['meta'],
        opId: 'bootstrap',
        idempotencyKey: 'bootstrap',
      }, () => undefined)
    } catch (error) {
      if (!(error instanceof StoreCorruptError) || !error.message.includes('head is missing')) throw error
      const recovered = await this.recoverGenesisHead()
      if (recovered === undefined) throw error
      return recovered
    }
    return await this.requireHead()
  }

  async snapshot(): Promise<Snapshot> {
    return await this.openSnapshot()
  }

  async transact<T>(spec: TxSpec, run: (tx: Tx) => Promise<T> | T): Promise<T> {
    if (this.closed) throw new StoreUnavailableError('store is closed')
    this.validateSpec(spec)
    const baseHead = await this.readHead()
    const baseCommit = baseHead === undefined ? undefined : await this.readCommit(baseHead.commitId)
    if (baseHead !== undefined && baseCommit === undefined) {
      throw new StoreCorruptError('current head commit is missing', { commitId: baseHead.commitId })
    }
    if (baseHead !== undefined && baseCommit !== undefined && commitSha(baseCommit) !== baseHead.commitSha256) {
      throw new StoreCorruptError('head commit hash does not match', { commitId: baseHead.commitId })
    }
    if (this.idempotent.has(spec.idempotencyKey)) {
      return this.idempotent.get(spec.idempotencyKey) as T
    }
    const durable = await this.findDurableIdempotent(spec.idempotencyKey, baseCommit)
    if (durable !== undefined) {
      this.idempotent.set(spec.idempotencyKey, durable.value)
      return durable.value as T
    }
    if (spec.expectedHead !== undefined && baseHead?.commitId !== spec.expectedHead) {
      throw new StoreConflictError('expected head does not match the published head', {
        expected: spec.expectedHead,
        actual: baseHead?.commitId ?? 'none',
      })
    }

    const baseRoots = await this.loadRoots(baseCommit)
    const transaction = new Transaction(this, spec, baseRoots)
    const result = await run(transaction)
    transaction.recordIdempotency(spec.idempotencyKey, result)

    const rootObjects = new Map<string, Uint8Array>()
    const blobObjects = new Map<string, Uint8Array>()
    const domainHashes: Partial<Record<DomainId, string>> = { ...(baseCommit?.domains ?? {}) }
    for (const [domain, records] of transaction.writes()) {
      const bytes = encodeDomainRoot(records)
      const hash = sha256Hex(bytes)
      rootObjects.set(hash, bytes)
      domainHashes[domain] = hash
    }
    for (const [hash, bytes] of transaction.takeBlobs()) {
      if (!rootObjects.has(hash)) blobObjects.set(hash, bytes)
    }

    const expectedAtCommit = spec.expectedHead ?? baseHead?.commitId
    await this.serializeCommit(async () => {
      if (this.closed) throw new StoreUnavailableError('store is closed')
      await this.fence.run(async () => {
        const current = await this.readHead()
        if (current?.commitId !== expectedAtCommit) {
          throw new StoreConflictError('head changed while the transaction was running', {
            expected: expectedAtCommit ?? 'none',
            actual: current?.commitId ?? 'none',
          })
        }
        // Objects and commit/head must be one fenced unit: a concurrent GC may only
        // delete objects unreachable from the published head, so an in-flight object
        // cannot be visible to GC between its write and the commit that reaches it.
        for (const [hash, bytes] of rootObjects) await this.storage.writeObject(hash, bytes, 'root')
        for (const [hash, bytes] of blobObjects) {
          if (rootObjects.has(hash)) continue
          await this.storage.writeObject(hash, bytes, 'blob')
        }
        this.hooks.onFault?.('after-objects')
        const payload: CommitPayload = {
          schemaVersion: 1,
          parent: current?.commitId ?? null,
          createdAt: this.isoNow(),
          domains: domainHashes,
          opId: spec.opId,
          idempotencyKey: spec.idempotencyKey,
          ...(result === undefined ? {} : { idempotencyResult: this.serializableResult(result) }),
          ...(spec.actor === undefined ? {} : { actor: spec.actor }),
        }
        const commit = sealCommit(payload)
        this.hooks.onFault?.('before-commit')
        await this.storage.writeCommitText(commit.commitId, canonicalJson(commit))
        this.hooks.onFault?.('after-commit')
        const head = createHead(commit, (current?.generation ?? 0) + 1, this.isoNow())
        this.hooks.onFault?.('before-head')
        await this.storage.writeHeadText(canonicalJson(head))
        this.hooks.onFault?.('after-head')
      })
    })

    this.idempotent.set(spec.idempotencyKey, result)
    if (this.idempotent.size > MAX_IDEMPOTENCY_RECORDS) {
      const oldest = this.idempotent.keys().next().value
      if (oldest !== undefined) this.idempotent.delete(oldest)
    }
    return result
  }

  async converge(): Promise<ConvergeReport> {
    if (this.closed) throw new StoreUnavailableError('store is closed')
    const head = await this.requireHead()
    const commit = await this.readCommit(head.commitId)
    if (commit === undefined) throw new StoreCorruptError('head commit is missing', { commitId: head.commitId })
    assertCommitSelfConsistent(commit)
    if (commitSha(commit) !== head.commitSha256) {
      throw new StoreCorruptError('head commit hash does not match', { commitId: head.commitId })
    }
    const roots = await this.loadRoots(commit)
    return { head, commit, domainObjects: roots.size }
  }

  async collectGarbage(retain = 1): Promise<{ removedCommits: number; removedObjects: number }> {
    if (this.closed) throw new StoreUnavailableError('store is closed')
    if (!Number.isSafeInteger(retain) || retain < 1) {
      throw new StoreFailure('store-invalid-value', 'user', 'retain must be a positive integer')
    }
    return await this.serializeCommit(async () => await this.fence.run(async () => await this.collectGarbageLocked(retain)))
  }

  private async collectGarbageLocked(retain: number): Promise<{ removedCommits: number; removedObjects: number }> {
    const head = await this.readHead()
    const keep = new Set<string>()
    let cursor = head?.commitId
    let count = 0
    while (cursor !== undefined && count < retain) {
      const commit = await this.readCommit(cursor)
      if (commit === undefined) throw new StoreCorruptError('commit chain is missing a commit', { commitId: cursor })
      keep.add(commit.commitId)
      cursor = commit.parent ?? undefined
      count += 1
    }

    const liveObjects = new Set<string>()
    for (const commitId of keep) {
      const commit = await this.readCommit(commitId)
      if (commit === undefined) continue
      for (const domain of DOMAIN_IDS) {
        const hash = commit.domains[domain]
        if (hash === undefined) continue
        liveObjects.add(hash)
        const bytes = await this.storage.readObject(hash)
        if (bytes === undefined) throw new StoreCorruptError(`domain ${domain} object is missing`, { domain })
        const codecs = this.codecs.get(domain)
        if (codecs === undefined) throw new StoreCorruptError(`domain ${domain} has no registered codec for GC`, { domain })
        for (const raw of Object.values(parseDomainRoot(bytes, domain).records)) {
          for (const codec of codecs) {
            const value = codec.decode(raw)
            for (const ref of codec.referencedBlobs?.(value) ?? []) liveObjects.add(ref.sha256)
          }
        }
      }
    }

    let removedCommits = 0
    for (const commitId of await this.storage.listCommitIds()) {
      if (keep.has(commitId)) continue
      await this.storage.removeCommit(commitId)
      removedCommits += 1
    }
    let removedObjects = 0
    for (const hash of await this.storage.listObjectHashes()) {
      if (liveObjects.has(hash)) continue
      await this.storage.removeObject(hash)
      removedObjects += 1
    }
    return { removedCommits, removedObjects }
  }

  async close(): Promise<void> {
    this.closed = true
    await this.commitChain.catch(() => undefined)
  }

  /** Test/diagnostics: number of stored commits and objects. */
  async inspect(): Promise<{ readonly commits: number; readonly objects: number; readonly head: CommitId | null }> {
    return {
      commits: (await this.storage.listCommitIds()).length,
      objects: (await this.storage.listObjectHashes()).length,
      head: (await this.readHead())?.commitId ?? null,
    }
  }

  // ---- internal ---------------------------------------------------------

  assertDomain(id: DomainId): void {
    if (!isDomainId(id)) throw new StoreFailure('store-invalid-domain', 'bug', `unknown domain ${id}`)
  }

  registerCodec<T>(codec: DomainCodec<T>): void {
    this.assertDomain(codec.id)
    const list = this.codecs.get(codec.id) ?? []
    if (!list.includes(codec as DomainCodec<unknown>)) list.push(codec as DomainCodec<unknown>)
    this.codecs.set(codec.id, list)
  }

  async readBlob(ref: { readonly sha256: string; readonly bytes: number }): Promise<Uint8Array> {
    if (this.closed) throw new StoreUnavailableError('store is closed')
    if (!/^[0-9a-f]{64}$/.test(ref.sha256)) throw new StoreCorruptError('blob reference is not a sha256', { sha256: ref.sha256 })
    if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0) throw new StoreCorruptError('blob reference size is invalid', { sha256: ref.sha256 })
    const bytes = await this.storage.readObject(ref.sha256)
    if (bytes === undefined) throw new StoreCorruptError('blob object is missing', { sha256: ref.sha256 })
    if (bytes.byteLength !== ref.bytes) throw new StoreCorruptError('blob size does not match reference', { sha256: ref.sha256 })
    if (sha256Hex(bytes) !== ref.sha256) throw new StoreCorruptError('blob content does not match its id', { sha256: ref.sha256 })
    return new Uint8Array(bytes)
  }

  private async findDurableIdempotent(
    key: string,
    baseCommit: Commit | undefined,
  ): Promise<{ readonly value: unknown } | undefined> {
    const metaHash = baseCommit?.domains.meta
    if (metaHash !== undefined) {
      const bytes = await this.storage.readObject(metaHash)
      if (bytes === undefined) throw new StoreCorruptError('meta object is missing', { hash: metaHash })
      if (sha256Hex(bytes) !== metaHash) throw new StoreCorruptError('meta object hash does not match', { hash: metaHash })
      const root = parseDomainRoot(bytes, 'meta')
      const raw = root.records[`op/${key}`]
      if (raw !== undefined) {
        const record = idempotencyCodec.decode(raw)
        return { value: record.isVoid ? undefined : record.value }
      }
    }
    let cursor = baseCommit?.commitId
    let seen = 0
    while (cursor !== undefined && seen < 1000) {
      const commit = await this.readCommit(cursor)
      if (commit === undefined) return undefined
      if (commit.idempotencyKey === key && commit.idempotencyResult !== undefined) return { value: commit.idempotencyResult }
      cursor = commit.parent ?? undefined
      seen += 1
    }
    return undefined
  }

  private serializableResult(result: unknown): unknown | undefined {
    try {
      const text = JSON.stringify(result)
      return text === undefined ? undefined : JSON.parse(text) as unknown
    } catch {
      return undefined
    }
  }

  private async readState<T>(read: () => Promise<T>): Promise<ReadState<T>> {
    try {
      return { kind: 'ok', value: await read() }
    } catch (error) {
      if (error instanceof StoreNotInitializedError) return { kind: 'not-initialized' }
      if (error instanceof StoreCorruptError) return { kind: 'corrupt', failure: error }
      if (error instanceof StoreFailure) return { kind: 'unavailable', failure: error }
      return {
        kind: 'unavailable',
        failure: new StoreUnavailableError(error instanceof Error ? error.message : String(error), error),
      }
    }
  }

  private async readHead(): Promise<Head | undefined> {
    let text: string | undefined
    try {
      text = await this.storage.readHeadText()
    } catch (error) {
      throw new StoreUnavailableError('head read failed', error)
    }
    if (text === undefined) {
      const commits = await this.storage.listCommitIds()
      if (commits.length > 0) {
        throw new StoreCorruptError('head is missing while commits exist', { commits: commits.length })
      }
      return undefined
    }
    return parseHead(text)
  }

  private async recoverGenesisHead(): Promise<Head | undefined> {
    return await this.serializeCommit(async () => await this.fence.run(async () => {
      const text = await this.storage.readHeadText()
      if (text !== undefined) return parseHead(text)
      const commits = await this.storage.listCommitIds()
      if (commits.length !== 1) return undefined
      const commit = await this.readCommit(commits[0]!)
      if (commit === undefined || commit.parent !== null) return undefined
      const head = createHead(commit, 1, this.isoNow())
      await this.storage.writeHeadText(canonicalJson(head))
      return head
    }))
  }

  private async requireHead(): Promise<Head> {
    const head = await this.readHead()
    if (head === undefined) throw new StoreNotInitializedError()
    return head
  }

  private async readCommit(commitId: string): Promise<Commit | undefined> {
    const text = await this.storage.readCommitText(commitId)
    if (text === undefined) return undefined
    const commit = parseCommit(text)
    if (commit.commitId !== commitId) throw new StoreCorruptError('commit file does not match its id', { commitId })
    return commit
  }

  private async loadRoots(commit: Commit | undefined): Promise<Map<DomainId, Map<string, unknown>>> {
    const roots = new Map<DomainId, Map<string, unknown>>()
    if (commit === undefined) return roots
    for (const domain of DOMAIN_IDS) {
      const hash = commit.domains[domain]
      if (hash === undefined) continue
      const bytes = await this.storage.readObject(hash)
      if (bytes === undefined) throw new StoreCorruptError(`domain ${domain} object is missing`, { domain })
      if (sha256Hex(bytes) !== hash) throw new StoreCorruptError(`domain ${domain} object hash does not match`, { domain })
      roots.set(domain, new Map(Object.entries(parseDomainRoot(bytes, domain).records)))
    }
    return roots
  }

  private async openSnapshot(): Promise<Snapshot> {
    if (this.closed) throw new StoreUnavailableError('store is closed')
    const head = await this.requireHead()
    const commit = await this.readCommit(head.commitId)
    if (commit === undefined) throw new StoreCorruptError('head commit is missing', { commitId: head.commitId })
    assertCommitSelfConsistent(commit)
    if (commitSha(commit) !== head.commitSha256) {
      throw new StoreCorruptError('head commit hash does not match', { commitId: head.commitId })
    }
    const roots = await this.loadRoots(commit)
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
      blob(ref): Promise<Uint8Array> {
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
    for (const domain of [...spec.reads, ...spec.writes]) this.assertDomain(domain)
    for (const domain of spec.writes) {
      if (!spec.reads.includes(domain)) {
        throw new StoreFailure('store-invalid-value', 'bug', `write domain ${domain} must also be declared in reads`)
      }
    }
  }

  private isoNow(): string {
    return new Date(this.now()).toISOString()
  }

  private async serializeCommit<T>(body: () => Promise<T>): Promise<T> {
    const next = this.commitChain.then(body, body)
    this.commitChain = next.then(() => undefined, () => undefined)
    return await next
  }
}

/** In-memory reference backend. */
export class MemoryKernel extends Kernel {
  constructor(options: KernelOptions = {}) {
    super(new MemoryStorage(), options)
  }
}

/** File-backed composition over the one FsPort; production supplies the platform adapter. */
export class FileKernel extends Kernel {
  constructor(fs: FsPort, root: string, options: Omit<KernelOptions, 'home'> & { readonly fence: FencePort }) {
    super(new FileStorage(fs, root), { ...options, home: root })
  }
}

class Transaction implements Tx {
  private readonly states = new Map<DomainId, { readonly base: ReadonlyMap<string, unknown>; readonly values: Map<string, unknown> }>()
  private readonly blobs = new Map<string, Uint8Array>()

  constructor(
    private readonly kernel: Kernel,
    private readonly spec: TxSpec,
    private readonly baseRoots: ReadonlyMap<DomainId, ReadonlyMap<string, unknown>>,
  ) {}

  get<T>(codec: DomainCodec<T>, key: string): T | undefined {
    this.kernel.assertDomain(codec.id)
    this.kernel.registerCodec(codec)
    if (!this.spec.reads.includes(codec.id)) {
      throw new StoreFailure('store-invalid-value', 'bug', `domain ${codec.id} is not declared for read`)
    }
    const state = this.stateFor(codec.id)
    if (state.values.has(key)) {
      const value = state.values.get(key)
      return value === undefined ? undefined : deepFreeze(codec.decode(value))
    }
    const raw = state.base.get(key)
    return raw === undefined ? undefined : deepFreeze(codec.decode(raw))
  }

  keys<T>(codec: DomainCodec<T>): readonly string[] {
    this.kernel.assertDomain(codec.id)
    this.kernel.registerCodec(codec)
    if (!this.spec.reads.includes(codec.id)) {
      throw new StoreFailure('store-invalid-value', 'bug', `domain ${codec.id} is not declared for read`)
    }
    const state = this.stateFor(codec.id)
    const keys = new Set(state.base.keys())
    for (const [key, value] of state.values) {
      if (value === undefined) keys.delete(key)
      else keys.add(key)
    }
    return [...keys].sort()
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

  blob(bytes: Uint8Array): { readonly sha256: string; readonly bytes: number } {
    const copy = new Uint8Array(bytes)
    const sha256 = sha256Hex(copy)
    this.blobs.set(sha256, copy)
    return { sha256, bytes: copy.byteLength }
  }

  recordIdempotency(key: string, result: unknown): void {
    let value: unknown = null
    let isVoid = false
    if (result === undefined) {
      isVoid = true
    } else {
      try {
        value = JSON.parse(JSON.stringify(result)) as unknown
      } catch {
        throw new StoreFailure('store-invalid-value', 'bug', 'transaction result is not JSON-serializable')
      }
    }
    const state = this.stateFor('meta')
    if (!state.base.has(`op/${key}`) && !state.values.has(`op/${key}`) && state.base.size + state.values.size >= MAX_IDEMPOTENCY_RECORDS) {
      const candidates = [...state.base.entries()]
        .filter(([entry]) => entry.startsWith('op/'))
        .map(([entry, raw]) => ({ entry, createdAt: idempotencyCodec.decode(raw).createdAt ?? '' }))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      const remove = state.base.size + state.values.size - MAX_IDEMPOTENCY_RECORDS + 1
      for (const candidate of candidates.slice(0, remove)) state.values.set(candidate.entry, undefined)
    }
    const record: IdempotencyRecord = { schemaVersion: 1, key, value, isVoid, createdAt: new Date().toISOString() }
    state.values.set(`op/${key}`, record)
  }

  writes(): ReadonlyMap<DomainId, Record<string, unknown>> {
    const out = new Map<DomainId, Record<string, unknown>>()
    const domains = new Set<DomainId>(this.spec.writes)
    if (this.states.has('meta')) domains.add('meta')
    for (const domain of domains) {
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

  takeBlobs(): ReadonlyMap<string, Uint8Array> {
    return this.blobs
  }

  private requireWrite(domain: DomainId): void {
    if (!this.spec.writes.includes(domain)) {
      throw new StoreFailure('store-invalid-value', 'bug', `domain ${domain} is not declared for write`)
    }
  }

  private stateFor(domain: DomainId): { readonly base: ReadonlyMap<string, unknown>; readonly values: Map<string, unknown> } {
    const existing = this.states.get(domain)
    if (existing !== undefined) return existing
    const readable = this.spec.reads.includes(domain) || domain === 'meta'
    const state = { base: readable ? this.baseRoots.get(domain) ?? new Map<string, unknown>() : new Map<string, unknown>(), values: new Map<string, unknown>() }
    this.states.set(domain, state)
    return state
  }
}

export type { DomainRoot }
