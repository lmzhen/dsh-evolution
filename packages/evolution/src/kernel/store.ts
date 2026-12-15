import type { DatabaseSync } from 'node:sqlite'
import type { EventDraft, FileChange, TxPlan } from './plan.ts'
import type { HomeReader, PathRecord, ContentRecord } from './read.ts'
import type { Warning } from '../shared/errors.ts'
import { warning } from '../shared/errors.ts'
import { parseLogicalPath, type HomePaths } from '../shared/paths.ts'
import type { MaterializeOutcome, DirtyRow } from '../shared/materialize.ts'
import type { PlanHandler, ReadLedger } from './home.ts'

/** Shared runtime context passed to kernel engine/proposal/maintenance functions (db/reader valid while open). */
export interface KernelRuntime {
  paths: HomePaths
  db: DatabaseSync
  reader: HomeReader
  now: () => number
  fault?: (point: string, info?: Record<string, unknown>) => void
  handlers: Map<string, PlanHandler>
  evidence: ReadLedger
  notify: (rev: number, txId: string, cls: 'A' | 'B', kind: string) => void
}

export function currentRevision(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM meta WHERE key='revision'").get() as { value?: string } | undefined
  if (row?.value !== undefined) {
    const n = Number(row.value)
    if (Number.isFinite(n) && n >= 0) return Math.floor(n)
  }
  const max = db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM tx').get() as { rev?: number } | undefined
  return Number(max?.rev ?? 0)
}

export function setRevision(db: DatabaseSync, rev: number): void {
  db.prepare("INSERT INTO meta(key,value) VALUES('revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(rev))
}

export function readPathInTx(db: DatabaseSync, path: string): PathRecord | null {
  const row = db.prepare('SELECT * FROM path WHERE path = ?').get(path) as Record<string, unknown> | undefined
  if (!row) return null
  const r = row as Record<string, unknown>
  return {
    path: String(r.path),
    kind: r.kind as PathRecord['kind'],
    skillId: (r.skill_id as string | null) ?? null,
    contentHash: (r.content_hash as string | null) ?? null,
    materializedHash: (r.materialized_hash as string | null) ?? null,
    diskSize: typeof r.disk_size === 'number' ? r.disk_size : null,
    diskMtimeMs: typeof r.disk_mtime_ms === 'number' ? r.disk_mtime_ms : null,
    mode: typeof r.mode === 'number' ? r.mode : 420,
    deleted: Number(r.deleted) === 1,
    updatedTx: (r.updated_tx as string | null) ?? null,
    updatedRev: Number(r.updated_rev ?? 0),
  }
}

export function readContentInTx(db: DatabaseSync, hash: string): ContentRecord | null {
  const row = db.prepare('SELECT * FROM content WHERE hash = ?').get(hash) as Record<string, unknown> | undefined
  if (!row) return null
  return {
    hash: String(row.hash),
    kind: String(row.kind),
    text: typeof row.text === 'string' ? row.text : null,
    bytes: row.bytes ? (row.bytes as Uint8Array) : null,
    size: Number(row.size ?? 0),
    createdAt: Number(row.created_at ?? 0),
  }
}

export function insertContentInTx(db: DatabaseSync, hash: string, kind: string, text: string | null, bytes: Uint8Array | null, size: number, at: number): void {
  const existing = readContentInTx(db, hash)
  if (existing) {
    if (existing.size !== size) throw new Error(`CONTENT_HASH_MISMATCH:${hash}`)
    return
  }
  db.prepare('INSERT INTO content(hash, kind, text, bytes, size, created_at) VALUES(?,?,?,?,?,?)').run(
    hash, kind, text, bytes ? Buffer.from(bytes) : null, size, at,
  )
}

export function insertEventInTx(db: DatabaseSync, txId: string, actor: { type: string; id?: string }, at: number, e: EventDraft): void {
  db.prepare('INSERT INTO event(tx_id, type, actor_type, actor_id, at, payload_json) VALUES(?,?,?,?,?,?)').run(
    txId, e.type, actor.type, actor.id ?? null, at, JSON.stringify(e.payload ?? {}),
  )
}

export function dirtyRowInTx(db: DatabaseSync, path: string): DirtyRow | null {
  const r = db.prepare('SELECT * FROM dirty WHERE path = ?').get(path) as Record<string, unknown> | undefined
  if (!r) return null
  return rowToDirty(r)
}

export function listDirtyInTx(db: DatabaseSync, txId?: string): DirtyRow[] {
  const rows = txId
    ? (db.prepare('SELECT * FROM dirty WHERE tx_id = ? ORDER BY path').all(txId) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM dirty ORDER BY path').all() as Array<Record<string, unknown>>)
  return rows.map(rowToDirty)
}

function rowToDirty(r: Record<string, unknown>): DirtyRow {
  return {
    path: String(r.path),
    beforeHash: (r.before_hash as string | null) ?? null,
    afterHash: (r.after_hash as string | null) ?? null,
    op: r.op as 'write' | 'delete',
    mode: typeof r.mode === 'number' ? r.mode : null,
    txId: String(r.tx_id),
    createdAt: Number(r.created_at ?? 0),
  }
}

export function warningForOutcome(o: MaterializeOutcome): Warning | null {
  if (o.result === 'conflict') return warning('MATERIALIZE_CONFLICT', { path: o.path, op: o.op, diskHash: o.diskHash })
  if (o.result === 'failed') return warning('MATERIALIZE_PENDING', { path: o.path, op: o.op, error: o.error })
  return null
}

export function parseLogicalPathOrThrow(path: string): string {
  return parseLogicalPath(path).path
}

export function touchedPaths(plan: TxPlan): string[] {
  const set = new Set<string>()
  for (const op of plan.ops) set.add(op.path)
  for (const input of plan.inputs) for (const p of input.paths) set.add(p)
  return [...set]
}

export function fileChangesOf(plan: TxPlan, beforeByPath: Map<string, string | null>): FileChange[] {
  return plan.ops.map((op) => {
    const before = beforeByPath.get(op.path) ?? null
    if (op.op === 'write') {
      return { path: op.path, op: 'write', pathKind: op.pathKind, ...(op.skillId ? { skillId: op.skillId } : {}), beforeHash: before, afterHash: op.content.hash, mode: op.mode ?? 0o644 }
    }
    return { path: op.path, op: 'delete', pathKind: op.pathKind, ...(op.skillId ? { skillId: op.skillId } : {}), beforeHash: before, afterHash: null, mode: op.mode ?? 0o644 }
  })
}
