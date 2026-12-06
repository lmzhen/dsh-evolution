/**
 * The one binder for document-backed state providers.
 *
 * Both the file provider and the MVCC provider expose the same twelve
 * `EvolutionStateStorage` methods over `state/document.ts`; the only difference
 * is where `read()`/`mutate()` get the document. Keeping the twelve methods here
 * means a third medium does not copy a third time, and a claim/resolve/overflow
 * change cannot drift between media.
 *
 * @module @deepseek-ai/dsh-evolution-core/state/bind-document-provider
 */

import type {
  EvolutionStateStorage,
  PendingRecord,
  PendingResolution,
  PendingStatus,
} from '../contract.ts'
import {
  claimPendingInDocument,
  listPendingInDocument,
  releasePendingClaimInDocument,
  resolvePendingInDocument,
  saveCuratorInDocument,
  savePendingInDocument,
  saveReviewInDocument,
  transactCuratorInDocument,
  transactReviewInDocument,
  type StateDocument,
} from './document.ts'
import type { CuratorStateRecord } from '../contract.ts'

export interface DocumentProviderBinding {
  readonly name: string
  /** `internal` providers own their writer lock; legacy providers keep the caller-side lock. */
  readonly locking?: 'consumer' | 'internal'
  /** Read the current document (a fresh parse, never a stale cache). */
  read(): Promise<StateDocument>
  /** Apply one atomic read-modify-write over the document. */
  mutate<T>(task: (document: StateDocument) => T | Promise<T>): Promise<T>
  /** Optional clock for `saveReviewState`; absent means the document helper's Date.now. */
  now?(): number
}

/** Build the shared twelve-method state surface over one medium. */
export function bindDocumentProvider(binding: DocumentProviderBinding): EvolutionStateStorage {
  const read = async (): Promise<StateDocument> => await binding.read()
  const mutate = async <T>(task: (document: StateDocument) => T | Promise<T>): Promise<T> => await binding.mutate(task)
  return {
    name: binding.name,
    ...(binding.locking === undefined ? {} : { locking: binding.locking }),

    async listReviewStates() {
      return Object.entries((await read()).review).map(([sessionId, record]) => {
        const { updatedAt, ...consumer } = record
        return { sessionId, record: structuredClone(consumer), ...(updatedAt === undefined ? {} : { updatedAt }) }
      })
    },

    async loadReviewState(sessionId) {
      const stored = (await read()).review[sessionId]
      if (stored === undefined) return null
      const { updatedAt: _updatedAt, ...consumer } = stored
      return structuredClone(consumer)
    },

    async saveReviewState(sessionId, record) {
      await mutate(document => {
        if (binding.now === undefined) saveReviewInDocument(document, sessionId, record)
        else saveReviewInDocument(document, sessionId, record, binding.now())
      })
    },

    async transactReviewState(sessionId, task) {
      await mutate(document => {
        if (binding.now === undefined) transactReviewInDocument(document, sessionId, task)
        else transactReviewInDocument(document, sessionId, task, binding.now())
      })
    },

    async loadCuratorState() {
      const curator = (await read()).curator
      return curator === null ? null : structuredClone(curator)
    },

    async saveCuratorState(record: CuratorStateRecord) {
      await mutate(document => { saveCuratorInDocument(document, record) })
    },

    async transactCuratorState(task) {
      await mutate(document => { transactCuratorInDocument(document, task) })
    },

    async listPending(status: PendingStatus = 'pending') {
      return listPendingInDocument(await read(), status)
    },

    async savePending(record: PendingRecord) {
      await mutate(document => { savePendingInDocument(document, record) })
    },

    async claimPending(id: string, claimId: string) {
      return await mutate(document => claimPendingInDocument(document, id, claimId))
    },

    async releasePendingClaim(id: string, claimId: string) {
      await mutate(document => { releasePendingClaimInDocument(document, id, claimId) })
    },

    async tryResolvePending(id: string, status: 'approved' | 'rejected', expectedClaimId?: string): Promise<PendingResolution> {
      return await mutate(document => resolvePendingInDocument(document, id, status, expectedClaimId))
    },
  }
}
