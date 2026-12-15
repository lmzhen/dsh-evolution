/** Pre-migration backup + full rollback from backup (C3 §7.2/§7.6): copy family data + profile before any write; manifest + BACKUP_COMPLETE; backup never touches the old home. */
import { cpSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { isWithin } from '../shared/paths.ts'
import { copyTree, posixRel, readJsonOrNull, removePath, sha256Bytes, statKind, walkFiles, writeTextAtomic } from './fsutil.ts'
import type { MigrateRoots } from './paths.ts'

export interface BackupInfo { dir: string; complete: boolean; reused: boolean; files: number; bytes: number; manifestSha256: string | null; error?: string }
interface ManifestTarget { key: string; original: string; backup: string; kind: 'dir' | 'file' }
interface BackupManifest { schemaVersion: 1; tool: string; createdAt: string; sourceFingerprint: string; targets: ManifestTarget[]; files: Array<{ path: string; bytes: number; sha256: string }>; totals: { files: number; bytes: number } }

const SKIP = ['migration', 'legacy-0.69', 'stage', 'home.db', 'home.lock']
const skipName = (name: string): boolean => name.includes('.evolution-tmp-') || name.includes('.evolution-trash-') || SKIP.some((p) => name === p || name.startsWith(`${p}-`) || name.startsWith(`${p}.`)) || name === 'session-query.db' || name.startsWith('session-query.db-')

function copyDirFiltered(from: string, to: string): void {
  if (statKind(from) !== 'dir') return
  mkdirSync(to, { recursive: true })
  for (const ent of readdirSync(from, { withFileTypes: true })) {
    if (ent.isSymbolicLink() || skipName(ent.name)) continue
    const a = join(from, ent.name), b = join(to, ent.name)
    if (ent.isDirectory()) copyDirFiltered(a, b)
    else if (ent.isFile()) cpSync(a, b)
  }
}

export function createBackup(roots: MigrateRoots, fingerprint: string, opts: { backupDir?: string; migrationId: string; now: number }): BackupInfo {
  const { paths, oldRoots } = roots
  const dir = opts.backupDir !== undefined && opts.backupDir.trim() !== '' ? resolve(opts.backupDir) : join(paths.backupRoot, `${new Date(opts.now).toISOString().replace(/[-:T]/g, '').slice(0, 15)}-${opts.migrationId.slice(-6)}`)
  const fail = (error: string): BackupInfo => ({ dir, complete: false, reused: false, files: 0, bytes: 0, manifestSha256: null, error })
  for (const root of [paths.homeDir, paths.skillsRoot, paths.memoryRoot]) if (isWithin(root, dir)) return fail(`backup dir is inside managed root ${root}`)
  const existing = readMarker(dir)
  if (existing !== null && existing.sourceFingerprint === fingerprint) return { dir, complete: true, reused: true, files: existing.files, bytes: existing.bytes, manifestSha256: existing.manifestSha256 }
  if (statKind(dir) !== 'absent') return fail('backup dir exists without BACKUP_COMPLETE; refusing to overwrite evidence')
  try {
    mkdirSync(dir, { recursive: true })
    const targets: ManifestTarget[] = []
    const add = (key: string, from: string, backup: string, kind: 'dir' | 'file'): void => {
      if (statKind(from) === 'absent') return
      targets.push({ key, original: from, backup, kind })
      if (key === 'evolution') copyDirFiltered(from, join(dir, backup))
      else if (kind === 'file') { mkdirSync(dirname(join(dir, backup)), { recursive: true }); cpSync(from, join(dir, backup)) }
      else copyTree(from, join(dir, backup))
    }
    add('evolution', paths.homeDir, 'evolution', 'dir')
    if (paths.memoryRoot !== paths.skillsRoot) add('memories', paths.memoryRoot, 'memories', 'dir')
    if (oldRoots.dshSkills !== paths.skillsRoot) add('pre-0.67-skills', oldRoots.dshSkills, 'pre-0.67-skills', 'dir')
    add('units-skill', oldRoots.dshUnits, 'units-skill', 'dir'); add('dsh-merge', oldRoots.dshMerge, 'dsh-merge', 'dir'); add('storages-evolution', oldRoots.storagesEvolution, 'storages/evolution.json', 'file')
    if (roots.profileDir !== null) for (const name of ['cordis.patch.yml', 'settings.yaml', 'settings.yaml.imported', 'package.json', '.evolution-install.json']) {
      const from = join(roots.profileDir, name)
      if (statKind(from) === 'file') add(`profile:${name}`, from, `profile/${name}`, 'file')
    }
    const files = walkFiles(dir).map((abs) => { const data = readFileSync(abs); return { path: posixRel(dir, abs), bytes: data.byteLength, sha256: sha256Bytes(data) } })
    const bytes = files.reduce((a, f) => a + f.bytes, 0)
    const manifest: BackupManifest = { schemaVersion: 1, tool: 'dsh-evolution-migrate', createdAt: new Date(opts.now).toISOString(), sourceFingerprint: fingerprint, targets, files, totals: { files: files.length, bytes } }
    const manifestText = JSON.stringify(manifest, null, 2), manifestSha256 = sha256Bytes(manifestText)
    writeTextAtomic(join(dir, 'manifest.json'), manifestText)
    writeTextAtomic(join(dir, 'BACKUP_COMPLETE'), `${JSON.stringify({ schemaVersion: 1, manifestSha256, files: files.length, bytes, sourceFingerprint: fingerprint, createdAt: manifest.createdAt }, null, 2)}\n`)
    return { dir, complete: true, reused: false, files: files.length, bytes, manifestSha256 }
  } catch (e) { return fail(e instanceof Error ? e.message : String(e)) }
}

function readMarker(dir: string): { sourceFingerprint: string; manifestSha256: string; files: number; bytes: number } | null {
  const p = readJsonOrNull(join(dir, 'BACKUP_COMPLETE'))
  if (p === null || !p.ok || typeof p.value !== 'object' || p.value === null) return null
  const v = p.value as Record<string, unknown>
  return typeof v.manifestSha256 === 'string' && typeof v.sourceFingerprint === 'string' && typeof v.files === 'number' && typeof v.bytes === 'number' ? { sourceFingerprint: v.sourceFingerprint, manifestSha256: v.manifestSha256, files: v.files, bytes: v.bytes } : null
}

/** Verify BACKUP_COMPLETE ↔ manifest hash ↔ every file's sha256/bytes. */
export function verifyBackup(backupDir: string): { ok: boolean; manifest: BackupManifest | null; errors: string[] } {
  const errors: string[] = [], marker = readMarker(backupDir)
  if (marker === null) return { ok: false, manifest: null, errors: ['BACKUP_COMPLETE missing or invalid'] }
  let text: string | null = null
  try { text = readFileSync(join(backupDir, 'manifest.json'), 'utf8') } catch { /* missing */ }
  if (text === null) return { ok: false, manifest: null, errors: ['manifest.json missing'] }
  if (sha256Bytes(text) !== marker.manifestSha256) errors.push('manifest sha256 does not match BACKUP_COMPLETE')
  let manifest: BackupManifest | null = null
  try { manifest = JSON.parse(text) as BackupManifest } catch { errors.push('manifest.json is not valid JSON') }
  if (manifest === null || !Array.isArray(manifest.files) || !Array.isArray(manifest.targets)) return { ok: false, manifest: null, errors }
  for (const f of manifest.files) {
    const abs = join(backupDir, f.path)
    if (statKind(abs) !== 'file') { errors.push(`missing backup file: ${f.path}`); continue }
    const data = readFileSync(abs)
    if (data.byteLength !== f.bytes || sha256Bytes(data) !== f.sha256) errors.push(`corrupt backup file: ${f.path}`)
  }
  return { ok: errors.length === 0, manifest, errors }
}

export interface BackupRollbackResult { ok: boolean; backupDir: string; restored: string[]; removed: string[]; reportPath: string | null; error?: string }

/** `migrate rollback --backup <dir>`: stop the new runtime first; remove new-home artifacts and restore the old home from the backup. */
export function rollbackFromBackup(roots: MigrateRoots, backupDir: string, now: number): BackupRollbackResult {
  const dir = resolve(backupDir), out: BackupRollbackResult = { ok: false, backupDir: dir, restored: [], removed: [], reportPath: null }, check = verifyBackup(dir)
  if (!check.ok || check.manifest === null) { out.error = `backup verification failed: ${check.errors.slice(0, 3).join('; ')}`; return out }
  const { paths } = roots
  for (const p of [paths.dbFile, `${paths.dbFile}-wal`, `${paths.dbFile}-shm`, paths.migrationRoot, paths.legacyRoot, join(paths.homeDir, 'migration-report.json'), join(paths.homeDir, 'stage')]) if (removePath(p)) out.removed.push(p)
  for (const target of check.manifest.targets) {
    const src = join(dir, target.backup)
    if (statKind(src) === 'absent') continue
    if (removePath(target.original)) out.removed.push(target.original)
    if (target.kind === 'file') { mkdirSync(dirname(target.original), { recursive: true }); cpSync(src, target.original) }
    else copyTree(src, target.original)
    out.restored.push(target.original)
  }
  const reportPath = join(dir, `rollback-report-${now}.json`)
  writeTextAtomic(reportPath, `${JSON.stringify({ schemaVersion: 1, tool: 'dsh-evolution-migrate', at: new Date(now).toISOString(), backupDir: dir, restored: out.restored, removed: out.removed, backupManifestSha256: readMarker(dir)?.manifestSha256 ?? null }, null, 2)}\n`)
  out.reportPath = reportPath; out.ok = true
  return out
}
