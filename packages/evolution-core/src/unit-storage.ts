/** G2 unit storage: opaque unitId -> Windows-safe storage key. */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { transactIo, type EvolutionIoLike } from './io.ts'

export const UNIT_STORAGE_SCHEMA_VERSION = 1

export interface UnitSnapshot {
  readonly schemaVersion: typeof UNIT_STORAGE_SCHEMA_VERSION
  readonly unitId: string
  readonly journalId?: string
  readonly planDigest: string
  readonly runId: string
  readonly target: string
  readonly targetExists: boolean
  readonly targetBefore: string | null
  readonly targetAfter?: string
  readonly supportBefore: readonly { path: string; content: string | null }[]
  readonly supportAfter: readonly { path: string; content: string }[]
  readonly sourceBefore: readonly { name: string; body: string }[]
  readonly origin: string
  /** Optional lease identity for tree-change snapshots; legacy units omit it. */
  readonly leaseId?: string
  readonly summary: string
  /** Tree-change units reuse this store; merge snapshots leave these absent. */
  readonly kind?: 'merge' | 'tree-change'
  readonly mutationState?: 'prepared' | 'committed' | 'reverting' | 'undone'
  readonly ops?: readonly {
    readonly target: string
    readonly before: string | null
    readonly after: string | null
    readonly skill?: string
  }[]
  readonly cleanup?: readonly string[]
  readonly validationPlan?: { readonly planVersion: 1; readonly stageDigest: string; readonly revision: string }
  readonly createdAt: number
}

/** Tree-change units get their own minimal record; merge keeps the full UnitSnapshot. */
export const TREE_CHANGE_SNAPSHOT_SCHEMA_VERSION = 2

export interface TreeChangeUnitSnapshot {
  readonly schemaVersion: 1 | typeof TREE_CHANGE_SNAPSHOT_SCHEMA_VERSION
  readonly unitId: string
  readonly journalId?: string
  readonly kind: 'tree-change'
  readonly mutationState?: 'prepared' | 'committed' | 'reverting' | 'undone'
  readonly ops?: readonly {
    readonly target: string
    readonly before: string | null
    readonly after: string | null
    readonly skill?: string
  }[]
  readonly cleanup?: readonly string[]
  readonly origin?: string
  readonly runId?: string
  readonly leaseId?: string
  readonly createdAt: number
}

/** Read a record as a tree-change snapshot; older fake-merge fields are ignored. */
export function treeChangeFromRecord(value: unknown): TreeChangeUnitSnapshot | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.kind !== 'tree-change' || !Array.isArray(record.ops)) return null
  if (typeof record.unitId !== 'string' || typeof record.createdAt !== 'number') return null
  return {
    schemaVersion: record.schemaVersion === TREE_CHANGE_SNAPSHOT_SCHEMA_VERSION ? TREE_CHANGE_SNAPSHOT_SCHEMA_VERSION : 1,
    unitId: record.unitId,
    ...(typeof record.journalId === 'string' ? { journalId: record.journalId } : {}),
    kind: 'tree-change',
    ...(record.mutationState === 'prepared' || record.mutationState === 'committed' || record.mutationState === 'reverting' || record.mutationState === 'undone' ? { mutationState: record.mutationState } : {}),
    ops: record.ops as TreeChangeUnitSnapshot['ops'],
    ...(Array.isArray(record.cleanup) ? { cleanup: record.cleanup.filter((entry): entry is string => typeof entry === 'string') } : {}),
    ...(typeof record.origin === 'string' ? { origin: record.origin } : {}),
    ...(typeof record.runId === 'string' ? { runId: record.runId } : {}),
    ...(typeof record.leaseId === 'string' ? { leaseId: record.leaseId } : {}),
    createdAt: record.createdAt,
  }
}

export async function writeTreeChangeSnapshot(io: EvolutionIoLike, home: string, snapshot: TreeChangeUnitSnapshot): Promise<string> {
  const path = unitSnapshotPath(home, snapshot.unitId, 'skill')
  const content = JSON.stringify(snapshot, null, 2) + '\n'
  await transactIo(io, path, () => content)
  return path
}

export async function readTreeChangeSnapshot(io: EvolutionIoLike, home: string, unitId: string): Promise<TreeChangeUnitSnapshot | null> {
  const path = unitSnapshotPath(home, unitId, 'skill')
  const raw = await io.readText(path)
  if (raw === null) return null
  return treeChangeFromRecord(parseUnitRecord<unknown>(raw, path))
}

export interface UnitEvidenceRecord {
  readonly schemaVersion: typeof UNIT_STORAGE_SCHEMA_VERSION
  readonly unitId: string
  readonly runId: string
  readonly planDigest: string
  readonly state: 'target-only' | 'sources-partial' | 'complete'
  readonly target: { before: string | null; after: string; supportDigest: string; created: boolean }
  readonly sources: readonly { name: string; before: string; after: string | null; archived: boolean; absorbedInto: string }[]
  readonly mutations: number
  readonly validationPlan?: { readonly planVersion: 1; readonly stageDigest: string; readonly revision: string }
  readonly at: number
}

export interface UnitIndexEntry {
  readonly unitId: string
  readonly storageKey: string
  readonly runId: string
  readonly planDigest: string
  readonly state: UnitEvidenceRecord['state']
  readonly receiptPath?: string
  readonly updatedAt: number
}

/** Stable, filesystem-safe key; unitId stays opaque (may contain ':' or '/'). */
export function unitStorageKey(unitId: string): string {
  return createHash('sha256').update(unitId).digest('hex')
}

export type UnitStoreScope = 'merge' | 'skill'

