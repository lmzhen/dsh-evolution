import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { sha256Hex } from './content.ts'
import { LIMITS } from './limits.ts'
import { INTERNAL_TMP_PREFIX, INTERNAL_TRASH_PREFIX, materializeTarget, symlinkEscapeReason, type HomePaths } from './paths.ts'

export interface DirtyRow {
  path: string
  beforeHash: string | null
  afterHash: string | null
  op: 'write' | 'delete'
  mode: number | null
  txId: string
  createdAt: number
}

export interface DiskState {
  exists: boolean
  type: 'missing' | 'file' | 'dir' | 'symlink' | 'unreadable'
  hash: string | null
  size: number | null
  mtimeMs: number | null
  error?: string
  /** True when the file exceeds the content limit; it was inspected by size only and never read. */
  tooLarge?: boolean
  /** Bytes read for a normal file (avoids a second read in sync import); absent for tooLarge/other types. */
  bytes?: Uint8Array
}

export type MaterializeResult = 'success' | 'conflict' | 'failed'

export interface MaterializeOutcome {
  path: string
  op: 'write' | 'delete'
  result: MaterializeResult
  diskHash: string | null
  stat: { size: number; mtimeMs: number } | null
  error?: string
  /** True when the failure is a transient IO error; dirty must be retained. */
  retainDirty: boolean
}

export interface DirtyContext {
  paths: HomePaths
  readContent: (hash: string) => { text: string | null; bytes: Uint8Array | null } | null
}

const sleepArray = new Int32Array(new SharedArrayBuffer(4))
function sleepMs(ms: number): void {
  Atomics.wait(sleepArray, 0, 0, ms)
}

export function readDiskState(diskPath: string, opts: { maxBytes?: number } = {}): DiskState {
  const maxBytes = opts.maxBytes ?? LIMITS.maxContentBytes
  let st
  try {
    st = lstatSync(diskPath)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { exists: false, type: 'missing', hash: null, size: null, mtimeMs: null }
    return { exists: false, type: 'unreadable', hash: null, size: null, mtimeMs: null, error: code ?? String(e) }
  }
  if (st.isSymbolicLink()) return { exists: true, type: 'symlink', hash: null, size: null, mtimeMs: st.mtimeMs }
  if (st.isDirectory()) return { exists: true, type: 'dir', hash: null, size: null, mtimeMs: st.mtimeMs }
  if (!st.isFile()) return { exists: true, type: 'unreadable', hash: null, size: null, mtimeMs: st.mtimeMs }
  if (st.size > maxBytes) return { exists: true, type: 'file', hash: null, size: st.size, mtimeMs: st.mtimeMs, tooLarge: true }
  try {
    const bytes = readFileSync(diskPath)
    return { exists: true, type: 'file', hash: sha256Hex(bytes), size: bytes.byteLength, mtimeMs: st.mtimeMs, bytes }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code
    return { exists: true, type: 'unreadable', hash: null, size: st.size, mtimeMs: st.mtimeMs, error: code ?? String(e) }
  }
}

function ensureParent(target: string): void {
  mkdirSync(dirname(target), { recursive: true })
}

/** Kernel-owned atomic file write (temp sibling + rename + mode; no fsync; DB+dirty owns durability). */
export function atomicWriteFile(target: string, bytes: Uint8Array, mode = 0o644): void {
  ensureParent(target)
  const dir = dirname(target)
  const base = target.slice(dir.length).replace(/^[\\/]+/, '') || 'file'
  const temp = join(dir, `${base}${INTERNAL_TMP_PREFIX}${randomBytes(6).toString('hex')}`)
  try {
    writeFileSync(temp, bytes, { mode })
    try {
      chmodSync(temp, mode)
    } catch {
      // chmod can fail on filesystems that do not support it; mode is best-effort on Windows.
    }
    let lastError: unknown
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        renameSync(temp, target)
        return
      } catch (e) {
        lastError = e
        const code = (e as NodeJS.ErrnoException)?.code
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break
        sleepMs(10 * (attempt + 1))
      }
    }
    throw lastError
  } catch (e) {
    try {
      unlinkSync(temp)
    } catch {
      // ignore cleanup failure
    }
    throw e
  }
}

function trashPathFor(target: string): string {
  const dir = dirname(target)
  const base = target.slice(dir.length).replace(/^[\\/]+/, '') || 'file'
  return join(dir, `${base}${INTERNAL_TRASH_PREFIX}${randomBytes(6).toString('hex')}`)
}

/**
 * Delete a file without losing externally edited content: rename to trash, verify hash, unlink; on
 * mismatch restore/keep for conflict. Crash after rename leaves a stale trash file that cleanup removes.
 */
export function deleteFileVerified(target: string, expectedBefore: string): { ok: boolean; conflict: boolean; diskHash: string | null; error?: string } {
  const disk = readDiskState(target)
  if (disk.type === 'missing') return { ok: true, conflict: false, diskHash: null }
  if (disk.type !== 'file') return { ok: false, conflict: true, diskHash: null, error: `not-a-file:${disk.type}` }
  if (disk.hash !== expectedBefore) return { ok: false, conflict: true, diskHash: disk.hash }
  const trash = trashPathFor(target)
  try {
    renameSync(target, trash)
  } catch (e) {
    return { ok: false, conflict: false, diskHash: disk.hash, error: (e as NodeJS.ErrnoException)?.code ?? String(e) }
  }
  const moved = readDiskState(trash)
  if (moved.type !== 'file' || moved.hash !== expectedBefore) {
    // An external change raced the rename: put it back if the target is free, else keep trash + conflict.
    try {
      if (!existsSync(target)) renameSync(trash, target)
    } catch {
      // keep trash; report conflict
    }
    return { ok: false, conflict: true, diskHash: moved.hash }
  }
  try {
    unlinkSync(trash)
    return { ok: true, conflict: false, diskHash: null }
  } catch (e) {
    return { ok: false, conflict: false, diskHash: null, error: (e as NodeJS.ErrnoException)?.code ?? String(e) }
  }
}

