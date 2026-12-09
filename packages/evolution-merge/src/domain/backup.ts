/**
 * SYS-G8-BACKUP: the ONE backup-epoch facade.
 *
 * Three backup epochs exist and keep their format-specific branches:
 * - `v2`     — v2→v3 migration gate: the read-only copy of merge-state.json
 *              (`merge-state.v2.bak.json`, 0444). Caller passes the exact source text.
 * - `pre-1b` — v3→v4 migration gate: the full pre-1b snapshot (manifest + sha +
 *              read-only copies) implemented by `createPre1bBackup`.
 * - `ops`    — operator backup/restore: delegated to `domain/ops-backup.ts`, the
 *              cordis-free engine the operator scripts load directly.
 *
 * The operator scripts (`scripts/merge-backup.mjs`, `scripts/merge-restore.mjs`)
 * are THIN CALLERS of the ops engine: they parse arguments, map exit codes and
 * print the result; they walk, hash, copy and restore nothing themselves. The
 * boundary guard (`tests/gates/backup-boundary.spec.ts`) rejects any copy/restore
 * logic outside the allowlist and any wrapper that grows one.
 *
 * Every byte goes through the injected IO seam (`ctx.evolutionIo`); the only raw
 * fs call left is the read-only bit of a backup copy, owned by
 * `chmodReadOnly` in `pre-1b-backup.ts`.
 */
import { transactIo, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { v2BackupPath } from './state-bootstrap.ts'
import { chmodReadOnly, createPre1bBackup } from './pre-1b-backup.ts'
import { backupOpsEpoch, restoreOpsBackup } from './ops-backup.ts'

export { restoreOpsBackup }
export type { RestoreOpsOptions, RestoreOpsResult, OpsIo } from './ops-backup.ts'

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
      const result = await backupOpsEpoch({ io: request.io, home: request.home, outDir: request.outDir, quiesce: request.quiesce })
      if (!result.ok) return { ok: false, kind: 'ops', code: result.code, message: result.message }
      return { ok: true, kind: 'ops', ref: result.ref, files: result.files }
    }
    default: {
      const unreachable: never = request
      void unreachable
      return { ok: false, kind: 'v2', code: 'backup-unknown-epoch', message: 'unknown backup epoch' }
    }
  }
}
