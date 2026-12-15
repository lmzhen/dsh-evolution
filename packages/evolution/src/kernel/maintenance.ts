import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { openHomeDb, quickCheck } from './db.ts'
import { EvolutionError, isEvolutionError } from '../shared/errors.ts'
import { newTxId } from './ids.ts'
import { atomicWriteFile, cleanupInternalInDir, diskPathFor, readDiskState } from '../shared/materialize.ts'
import { healDirty } from './engine.ts'
import { runGc, type GcReport, type RetentionPolicy } from './retention.ts'
import { currentRevision, listDirtyInTx, parseLogicalPathOrThrow, setRevision } from './store.ts'
import type { KernelRuntime } from './store.ts'
import { classifyDiskPath, isInternalName, isLegacySidecarName, isWithin, symlinkEscapeReason } from '../shared/paths.ts'

export interface RebuildReport {
  written: number
  unchanged: number
  conflicts: string[]
  unknown: string[]
  failed: string[]
  rev: number
}

export interface BackupReport {
  file: string
  bytes: number
  rev: number
  quickCheck: boolean
}

/** Rebuild materialized tree from DB (caller holds lock). mode=missing repairs missing/mismatched DB files; force overwrites. */
function pruneUnknownFiles(rt: KernelRuntime, unknown: string[]): void {
  const norm = (s: string): string => (process.platform === 'win32' ? s.toLowerCase() : s)
  const tracked = new Set(rt.reader.listPaths({ includeDeleted: true }).map((p) => norm(diskPathFor(rt.paths, p.path))))
  const walk = (root: string): void => {
    let entries
    try {
      entries = readdirSync(root, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      const full = join(root, ent.name)
      if (ent.isSymbolicLink()) continue
      if (ent.isDirectory()) {
        walk(full)
        continue
      }
      if (!ent.isFile() || isInternalName(ent.name) || isLegacySidecarName(ent.name)) continue
      if (tracked.has(norm(full))) continue
      try {
        unlinkSync(full)
        const cls = classifyDiskPath(rt.paths, full)
        unknown.push(cls.type === 'logical' ? cls.logical : full)
      } catch {
        // leave unremovable unknown files for the operator
      }
    }
  }
  walk(rt.paths.skillsRoot)
  walk(rt.paths.memoryRoot)
}

export function rebuildMaterialized(rt: KernelRuntime, opts: { mode?: 'missing' | 'force'; paths?: string[]; pruneUnknown?: boolean } = {}): RebuildReport {
  healDirty(rt)
  const { db, reader } = rt
  const mode = opts.mode ?? 'missing'
  const only = opts.paths ? new Set(opts.paths.map((p) => parseLogicalPathOrThrow(p))) : null
  const dirtyPaths = new Set(listDirtyInTx(db).map((d) => d.path))
  const live = reader.listPaths({ includeDeleted: true }).filter((p) => (only ? only.has(p.path) : true))
  const now = rt.now()
  const written: string[] = []
  const unchanged: string[] = []
  const conflicts: string[] = []
  const failed: string[] = []
  const unknown: string[] = []
  const repaired: Array<{ path: string; size: number | null; mtimeMs: number | null; hash: string }> = []
  for (const p of live) {
    if (dirtyPaths.has(p.path)) {
      failed.push(p.path)
      continue
    }
    if (p.deleted) {
      if (existsSync(diskPathFor(rt.paths, p.path))) conflicts.push(p.path)
      continue
    }
    const target = diskPathFor(rt.paths, p.path)
    cleanupInternalInDir(dirname(target))
    const escape = symlinkEscapeReason(rt.paths, p.path, target)
    if (escape !== null) { failed.push(p.path); continue }
    const disk = readDiskState(target)
    if (disk.type === 'dir' || disk.type === 'symlink' || disk.type === 'unreadable' || disk.tooLarge) {
      conflicts.push(p.path)
      continue
    }
    const content = reader.getContent(p.contentHash!)
    if (!content) {
      failed.push(p.path)
      continue
    }
    if (disk.type === 'file' && disk.hash === p.contentHash) {
      unchanged.push(p.path)
      if (p.materializedHash !== p.contentHash || p.diskSize !== disk.size || p.diskMtimeMs !== disk.mtimeMs) {
        repaired.push({ path: p.path, size: disk.size, mtimeMs: disk.mtimeMs, hash: p.contentHash! })
      }
      continue
    }
    if (mode === 'missing' && disk.type === 'file') {
      // Existing file differs from DB (including after a conflict where materialized_hash is NULL):
      // never overwrite an external edit in missing mode; only `force` may replace it.
      conflicts.push(p.path)
      continue
    }
    try {
      const bytes = content.text !== null ? new Uint8Array(Buffer.from(content.text, 'utf8')) : (content.bytes ?? new Uint8Array(0))
      atomicWriteFile(target, bytes, p.mode)
      const post = readDiskState(target)
      if (post.type === 'file' && post.hash === p.contentHash) {
        written.push(p.path)
        repaired.push({ path: p.path, size: post.size, mtimeMs: post.mtimeMs, hash: p.contentHash! })
      } else {
        failed.push(p.path)
      }
    } catch {
      failed.push(p.path)
    }
  }
  if (opts.pruneUnknown) pruneUnknownFiles(rt, unknown)
  let rev = currentRevision(db)
  if (repaired.length > 0 || written.length > 0) {
    db.exec('BEGIN IMMEDIATE')
    try {
      rev = currentRevision(db) + 1
      const txId = newTxId(now)
      db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
        txId, 'B', 'materialize.rebuild', 'system', null, now, rev - 1, rev, JSON.stringify({ written: written.length, unchanged: unchanged.length, conflicts, failed }),
      )
      for (const r of repaired) db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(r.hash, r.size, r.mtimeMs, r.path)
      setRevision(db, rev)
      db.exec('COMMIT')
      rt.notify(rev, txId, 'B', 'materialize.rebuild')
    } catch (e) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      throw e
    }
  }
  return { written: written.length, unchanged: unchanged.length, conflicts, unknown, failed, rev }
}