function bytesOfContent(c: { text: string | null; bytes: Uint8Array | null }): Uint8Array {
  if (typeof c.text === 'string') return new Uint8Array(Buffer.from(c.text, 'utf8'))
  return c.bytes ?? new Uint8Array(0)
}

/** Materialize one dirty row against the current disk state. Never writes DB. */
export function materializeDirtyRow(ctx: DirtyContext, row: DirtyRow): MaterializeOutcome {
  const base = { path: row.path, op: row.op }
  let target: string
  try {
    target = materializeTarget(ctx.paths, row.path)
  } catch (e) {
    return { ...base, result: 'failed', diskHash: null, stat: null, error: e instanceof Error ? e.message : String(e), retainDirty: true }
  }
  const escape = symlinkEscapeReason(ctx.paths, row.path, target)
  if (escape !== null) return { ...base, result: 'failed', diskHash: null, stat: null, error: `unsafe-symlink:${escape}`, retainDirty: true }
  const disk = readDiskState(target)
  if (disk.tooLarge) return { ...base, result: 'failed', diskHash: null, stat: { size: disk.size ?? 0, mtimeMs: disk.mtimeMs ?? 0 }, error: 'target-too-large', retainDirty: true }
  if (disk.type === 'symlink' || disk.type === 'dir' || disk.type === 'unreadable') {
    return { ...base, result: 'failed', diskHash: disk.hash, stat: null, error: `target-${disk.type}`, retainDirty: true }
  }

  if (row.op === 'write') {
    const after = row.afterHash
    if (!after) return { ...base, result: 'failed', diskHash: disk.hash, stat: null, error: 'missing-after-hash', retainDirty: true }
    if (disk.type === 'file' && disk.hash === after) {
      return { ...base, result: 'success', diskHash: after, stat: disk.size !== null && disk.mtimeMs !== null ? { size: disk.size, mtimeMs: disk.mtimeMs } : null, retainDirty: false }
    }
    if (disk.type === 'file' && disk.hash !== row.beforeHash && disk.hash !== after) {
      return { ...base, result: 'conflict', diskHash: disk.hash, stat: null, retainDirty: false }
    }
    const content = ctx.readContent(after)
    if (!content) return { ...base, result: 'failed', diskHash: disk.hash, stat: null, error: 'content-missing', retainDirty: true }
    const mode = row.mode ?? 0o644
    try {
      atomicWriteFile(target, bytesOfContent(content), mode)
    } catch (e) {
      return { ...base, result: 'failed', diskHash: disk.hash, stat: null, error: (e as NodeJS.ErrnoException)?.code ?? String(e), retainDirty: true }
    }
    const post = readDiskState(target)
    if (post.type === 'file' && post.hash === after) {
      return { ...base, result: 'success', diskHash: after, stat: post.size !== null && post.mtimeMs !== null ? { size: post.size, mtimeMs: post.mtimeMs } : null, retainDirty: false }
    }
    return { ...base, result: 'failed', diskHash: post.hash, stat: post.size !== null && post.mtimeMs !== null ? { size: post.size, mtimeMs: post.mtimeMs } : null, error: 'post-write-mismatch', retainDirty: true }
  }

  // delete
  const before = row.beforeHash
  if (!before) return { ...base, result: 'failed', diskHash: disk.hash, stat: null, error: 'missing-before-hash', retainDirty: true }
  if (disk.type === 'missing') return { ...base, result: 'success', diskHash: null, stat: null, retainDirty: false }
  if (disk.type === 'file' && disk.hash !== before) {
    return { ...base, result: 'conflict', diskHash: disk.hash, stat: null, retainDirty: false }
  }
  const del = deleteFileVerified(target, before)
  if (del.ok) return { ...base, result: 'success', diskHash: null, stat: null, retainDirty: false }
  if (del.conflict) return { ...base, result: 'conflict', diskHash: del.diskHash, stat: null, retainDirty: false }
  return { ...base, result: 'failed', diskHash: disk.hash, stat: null, error: del.error ?? 'delete-failed', retainDirty: true }
}

export function diskPathFor(paths: HomePaths, logical: string): string {
  return materializeTarget(paths, logical)
}

/** Remove stale kernel temp/trash files in one directory (caller holds HomeLock; no active writer). */
export function cleanupInternalInDir(dir: string): string[] {
  const removed: string[] = []
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return removed
  }
  for (const name of names) {
    if (!name.includes(INTERNAL_TMP_PREFIX) && !name.includes(INTERNAL_TRASH_PREFIX)) continue
    const full = join(dir, name)
    try {
      if (!statSync(full).isFile()) continue
      unlinkSync(full)
      removed.push(full)
    } catch {
      // best-effort cleanup; never fail the transaction
    }
  }
  return removed
}
