/**
 * SYS-G8-BACKUP: the ONE backup-epoch facade.
 *
 * Three backup epochs exist and keep their format-specific branches, but every
 * entry point goes through this facade:
 * - `v2`     — v2→v3 migration gate: the read-only copy of merge-state.json
 *              (`merge-state.v2.bak.json`, 0444). Caller passes the exact source text.
 * - `pre-1b` — v3→v4 migration gate: the full pre-1b snapshot (manifest + sha +
 *              read-only copies) implemented by `createPre1bBackup`.
 * - `ops`    — operator backup: quiesce-marker validation, the documented file
 *              tree copy + `backup-manifest.json`, and its restore. The operator
 *              scripts (`scripts/merge-backup.mjs`, `scripts/merge-restore.mjs`)
 *              are THIN CALLERS of this file: they parse arguments, map exit
 *              codes and print the result; they walk, hash, copy and restore
 *              nothing themselves. The boundary guard
 *              (`tests/gates/backup-boundary.spec.ts`) rejects any copy/restore
 *              logic outside this file's allowlist and any wrapper that grows one.
 *
 * Every byte goes through the injected IO seam (`ctx.evolutionIo`); the only raw
 * fs call left is the read-only bit of a backup copy, owned by
 * `chmodReadOnly` in `pre-1b-backup.ts`.
 */
import { createHash } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { transactIo, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { v2BackupPath } from './state-bootstrap.ts'
import { chmodReadOnly, createPre1bBackup, walkBackupFiles } from './pre-1b-backup.ts'

export type BackupEpochKind = 'v2' | 'pre-1b' | 'ops'

export type BackupEpochResult =
  | { readonly ok: true; readonly kind: BackupEpochKind; readonly ref: string; readonly id?: string; readonly files?: number }
  | { readonly ok: false; readonly kind: BackupEpochKind; readonly code: string; readonly message: string }

export type BackupEpochRequest =
  | { readonly kind: 'v2'; readonly io: EvolutionIoLike; readonly home: string; readonly stateText: string }
  | { readonly kind: 'pre-1b'; readonly io: EvolutionIoLike; readonly home: string; readonly at?: string }
  | {
    readonly kind: 'ops'
    readonly io: EvolutionIoLike
    readonly home: string
    readonly outDir: string
    readonly quiesce: string
  }

/** The ops epoch's documented copy roots (one list; scripts render it, never redefine). */
export const OPS_BACKUP_ROOTS: readonly string[] = [
  'merge/merge-state.json', 'runs.json', 'merge/receipts', 'merge/journals', 'merge/runs', 'merge/snapshots',
]

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

/** One validated `backup-manifest.json` file entry. */
interface OpsManifestEntry {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
}

/** Options for `restoreOpsBackup`. */
export interface RestoreOpsOptions {
  /**
   * Allow restoring into a home other than the one the manifest records. The
   * operator CLI's `--home` is such an explicit override; an in-process caller
   * must pass this flag consciously because writing a backup from home A into
   * home B is a destructive, easily-mistyped operation.
   */
  readonly allowHomeOverride?: boolean
}

export type RestoreOpsResult =
  | { readonly ok: true; readonly restored: number }
  | { readonly ok: false; readonly code: string; readonly message: string }

/** True when `candidate` is a strict descendant of `root` (relative does not escape). */
function within(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

/**
 * Parse one ops manifest. Every entry must carry `path`/`bytes`/`sha256` and the
 * path must be a plain relative path (no drive, no absolute, no `.`/`..`/empty
 * segment); the containment check against the manifest directory and the
 * restore destination runs in `restoreOpsBackup` because it needs both roots.
 * @param raw - the manifest text.
 * @returns the validated manifest, or a refusal.
 */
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
 * Run one backup epoch through the facade.
 * @param request - the epoch and its inputs.
 * @returns the backup reference, or the typed refusal.
 */
export async function backupEpoch(request: BackupEpochRequest): Promise<BackupEpochResult> {
  switch (request.kind) {
    case 'v2': {
      const backup = v2BackupPath(request.home)
      const existing = await request.io.readText(backup)
      if (existing !== null && existing !== request.stateText) {
        return { ok: false, kind: 'v2', code: 'merge-state-migration-blocked', message: 'v2 backup exists with different bytes' }
      }
      if (existing === null) await transactIo(request.io, backup, () => request.stateText)
      try {
        await chmodReadOnly(backup)
      } catch {
        return { ok: false, kind: 'v2', code: 'merge-state-migration-blocked', message: 'v2 backup is not read-only' }
      }
      return { ok: true, kind: 'v2', ref: backup }
    }
    case 'pre-1b': {
      const backup = await createPre1bBackup(request.io, request.home, request.at)
      if (!backup.ok) return { ok: false, kind: 'pre-1b', code: backup.code, message: backup.message }
      return { ok: true, kind: 'pre-1b', ref: backup.path, id: backup.id }
    }
    case 'ops': {
      const marker = await request.io.readText(request.quiesce)
      if (marker === null) return { ok: false, kind: 'ops', code: 'backup-refused-quiesce', message: 'unreadable quiesce marker' }
      try {
        if ((JSON.parse(marker) as { stopped?: unknown }).stopped !== true) {
          return { ok: false, kind: 'ops', code: 'backup-refused-quiesce', message: 'writer not stopped' }
        }
      } catch {
        return { ok: false, kind: 'ops', code: 'backup-refused-quiesce', message: 'unreadable quiesce marker' }
      }
      const home = resolve(request.home)
      const outDir = resolve(request.outDir)
      const files: { path: string; bytes: number; sha256: string }[] = []
      for (const root of OPS_BACKUP_ROOTS) {
        const source = join(home, root)
        for (const rel of await walkBackupFiles(request.io, source)) {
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
      return { ok: true, kind: 'ops', ref: manifestPath, files: files.length }
    }
    default: {
      const unreachable: never = request
      void unreachable
      return { ok: false, kind: 'v2', code: 'backup-unknown-epoch', message: 'unknown backup epoch' }
    }
  }
}

/**
 * Restore an ops backup into `targetHome` (the restore half of the ops
 * quiesce/restore story).
 *
 * Same or stronger checks than the operator script it replaces:
 * - every manifest entry must carry `path`/`bytes`/`sha256`;
 * - every backup file must exist and match its recorded byte size and sha256
 *   (validated for the WHOLE manifest before anything is written);
 * - `targetHome` must be the manifest's recorded home, or the caller must pass
 *   `allowHomeOverride` (the CLI's `--home` is the explicit override);
 * - every entry path is a plain relative path contained by both the backup
 *   directory and `targetHome`;
 * - an existing target is renamed to `<target>.pre-restore` before the copy, so
 *   the restore can be rolled back file by file.
 * @param io - the IO seam the restore writes through.
 * @param manifestPath - the `backup-manifest.json` path.
 * @param targetHome - the home to restore into (never taken from the manifest).
 * @param options - `allowHomeOverride` for an explicit cross-home restore.
 * @returns the restored file count, or the typed refusal.
 */
export async function restoreOpsBackup(
  io: EvolutionIoLike,
  manifestPath: string,
  targetHome: string,
  options: RestoreOpsOptions = {},
): Promise<RestoreOpsResult> {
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
  // Validation pass: a tampered/incomplete backup refuses BEFORE the home is touched.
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
