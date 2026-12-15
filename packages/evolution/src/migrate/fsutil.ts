/** Filesystem helpers for the one-shot migration: read-only old home, atomic writes, idempotent moves. */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { atomicWriteFile } from '../shared/materialize.ts'
import { isWithin } from '../shared/paths.ts'

export function expandHome(value: string): string { const t = value.trim(); return t === '~' ? homedir() : t.startsWith('~/') || t.startsWith('~\\') ? join(homedir(), t.slice(2)) : t }
export function sha256Bytes(data: Uint8Array | string): string { return createHash('sha256').update(typeof data === 'string' ? Buffer.from(data, 'utf8') : data).digest('hex') }
export function sha256File(path: string): string { return sha256Bytes(readFileSync(path)) }
export function posixRel(base: string, abs: string): string { return relative(resolve(base), resolve(abs)).split(sep).join('/') }
export function statKind(path: string): 'absent' | 'file' | 'dir' | 'symlink' | 'other' {
  try { const st = lstatSync(path); return st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other' } catch (e) { return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'absent' : 'other' }
}
export function dirNames(dir: string): string[] { try { return readdirSync(dir).sort() } catch { return [] } }
export function fileNames(dir: string): string[] {
  try { return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort() } catch { return [] }
}
export function walkFiles(root: string, skip: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = []
  const visit = (dir: string): void => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(ent.name)) continue
      const full = join(dir, ent.name)
      if (ent.isSymbolicLink()) continue
      if (ent.isDirectory()) visit(full)
      else if (ent.isFile()) out.push(full)
    }
  }
  if (statKind(root) === 'dir') visit(root)
  return out.sort()
}
export function readTextOrNull(path: string): string | null { try { return readFileSync(path, 'utf8') } catch { return null } }
export function readBytesOrNull(path: string): Uint8Array | null { try { return new Uint8Array(readFileSync(path)) } catch { return null } }
export function readJsonOrNull(path: string): { ok: true; value: unknown } | { ok: false; error: string } | null {
  const text = readTextOrNull(path)
  if (text === null) return null
  try { return { ok: true, value: JSON.parse(text) as unknown } } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) } }
}
export function writeTextAtomic(path: string, text: string): void { mkdirSync(dirname(path), { recursive: true }); atomicWriteFile(path, new Uint8Array(Buffer.from(text, 'utf8')), 0o644) }
export function removePath(path: string): boolean { try { if (statKind(path) === 'absent') return false; rmSync(path, { recursive: true, force: true }); return true } catch { return false } }
export interface CopyResult { files: Array<{ path: string; bytes: number; sha256: string }>; bytes: number }
export function copyTree(src: string, dst: string): CopyResult {
  const kind = statKind(src)
  if (kind === 'absent' || kind === 'symlink' || kind === 'other') return { files: [], bytes: 0 }
  if (kind === 'file') {
    mkdirSync(dirname(dst), { recursive: true }); cpSync(src, dst)
    const b = readFileSync(dst)
    return { files: [{ path: '', bytes: b.byteLength, sha256: sha256Bytes(b) }], bytes: b.byteLength }
  }
  const files: CopyResult['files'] = []
  let total = 0
  const visit = (from: string, to: string): void => {
    mkdirSync(to, { recursive: true })
    for (const ent of readdirSync(from, { withFileTypes: true })) {
      if (ent.isSymbolicLink()) continue
      const a = join(from, ent.name), b = join(to, ent.name)
      if (ent.isDirectory()) visit(a, b)
      else if (ent.isFile()) { cpSync(a, b); const d = readFileSync(b); files.push({ path: posixRel(to, b), bytes: d.byteLength, sha256: sha256Bytes(d) }); total += d.byteLength }
    }
  }
  visit(src, dst)
  return { files, bytes: total }
}
export interface MoveResult { moved: boolean; merged: boolean; conflicts: string[] }
/** Idempotent move: absent → no-op; target dir merges children; file-target conflicts never overwrite. */
export function moveTree(from: string, to: string): MoveResult {
  const kind = statKind(from)
  if (kind === 'absent') return { moved: false, merged: false, conflicts: [] }
  if (kind !== 'file' && kind !== 'dir') return { moved: false, merged: false, conflicts: [from] }
  const target = statKind(to)
  if (target === 'absent') {
    mkdirSync(dirname(to), { recursive: true })
    try { renameSync(from, to) } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code
      if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'EACCES') throw e
      copyTree(from, to); removePath(from)
    }
    return { moved: true, merged: false, conflicts: [] }
  }
  if (kind === 'file') {
    if (target === 'file' && sha256File(from) === sha256File(to)) { removePath(from); return { moved: false, merged: true, conflicts: [] } }
    return { moved: false, merged: false, conflicts: [from] }
  }
  if (target !== 'dir') return { moved: false, merged: false, conflicts: [from] }
  const conflicts: string[] = []
  let moved = false, merged = false
  for (const name of dirNames(from)) {
    const r = moveTree(join(from, name), join(to, name))
    moved ||= r.moved; merged ||= r.merged; conflicts.push(...r.conflicts)
  }
  if (conflicts.length === 0) removePath(from)
  return { moved, merged, conflicts }
}
export function fileMode(path: string): number {
  if (process.platform === 'win32') return 0o644
  try { const m = statSync(path).mode & 0o777; return m === 0 || m === 0o600 ? 0o644 : m } catch { return 0o644 }
}
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException)?.code === 'EPERM' }
}
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
export function decodeUtf8(bytes: Uint8Array): string | null { try { return utf8.decode(bytes) } catch { return null } }
export function withinDshHome(dshHome: string, path: string): boolean { return isWithin(dshHome, path) }
export function exists(path: string): boolean { return existsSync(path) }
