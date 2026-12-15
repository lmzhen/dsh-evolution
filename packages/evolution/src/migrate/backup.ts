/** Pre-migration backup + full rollback from backup (C3 §7.2/§7.6): copy family data + profile before any write; manifest + BACKUP_COMPLETE; backup never touches the old home. Rollback verifies every manifest path against this home's allowed roots before any write (tampered manifests → PLAN_INVALID, zero writes, no traversal/symlink following). */
import { cpSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { isWithin } from '../shared/paths.ts'
import { copyTree, dirNames, moveTree, posixRel, readJsonOrNull, removePath, sha256Bytes, statKind, walkFiles, writeTextAtomic } from './fsutil.ts'
import { isPlatformForeign } from './legacy.ts'
import type { MigrateRoots } from './paths.ts'

export interface BackupInfo { dir: string; complete: boolean; reused: boolean; files: number; bytes: number; manifestSha256: string | null; error?: string }
interface ManifestTarget { key: string; original: string; backup: string; kind: 'dir' | 'file' }
interface BackupManifest { schemaVersion: 1; tool: string; createdAt: string; sourceFingerprint: string; targets: ManifestTarget[]; files: Array<{ path: string; bytes: number; sha256: string }>; totals: { files: number; bytes: number } }

const SKIP = ['migration', 'legacy-0.69', 'stage', 'home.db', 'home.lock']
const skipName = (name: string): boolean => name.includes('.evolution-tmp-') || name.includes('.evolution-trash-') || SKIP.some((p) => name === p || name.startsWith(`${p}-`) || name.startsWith(`${p}.`)) || isPlatformForeign(name)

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

/** All target paths a backup of this home may contain/restore (single allowlist for create/verify/rollback). */
export function expectedTargets(roots: MigrateRoots): ManifestTarget[] {
  const { paths: p, oldRoots: o } = roots, out: ManifestTarget[] = [{ key: 'evolution', original: p.homeDir, backup: 'evolution', kind: 'dir' }, { key: 'units-skill', original: o.dshUnits, backup: 'units-skill', kind: 'dir' }, { key: 'dsh-merge', original: o.dshMerge, backup: 'dsh-merge', kind: 'dir' }, { key: 'storages-evolution', original: o.storagesEvolution, backup: 'storages/evolution.json', kind: 'file' }]
  if (p.memoryRoot !== p.skillsRoot) out.push({ key: 'memories', original: p.memoryRoot, backup: 'memories', kind: 'dir' })
  if (o.dshSkills !== p.skillsRoot) out.push({ key: 'pre-0.67-skills', original: o.dshSkills, backup: 'pre-0.67-skills', kind: 'dir' })
  if (roots.profileDir !== null) for (const name of ['cordis.patch.yml', 'settings.yaml', 'settings.yaml.imported', 'package.json', '.evolution-install.json']) out.push({ key: `profile:${name}`, original: join(roots.profileDir, name), backup: `profile/${name}`, kind: 'file' })
  return out
}

const normPath = (p: string): string => { const r = resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r }

/** Relative manifest path → inside `base` lexically AND without any symlink component (never followed). */
function safeRel(base: string, rel: unknown): string | null {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\\') || rel.includes('\0') || isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return null
  let cur = resolve(base)
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.' || seg === '..') return null
    cur = join(cur, seg)
    if (!isWithin(base, cur)) return null
    const k = statKind(cur)
    if (k === 'symlink') return null
    if (k === 'absent') break
  }
  return resolve(cur)
}

