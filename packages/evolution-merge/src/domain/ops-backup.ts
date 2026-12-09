/**
 * SYS-G8-BACKUP: the ONE ops backup/restore engine.
 *
 * This module is deliberately free of any `@deepseek-ai/dsh-evolution-core`
 * runtime import: the operator scripts must be able to load it from the built
 * `lib/tests` tree on a release host whose platform `cordis` build is not part
 * of the family tree. Every byte still goes through the injected IO seam; the
 * scripts supply a plain node IO adapter (`scripts/node-io.mjs`), so the
 * scripts stay thin callers and this file stays the single copy/hash/restore
 * implementation.
 */
import { createHash } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** The IO seam the ops engine needs (structurally compatible with `EvolutionIoLike`). */
export interface OpsIo {
  readText(path: string): Promise<string | null>
  writeText(path: string, content: string): Promise<void>
  remove(path: string): Promise<void>
  list(path: string): Promise<string[]>
  exists(path: string): Promise<boolean>
  rename(path: string, destination: string): Promise<void>
  copy(path: string, destination: string): Promise<void>
}

export type OpsBackupResult =
  | { readonly ok: true; readonly ref: string; readonly files: number }
  | { readonly ok: false; readonly code: string; readonly message: string }

export interface RestoreOpsOptions {
  /** Allow restoring into a home other than the one the manifest records (explicit operator override). */
  readonly allowHomeOverride?: boolean
}

export type RestoreOpsResult =
  | { readonly ok: true; readonly restored: number }
  | { readonly ok: false; readonly code: string; readonly message: string }

/** The ops epoch's documented copy roots (one list; scripts render it, never redefine). */
export const OPS_BACKUP_ROOTS: readonly string[] = [
  'merge/merge-state.json', 'runs.json', 'merge/receipts', 'merge/journals', 'merge/runs', 'merge/snapshots',
]

interface OpsManifestEntry {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Recursively list files under `path` (relative names); a missing path yields an empty list. */
async function walkFiles(io: OpsIo, path: string): Promise<string[]> {
  let entries: string[]
  try {
    entries = await io.list(path)
  } catch {
    // A copy root may be a regular file (e.g. merge-state.json): the path is the leaf.
    return ['']
  }
  if (entries.length === 0) {
    // Some IO seams answer `list(file)` with [] instead of throwing; a readable
    // body at that path is the leaf, an unreadable one is an empty/missing root.
    return (await io.readText(path)) === null ? [] : ['']
  }
  const out: string[] = []
  for (const entry of entries) {
    const child = join(path, entry)
    if (await io.exists(join(child, '.'))) out.push(...(await walkFiles(io, child)).map(rel => join(entry, rel)))
    else out.push(entry)
  }
  return out
}

/** True when `candidate` is a strict descendant of `root` (relative does not escape). */
function within(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

function parseOpsManifest(raw: string): { readonly ok: true; readonly home: string; readonly entries: readonly OpsManifestEntry[] } | { readonly ok: false; readonly code: string; readonly message: string } {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return { ok: false, code: 'backup-manifest-invalid', message: 'backup manifest is not JSON' }
  }
  if (typeof value !== 'object' || value === null) {
    return { ok: false, code: 'backup-manifest-invalid', message: 'backup manifest has an unexpected shape' }
  }
  const manifest = value as { home?: unknown; files?: unknown }
  if (typeof manifest.home !== 'string' || manifest.home === '' || !Array.isArray(manifest.files)) {
    return { ok: false, code: 'backup-manifest-invalid', message: 'backup manifest has an unexpected shape' }
  }
  const entries: OpsManifestEntry[] = []
  for (const [index, rawEntry] of (manifest.files as unknown[]).entries()) {
    if (typeof rawEntry !== 'object' || rawEntry === null) {
      return { ok: false, code: 'backup-manifest-invalid', message: `backup manifest files[${String(index)}] is not an object` }
    }
    const entry = rawEntry as { path?: unknown; bytes?: unknown; sha256?: unknown }
    if (typeof entry.path !== 'string' || entry.path === '') {
      return { ok: false, code: 'backup-manifest-invalid', message: `backup manifest files[${String(index)}] has no path` }
    }
    if (typeof entry.bytes !== 'number' || !Number.isInteger(entry.bytes) || entry.bytes < 0) {
      return { ok: false, code: 'backup-manifest-invalid', message: `backup manifest files[${String(index)}] has no byte size` }
    }
    if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
      return { ok: false, code: 'backup-manifest-invalid', message: `backup manifest files[${String(index)}] has no sha256` }
    }
    const normalized = entry.path.replace(/\\/g, '/')
    if (/^[A-Za-z]:/.test(normalized) || normalized.startsWith('/')) {
      return { ok: false, code: 'backup-path-escape', message: `backup manifest files[${String(index)}] is not a relative path: ${entry.path}` }
    }
    if (normalized.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
      return { ok: false, code: 'backup-path-escape', message: `backup manifest files[${String(index)}] has a non-canonical segment: ${entry.path}` }
    }
    entries.push({ path: normalized, bytes: entry.bytes, sha256: entry.sha256 })
  }
  return { ok: true, home: manifest.home, entries }
}

