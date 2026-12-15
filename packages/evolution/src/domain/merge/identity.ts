/**
 * Merge identity golden (17 §3.4.2 / DCR-OR-2): `pairKey`, `rowId`, report-pair id and the
 * 4-queue / stage mapping are stable UI/audit/migration identities. They are NOT a ledger or
 * recovery protocol: 1.0 derives rows from Proposals and transactions (10 §6.5/§6.7).
 */
import { sha256Hex } from '../../shared/content.ts'

export type MergeMode = 'merge-into-existing' | 'create-umbrella' | 'keep'
export type MergePairState = 'verify' | 'pending' | 'approved' | 'fuse' | 'skipped'
export type MergeQueue = 'verify' | 'pending' | 'fuse' | 'skipped'
export type MergeStage = 'verify' | 'decide' | 'author' | 'commit'

export const MERGE_PAIR_STATES: readonly MergePairState[] = ['verify', 'pending', 'approved', 'fuse', 'skipped']

/** Stable pair key: names sorted, joined by NUL (a skill name cannot contain NUL). */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`
}

/** Split a canonical pair key back into its sorted names (null when malformed). */
export function pairNames(key: string): { a: string; b: string } | null {
  const parts = key.split('\u0000')
  if (parts.length !== 2) return null
  const [a, b] = parts
  if (a === undefined || b === undefined || a === '' || b === '' || a >= b) return null
  return { a, b }
}

/** Canonical pair object (sorted names) for a pair of skill names. */
export function canonicalPair(a: string, b: string): { a: string; b: string } {
  return a < b ? { a, b } : { a: b, b: a }
}

/** Deterministic URL-safe row id derived from the pair key (FNV-1a 32 -> `mr_` + base36 padded to 7). */
export function rowIdOf(key: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `mr_${hash.toString(36).padStart(7, '0')}`
}

export function rowIdForPair(a: string, b: string): string {
  return rowIdOf(pairKey(a, b))
}

/** Report/audit pair id: `<runId>:<sha256(pairKey) hex first 16>` (identity golden; never a recovery key). */
export function reportPairId(runId: string, key: string): string {
  return `${runId}:${sha256Hex(key).slice(0, 16)}`
}

/** User-facing queue of one data state: verify/fuse share retry, pending decides, skipped is terminal. */
export function queueOf(state: MergePairState): MergeQueue {
  switch (state) {
    case 'verify': return 'verify'
    case 'pending': return 'pending'
    case 'approved':
    case 'fuse': return 'fuse'
    case 'skipped': return 'skipped'
  }
}

/** Coarse stage chip; skipped has no active stage. */
export function stageOf(state: MergePairState): MergeStage | null {
  switch (state) {
    case 'verify': return 'verify'
    case 'pending': return 'decide'
    case 'approved':
    case 'fuse': return 'author'
    case 'skipped': return null
  }
}