/** VACUUM INTO a verified backup; refuses while dirty remains (caller holds lock). */
export function backupTo(rt: KernelRuntime, file: string): BackupReport {
  if (typeof file !== 'string' || file.length === 0) throw new EvolutionError('PLAN_INVALID', { reason: 'backup-path' })
  const abs = resolve(file)
  for (const [name, root] of [['home', rt.paths.homeDir], ['skills', rt.paths.skillsRoot], ['memory', rt.paths.memoryRoot]] as const) {
    if (isWithin(root, abs)) throw new EvolutionError('PLAN_INVALID', { reason: 'backup-inside-managed', root: name })
  }
  healDirty(rt)
  if (listDirtyInTx(rt.db).length > 0) throw new EvolutionError('BACKUP_DIRTY', { })
  const db = rt.db
  const target = join(dirname(abs), `.${abs.split(/[\\/]/).pop()}.evolution-tmp-${newTxId(rt.now())}`)
  mkdirSync(dirname(abs), { recursive: true })
  try {
    try {
      db.prepare('VACUUM INTO ?').run(target)
    } catch {
      db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
    }
    const checkDb = openHomeDb(target)
    const qc = quickCheck(checkDb.db)
    checkDb.close()
    const size = statSync(target).size
    renameSync(target, abs)
    return { file: abs, bytes: size, rev: currentRevision(db), quickCheck: qc.ok }
  } catch (e) {
    try {
      unlinkSync(target)
    } catch {
      // ignore
    }
    if (isEvolutionError(e)) throw e
    throw new EvolutionError('HOME_DB_CORRUPT', { reason: 'backup-failed', cause: e instanceof Error ? e.message : String(e) })
  }
}

/** GC after healing; refuses if dirty remains unresolved. Caller holds lock. */
export function gcHome(rt: KernelRuntime, policy: RetentionPolicy = {}): GcReport {
  healDirty(rt)
  if (listDirtyInTx(rt.db).length > 0) throw new EvolutionError('HOME_DIRTY_UNRESOLVED', { reason: 'gc-dirty' })
  return runGc(rt, policy)
}