/**
 * Run the ops backup epoch: quiesce-marker validation, the documented tree
 * copy and `backup-manifest.json` (path/bytes/sha256 per file).
 * @param request - io seam, home, output directory and quiesce marker path.
 * @returns the manifest reference and file count, or the typed refusal.
 */
export async function backupOpsEpoch(request: { readonly io: OpsIo; readonly home: string; readonly outDir: string; readonly quiesce: string }): Promise<OpsBackupResult> {
  const marker = await request.io.readText(request.quiesce)
  if (marker === null) return { ok: false, code: 'backup-refused-quiesce', message: 'unreadable quiesce marker' }
  try {
    if ((JSON.parse(marker) as { stopped?: unknown }).stopped !== true) {
      return { ok: false, code: 'backup-refused-quiesce', message: 'writer not stopped' }
    }
  } catch {
    return { ok: false, code: 'backup-refused-quiesce', message: 'unreadable quiesce marker' }
  }
  const home = resolve(request.home)
  const outDir = resolve(request.outDir)
  const files: { path: string; bytes: number; sha256: string }[] = []
  for (const root of OPS_BACKUP_ROOTS) {
    const source = join(home, root)
    for (const rel of await walkFiles(request.io, source)) {
      const file = rel === '' ? source : join(source, rel)
      const text = await request.io.readText(file)
      if (text === null) continue
      files.push({ path: relative(home, file).replace(/\\/g, '/'), bytes: Buffer.byteLength(text, 'utf8'), sha256: sha(text) })
    }
  }
  for (const file of files) await request.io.copy(join(home, file.path), join(outDir, file.path))
  const manifestPath = join(outDir, 'backup-manifest.json')
  const manifest = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    home,
    quiesce: { path: resolve(request.quiesce), sha256: sha(marker) },
    files,
  }
  await request.io.writeText(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  return { ok: true, ref: manifestPath, files: files.length }
}

/**
 * Restore an ops backup into `targetHome`. Same or stronger checks than the
 * operator script it replaces: manifest entry shape, whole-tree size/sha256
 * verification before any write, home relation, path containment and a
 * `.pre-restore` rollback copy for existing targets.
 * @param io - the IO seam the restore writes through.
 * @param manifestPath - the `backup-manifest.json` path.
 * @param targetHome - the home to restore into (never taken from the manifest).
 * @param options - `allowHomeOverride` for an explicit cross-home restore.
 * @returns the restored file count, or the typed refusal.
 */
export async function restoreOpsBackup(io: OpsIo, manifestPath: string, targetHome: string, options: RestoreOpsOptions = {}): Promise<RestoreOpsResult> {
  const raw = await io.readText(manifestPath)
  if (raw === null) return { ok: false, code: 'backup-manifest-missing', message: 'backup manifest is missing: ' + manifestPath }
  const parsed = parseOpsManifest(raw)
  if (!parsed.ok) return parsed
  const base = resolve(dirname(manifestPath))
  const destination = resolve(targetHome)
  const declaredHome = resolve(parsed.home)
  const sameHome = process.platform === 'win32'
    ? declaredHome.toLowerCase() === destination.toLowerCase()
    : declaredHome === destination
  if (!sameHome && options.allowHomeOverride !== true) {
    return {
      ok: false,
      code: 'backup-home-override-required',
      message: `manifest home ${declaredHome} differs from restore target ${destination} — pass allowHomeOverride to restore into another home`,
    }
  }
  const sources: string[] = []
  for (const entry of parsed.entries) {
    const source = resolve(base, entry.path)
    const target = resolve(destination, entry.path)
    if (!within(base, source) || !within(destination, target)) {
      return { ok: false, code: 'backup-path-escape', message: `backup path escapes its root: ${entry.path}` }
    }
    sources.push(source)
  }
  for (const [index, entry] of parsed.entries.entries()) {
    const source = sources[index] as string
    const text = await io.readText(source)
    if (text === null) return { ok: false, code: 'backup-file-missing', message: `backup file is missing: ${entry.path}` }
    const bytes = Buffer.byteLength(text, 'utf8')
    if (bytes !== entry.bytes || sha(text) !== entry.sha256) {
      return { ok: false, code: 'backup-file-mismatch', message: `backup file does not match its manifest: ${entry.path} (bytes ${String(bytes)}/${String(entry.bytes)})` }
    }
  }
  let restored = 0
  try {
    for (const [index, entry] of parsed.entries.entries()) {
      const target = resolve(destination, entry.path)
      if (await io.exists(target)) {
        const previous = target + '.pre-restore'
        if (await io.exists(previous)) await io.remove(previous)
        await io.rename(target, previous)
      }
      await io.copy(sources[index] as string, target)
      restored += 1
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, code: 'backup-restore-failed', message: `${message} (already-renamed targets remain as *.pre-restore for rollback)` }
  }
  return { ok: true, restored }
}