/** Existing path (and every existing ancestor) must not be a symlink/junction; missing tail is fine. */
function symlinkFree(path: string): boolean {
  let cur = resolve(path)
  for (;;) {
    if (statKind(cur) === 'symlink') return false
    const parent = dirname(cur)
    if (parent === cur) return true
    cur = parent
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

/** Verify BACKUP_COMPLETE ↔ manifest hash ↔ files' bytes/sha256 ↔ every file/target path inside the backup dir and the home's allowed roots. */
export function verifyBackup(backupDir: string, roots: MigrateRoots): { ok: boolean; manifest: BackupManifest | null; errors: string[]; code?: string } {
  const dir = resolve(backupDir), errors: string[] = [], marker = readMarker(dir)
  if (marker === null) return { ok: false, manifest: null, errors: ['BACKUP_COMPLETE missing or invalid'], code: 'PLAN_INVALID' }
  let text: string | null = null
  try { text = readFileSync(join(dir, 'manifest.json'), 'utf8') } catch { /* missing */ }
  if (text === null) return { ok: false, manifest: null, errors: ['manifest.json missing'], code: 'PLAN_INVALID' }
  if (sha256Bytes(text) !== marker.manifestSha256) errors.push('manifest sha256 does not match BACKUP_COMPLETE')
  let manifest: BackupManifest | null = null
  try { manifest = JSON.parse(text) as BackupManifest } catch { errors.push('manifest.json is not valid JSON') }
  if (manifest === null || !Array.isArray(manifest.files) || !Array.isArray(manifest.targets)) return { ok: false, manifest: null, errors, code: 'PLAN_INVALID' }
  const expected = new Map(expectedTargets(roots).map((t) => [t.key, t])), seen = new Set<string>()
  for (const t of manifest.targets) {
    if (typeof t !== 'object' || t === null || typeof t.key !== 'string' || typeof t.original !== 'string' || typeof t.backup !== 'string' || (t.kind !== 'dir' && t.kind !== 'file')) { errors.push('target: invalid shape'); continue }
    const exp = expected.get(t.key)
    if (exp === undefined || exp.backup !== t.backup || exp.kind !== t.kind || normPath(exp.original) !== normPath(t.original)) { errors.push(`target: not allowed (${t.key}: ${t.original})`); continue }
    if (seen.has(t.key)) { errors.push(`target: duplicate key ${t.key}`); continue }
    seen.add(t.key)
    if (safeRel(dir, t.backup) === null) errors.push(`target: backup path escapes or links (${t.backup})`)
    if (!symlinkFree(t.original)) errors.push(`target: original path is or crosses a symlink (${t.original})`)
  }
  for (const f of manifest.files) {
    if (typeof f !== 'object' || f === null || typeof f.path !== 'string' || typeof f.bytes !== 'number' || typeof f.sha256 !== 'string') { errors.push('file: invalid shape'); continue }
    const abs = safeRel(dir, f.path)
    if (abs === null) { errors.push(`file: path escapes or links (${f.path})`); continue }
    if (statKind(abs) !== 'file') { errors.push(`missing backup file: ${f.path}`); continue }
    const data = readFileSync(abs)
    if (data.byteLength !== f.bytes || sha256Bytes(data) !== f.sha256) errors.push(`corrupt backup file: ${f.path}`)
  }
  return { ok: errors.length === 0, manifest, errors, ...(errors.length === 0 ? {} : { code: 'PLAN_INVALID' }) }
}

export interface BackupRollbackResult { ok: boolean; backupDir: string; restored: string[]; removed: string[]; reportPath: string | null; error?: string; errorCode?: string }

/** `migrate rollback --backup <dir>`: stop the new runtime first; validate manifest against this home's allowed roots (zero writes on any violation); remove new-home artifacts and restore old targets. */
export function rollbackFromBackup(roots: MigrateRoots, backupDir: string, now: number): BackupRollbackResult {
  const dir = resolve(backupDir), out: BackupRollbackResult = { ok: false, backupDir: dir, restored: [], removed: [], reportPath: null }, check = verifyBackup(dir, roots)
  if (!check.ok || check.manifest === null) { out.error = `backup verification failed: ${check.errors.slice(0, 3).join('; ')}`; out.errorCode = check.code ?? 'PLAN_INVALID'; return out }
  const allowed = new Map(expectedTargets(roots).map((t) => [t.key, t])), { paths } = roots
  // Re-check every target immediately before any write: exact allowlist match + no symlink at/above the destination.
  for (const target of check.manifest.targets) {
    const exp = allowed.get(target.key)
    if (exp === undefined || exp.backup !== target.backup || exp.kind !== target.kind || normPath(exp.original) !== normPath(target.original) || !symlinkFree(target.original) || safeRel(dir, target.backup) === null) {
      out.error = `backup target rejected before write: ${target.key}`; out.errorCode = 'PLAN_INVALID'; return out
    }
  }
  // Platform-native entries are not in the backup and must survive rollback: stash them outside the restored trees first.
  const stash = join(dirname(paths.homeDir), `.evolution-migrate-keep-${now}`), kept: Array<{ original: string; stashed: string }> = []
  for (const target of check.manifest.targets) {
    if (target.kind !== 'dir') continue
    for (const name of dirNames(target.original)) if (isPlatformForeign(name)) {
      const stashed = join(stash, target.key.replace(/[^A-Za-z0-9_.-]/g, '_'), name)
      if (moveTree(join(target.original, name), stashed).moved) kept.push({ original: join(target.original, name), stashed })
    }
  }
  for (const p of [paths.dbFile, `${paths.dbFile}-wal`, `${paths.dbFile}-shm`, paths.migrationRoot, paths.legacyRoot, join(paths.homeDir, 'migration-report.json'), join(paths.homeDir, 'stage')]) if (removePath(p)) out.removed.push(p)
  for (const target of check.manifest.targets) {
    const src = safeRel(dir, target.backup)
    if (src === null || statKind(src) === 'absent') continue
    if (removePath(target.original)) out.removed.push(target.original)
    if (target.kind === 'file') { mkdirSync(dirname(target.original), { recursive: true }); cpSync(src, target.original) }
    else copyTree(src, target.original)
    out.restored.push(target.original)
  }
  for (const k of kept) { mkdirSync(dirname(k.original), { recursive: true }); moveTree(k.stashed, k.original) }
  removePath(stash)
  const reportPath = join(dir, `rollback-report-${now}.json`)
  writeTextAtomic(reportPath, `${JSON.stringify({ schemaVersion: 1, tool: 'dsh-evolution-migrate', at: new Date(now).toISOString(), backupDir: dir, restored: out.restored, removed: out.removed, backupManifestSha256: readMarker(dir)?.manifestSha256 ?? null }, null, 2)}\n`)
  out.reportPath = reportPath; out.ok = true
  return out
}
