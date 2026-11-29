/**
 * Kernel data model: immutable commits, one head, typed domains.
 *
 * A domain root is a JSON object `{ schemaVersion, records }`; records are
 * encoded by a DomainCodec. Large content lives in content-addressed blobs.
 */

import type { ReadState } from './errors.ts'

export type CommitId = string & { readonly __commitId: unique symbol }
export type DomainId =
  | 'skills'
  | 'merge'
  | 'curation'
  | 'discovery'
  | 'activity'
  | 'memory'
  | 'usage'
  | 'meta'

export const DOMAIN_IDS: readonly DomainId[] = [
  'skills',
  'merge',
  'curation',
  'discovery',
  'activity',
  'memory',
  'usage',
  'meta',
]

export interface Actor {
  readonly kind: 'user' | 'agent' | 'system'
  readonly id?: string
}

export interface BlobRef {
  readonly sha256: string
  readonly bytes: number
}

export interface DomainCodec<T> {
  readonly id: DomainId
  readonly version: number
  encode(value: T): unknown
  decode(raw: unknown): T
  /** Content-addressed blobs referenced by this record, for GC reachability. */
  referencedBlobs?(value: T): readonly BlobRef[]
}

export interface TxSpec {
  readonly reads: readonly DomainId[]
  readonly writes: readonly DomainId[]
  readonly expectedHead?: CommitId
  readonly idempotencyKey: string
  readonly opId: string
  readonly actor?: Actor
}

export interface Tx {
  get<T>(codec: DomainCodec<T>, key: string): T | undefined
  keys<T>(codec: DomainCodec<T>): readonly string[]
  put<T>(codec: DomainCodec<T>, key: string, value: T): void
  delete<T>(codec: DomainCodec<T>, key: string): void
  blob(bytes: Uint8Array): BlobRef
}

export interface Snapshot {
  readonly head: CommitId
  readonly createdAt: string
  query<T>(codec: DomainCodec<T>, key: string): T | undefined
  keys<T>(codec: DomainCodec<T>): readonly string[]
  blob(ref: BlobRef): Promise<Uint8Array>
}

export interface ConvergeReport {
  readonly head: Head
  readonly commit: Commit
  readonly domainObjects: number
}

export interface CommitPayload {
  readonly schemaVersion: 1
  readonly parent: CommitId | null
  readonly createdAt: string
  readonly domains: Partial<Record<DomainId, string>>
  readonly opId: string
  readonly idempotencyKey: string
  readonly idempotencyResult?: unknown
  readonly actor?: Actor
}

export interface Commit extends CommitPayload {
  readonly commitId: CommitId
}

export interface Head {
  readonly schemaVersion: 1
  readonly generation: number
  readonly commitId: CommitId
  readonly commitSha256: string
  readonly updatedAt: string
}

export interface DomainRoot {
  readonly schemaVersion: 1
  readonly records: Readonly<Record<string, unknown>>
}

export interface StoreKernel {
  readonly home: string
  head(): Promise<ReadState<Head>>
  bootstrap(): Promise<Head>
  snapshot(): Promise<Snapshot>
  converge(): Promise<ConvergeReport>
  readBlob(ref: BlobRef): Promise<Uint8Array>
  /** Register a domain codec so GC can trace blobs referenced by records. */
  registerCodec<T>(codec: DomainCodec<T>): void
  transact<T>(spec: TxSpec, run: (tx: Tx) => Promise<T> | T): Promise<T>
  collectGarbage(retain?: number): Promise<{ readonly removedCommits: number; readonly removedObjects: number }>
  close(): Promise<void>
}

/** The kernel's only cross-process writer primitive; production wraps platform withFileLock. */
export interface FencePort {
  run<T>(body: () => Promise<T>): Promise<T>
}
