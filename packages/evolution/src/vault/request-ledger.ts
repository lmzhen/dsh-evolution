/** Canonical requestId fingerprints and replay checks for Vault writes. */
import { EvolutionError } from '../shared/error.ts'
import { canonicalJson, utf8 } from '../shared/codec.ts'
import type { VaultDb } from './store.ts'

export function requestHash(hash: (bytes: Uint8Array) => string, value: unknown): string {
  return hash(utf8(canonicalJson(value)))
}

/** Return the original result only when action + payload hash both match; otherwise fail closed. */
export function replayRequest(db: VaultDb, requestId: string, action: string, digest: string): unknown | null {
  const prior = db.getRequest(requestId)
  if (prior === null) return null
  if (prior.action !== action || prior.payloadHash !== digest) throw new EvolutionError('INVALID_INPUT', { reason: 'request-conflict', requestId })
  return prior.result
}

export function conflict(requestId: string): EvolutionError {
  return new EvolutionError('INVALID_INPUT', { reason: 'request-conflict', requestId })
}

export function replayCommit<T>(db: VaultDb, requestId: string, action: string, digest: string): T | null {
  const replay = replayRequest(db, requestId, action, digest)
  if (replay === null) return null
  const result = replay as { kind?: string; commitId?: string } | null
  const existing = result?.kind === 'commit' && typeof result.commitId === 'string' ? db.getCommitById(result.commitId) : null
  if (existing === null) throw conflict(requestId)
  return existing as T
}