export function unitSnapshotsDir(home: string, scope: UnitStoreScope = 'merge'): string {
  return scope === 'merge' ? join(home, 'merge', 'unit-snapshots') : join(home)
}

export function unitSnapshotPath(home: string, unitId: string, scope: UnitStoreScope = 'merge'): string {
  return scope === 'merge'
    ? join(unitSnapshotsDir(home, scope), unitStorageKey(unitId) + '.json')
    : join(home, '.unit-snapshot-' + unitStorageKey(unitId) + '.json')
}

export function unitEvidencePath(home: string, unitId: string): string {
  return join(home, 'merge', 'units', unitStorageKey(unitId), 'evidence.json')
}

export function unitIndexPath(home: string): string {
  return join(home, 'merge', 'unit-index.json')
}

export async function writeUnitSnapshot(io: EvolutionIoLike, home: string, snapshot: UnitSnapshot, scope: UnitStoreScope = 'merge'): Promise<string> {
  const path = unitSnapshotPath(home, snapshot.unitId, scope)
  const content = JSON.stringify(snapshot, null, 2) + '\n'
  await transactIo(io, path, () => content)
  return path
}

/** A unit-store file exists but its bytes are not the record it claims to be (C6-07). */
export class UnitStorageCorruptError extends Error {
  readonly code = 'unit-storage-corrupt'
  constructor(message: string) {
    super(message)
    this.name = 'UnitStorageCorruptError'
  }
}

function parseUnitRecord<T>(raw: string, path: string): T {
  try {
    return JSON.parse(raw) as T
  } catch (error) {
    throw new UnitStorageCorruptError('unit-store file is unreadable: ' + path + ': ' + (error instanceof Error ? error.message : String(error)))
  }
}

export async function readUnitSnapshot(io: EvolutionIoLike, home: string, unitId: string, scope: UnitStoreScope = 'merge'): Promise<UnitSnapshot | null> {
  const path = unitSnapshotPath(home, unitId, scope)
  const raw = await io.readText(path)
  if (raw === null) return null
  return parseUnitRecord<UnitSnapshot>(raw, path)
}

export async function writeUnitEvidence(io: EvolutionIoLike, home: string, evidence: UnitEvidenceRecord): Promise<string> {
  const path = unitEvidencePath(home, evidence.unitId)
  const content = JSON.stringify(evidence, null, 2) + '\n'
  await transactIo(io, path, () => content)
  await upsertUnitIndex(io, home, {
    unitId: evidence.unitId,
    storageKey: unitStorageKey(evidence.unitId),
    runId: evidence.runId,
    planDigest: evidence.planDigest,
    state: evidence.state,
    updatedAt: evidence.at,
  })
  return path
}

export async function readUnitEvidence(io: EvolutionIoLike, home: string, unitId: string): Promise<UnitEvidenceRecord | null> {
  const path = unitEvidencePath(home, unitId)
  const raw = await io.readText(path)
  if (raw === null) return null
  return parseUnitRecord<UnitEvidenceRecord>(raw, path)
}

export async function readUnitIndex(io: EvolutionIoLike, home: string): Promise<UnitIndexEntry[]> {
  const path = unitIndexPath(home)
  const raw = await io.readText(path)
  if (raw === null) return []
  const parsed = parseUnitRecord<{ entries?: UnitIndexEntry[] }>(raw, path)
  if (!Array.isArray(parsed.entries)) throw new UnitStorageCorruptError('unit-store index has no entries array: ' + path)
  return parsed.entries
}

export async function upsertUnitIndex(io: EvolutionIoLike, home: string, entry: UnitIndexEntry): Promise<void> {
  const path = unitIndexPath(home)
  const content = (current: string | null): string => {
    let entries: UnitIndexEntry[] = []
    if (current !== null) {
      // A corrupt index must abort the transaction, not be rebuilt as a fresh
      // one-entry index (that "healing" silently discarded every other row).
      const parsed = parseUnitRecord<{ entries?: UnitIndexEntry[] }>(current, path)
      if (!Array.isArray(parsed.entries)) throw new UnitStorageCorruptError('unit-store index has no entries array: ' + path)
      entries = parsed.entries
    }
    const next = entries.filter(item => item.unitId !== entry.unitId).concat(entry)
    return JSON.stringify({ schemaVersion: UNIT_STORAGE_SCHEMA_VERSION, entries: next }, null, 2) + '\n'
  }
  await transactIo(io, path, content)
}

export interface UnitReceiptRecord {
  readonly schemaVersion: typeof UNIT_STORAGE_SCHEMA_VERSION
  readonly unitId: string
  readonly runId: string
  readonly planDigest: string
  readonly target: string
  /** The exact merge pair this unit belongs to; recovery matches on it instead of guessing by runId. */
  readonly pairKey?: string
  readonly archived: readonly string[]
  readonly at: number
  /** Hash of the evidence written after this receipt; set on the final receipt. */
  readonly evidenceSha256?: string
}

export function unitReceiptPath(home: string, unitId: string): string {
  return join(home, 'merge', 'unit-receipts', unitStorageKey(unitId) + '.json')
}

export async function writeUnitReceipt(io: EvolutionIoLike, home: string, receipt: UnitReceiptRecord): Promise<string> {
  const path = unitReceiptPath(home, receipt.unitId)
  const text = JSON.stringify(receipt, null, 2) + '\n'
  await transactIo(io, path, () => text)
  return path
}

export async function readUnitReceipt(io: EvolutionIoLike, home: string, unitId: string): Promise<UnitReceiptRecord | null> {
  const raw = await io.readText(unitReceiptPath(home, unitId))
  if (raw === null) return null
  try { return JSON.parse(raw) as UnitReceiptRecord } catch { return null }
}
