/**
 * SYS-G8-BACKUP: the ONE backup-epoch facade.
 *
 * Three backup epochs exist and keep their format-specific branches, but every
 * entry point goes through this facade:
 * - `v2`     — v2→v3 migration gate: the read-only copy of merge-state.json
 *              (`merge-state.v2.bak.json`, 0444). Caller passes the exact source text.
 * - `pre-1b` — v3→v4 migration gate: the full pre-1b snapshot (manifest + sha +
 *              read-only copies) implemented by `createPre1bBackup`.
 * - `ops`    — operator backup: quiesce-marker validation + the documented file
 *              tree copy + `backup-manifest.json` (and its restore).
 *
 * Every byte goes through the injected IO seam (`ctx.evolutionIo`); the only raw
 * fs call left is the read-only bit of a backup copy, owned by
 * `chmodReadOnly` in `pre-1b-backup.ts`. The boundary guard
 * (`tests/gates/backup-boundary.spec.ts`) rejects a backup write/restore outside
 * this file's allowlist (scripts stay thin wrappers).
 */
import { createHash } from 'node:crypto'
import { dirname, join, relative } from 'node:path'
import { transactIo, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { v2BackupPath } from './state-bootstrap.ts'
import { chmodReadOnly, createPre1bBackup, walkBackupFiles } from './pre-1b-backup.ts'

export type BackupEpochKind = 'v2' | 'pre-1b' | 'ops'

export type BackupEpochResult =
  | { readonly ok: true; readonly kind: BackupEpochKind; readonly ref: string; readonly id?: string }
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
      const files: { path: string; bytes: number; sha256: string }[] = []
      for (const root of OPS_BACKUP_ROOTS) {
        const source = join(request.home, root)
        for (const rel of await walkBackupFiles(request.io, source)) {
          const file = rel === '' ? source : join(source, rel)
          const text = await request.io.readText(file)
          if (text === null) continue
          files.push({ path: relative(request.home, file).replace(/\\/g, '/'), bytes: Buffer.byteLength(text, 'utf8'), sha256: sha(text) })
        }
      }
      for (const file of files) await request.io.copy(join(request.home, file.path), join(request.outDir, file.path))
      const manifestPath = join(request.outDir, 'backup-manifest.json')
      const manifest = {
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        home: request.home,
        quiesce: { path: request.quiesce, sha256: sha(marker) },
        files,
      }
      await request.io.writeText(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
      return { ok: true, kind: 'ops', ref: manifestPath }
    }
    default: {
      const unreachable: never = request
      void unreachable
      return { ok: false, kind: 'v2', code: 'backup-unknown-epoch', message: 'unknown backup epoch' }
    }
  }
}

/**
 * Restore an ops backup directory into its recorded home (the restore half of
 * the ops quiesce/restore story).
 * @param io - the IO seam the restore writes through.
 * @param manifestPath - the `backup-manifest.json` path.
 * @returns ok, or a typed refusal when the manifest is unreadable.
 */
export async function restoreOpsBackup(io: EvolutionIoLike, manifestPath: string): Promise<{ readonly ok: true; readonly restored: number } | { readonly ok: false; readonly code: string; readonly message: string }> {
  const raw = await io.readText(manifestPath)
  if (raw === null) return { ok: false, code: 'backup-manifest-missing', message: 'backup manifest is missing' }
  let manifest: { home?: unknown; files?: unknown }
  try {
    manifest = JSON.parse(raw) as { home?: unknown; files?: unknown }
  } catch {
    return { ok: false, code: 'backup-manifest-invalid', message: 'backup manifest is not JSON' }
  }
  if (typeof manifest.home !== 'string' || !Array.isArray(manifest.files)) {
    return { ok: false, code: 'backup-manifest-invalid', message: 'backup manifest has an unexpected shape' }
  }
  const base = dirname(manifestPath)
  let restored = 0
  for (const entry of manifest.files as Array<{ path?: unknown }>) {
    if (typeof entry.path !== 'string') continue
    await io.copy(join(base, entry.path), join(manifest.home, entry.path))
    restored += 1
  }
  return { ok: true, restored }
}
