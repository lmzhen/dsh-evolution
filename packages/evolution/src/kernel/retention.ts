import type { DatabaseSync } from 'node:sqlite'
import { unlinkSync } from 'node:fs'
import { EvolutionError } from '../shared/errors.ts'
import { newTxId } from './ids.ts'
import { parseLogicalPath, symlinkEscapeReason, type HomePaths } from '../shared/paths.ts'
import type { HomeReader } from './read.ts'
import { diskPathFor, readDiskState } from '../shared/materialize.ts'

export interface RetentionPolicy {
  /** Per-skill version units (a tx touching any path of the skill counts once; body+support share the cap). */
  skillVersionKeep?: number
  txOpRetentionDays?: number
  eventRetentionDays?: number
  artifactRetentionDays?: number
  contentGraceDays?: number
  proposalRetentionDays?: number
  runRetentionDays?: number
  txRetentionDays?: number
  tombstoneRetentionDays?: number
  archiveRetention?: 'report' | 'prune'
  /** Archive retention window (old ARCHIVE_RETENTION_DAYS=365); report counts candidates, prune deletes them. */
  archiveRetentionDays?: number
}

export interface GcReport {
  rev: number
  txId: string | null
  prunedSkillUnits: number
  deletedTxOp: number
  deletedEvents: number
  deletedArtifacts: number
  deletedProposals: number
  deletedRuns: number
  deletedTx: number
  deletedTombstones: number
  deletedArchivePaths: number
  archiveExpired: number
  wouldDeleteArchive: number
  archiveKept: number
  deletedContent: number
}

export interface GcEnv {
  db: DatabaseSync
  reader: HomeReader
  paths: HomePaths
  now: () => number
  notify: (rev: number, txId: string, cls: 'A' | 'B', kind: string) => void
}

const DAY = 24 * 60 * 60 * 1000

export const DEFAULT_RETENTION: Required<RetentionPolicy> = {
  skillVersionKeep: 20,
  txOpRetentionDays: 90,
  eventRetentionDays: 90,
  artifactRetentionDays: 90,
  contentGraceDays: 7,
  proposalRetentionDays: 90,
  runRetentionDays: 90,
  txRetentionDays: 90,
  tombstoneRetentionDays: 30,
  archiveRetention: 'report',
  archiveRetentionDays: 365,
}

function currentRev(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM meta WHERE key='revision'").get() as { value?: string } | undefined
  const n = Number(row?.value ?? 0)
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
}

function setRev(db: DatabaseSync, rev: number): void {
  db.prepare("INSERT INTO meta(key,value) VALUES('revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(rev))
}

function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&')
}

function artifactReferenced(db: DatabaseSync, id: string): boolean {
  const prop = db.prepare('SELECT 1 AS x FROM proposal WHERE report_artifact_id = ? LIMIT 1').get(id)
  if (prop) return true
  const p1 = `%${likeEscape(`"artifactId":"${id}"`)}%`
  const p2 = `%${likeEscape(`"reportId":"${id}"`)}%`
  const ev = db.prepare("SELECT 1 AS x FROM event WHERE payload_json LIKE ? ESCAPE '\\' OR payload_json LIKE ? ESCAPE '\\' LIMIT 1").get(p1, p2)
  return !!ev
}

function skillOfPath(path: string): string | null {
  try {
    const parsed = parseLogicalPath(path)
    // Markers do not consume skillVersionKeep units (DCR-G1b-06); their tx_ops use txOpRetentionDays.
    if (parsed.kind === 'skill' || parsed.kind === 'support') return parsed.skillId ?? null
    return null
  } catch {
    return null
  }
}

/**
 * GC (22 §5 / 24 B14): run under HomeLock after healDirty; never touches dirty rows; FK-restrict order;
 * requires no remaining dirty rows (caller heals first and surfaces HOME_DIRTY_UNRESOLVED).
 */
export function runGc(env: GcEnv, input: RetentionPolicy = {}): GcReport {
  const p: Required<RetentionPolicy> = { ...DEFAULT_RETENTION, ...stripUndefined(input) }
  if (p.skillVersionKeep < 1) throw new EvolutionError('PLAN_INVALID', { reason: 'skillVersionKeep', value: p.skillVersionKeep })
  if (p.contentGraceDays < 0 || p.txOpRetentionDays < 0 || p.eventRetentionDays < 0) throw new EvolutionError('PLAN_INVALID', { reason: 'retention-negative' })
  const db = env.db
  if ((db.prepare('SELECT COUNT(*) AS n FROM dirty').get() as { n?: number } | undefined)?.n) {
    throw new EvolutionError('HOME_DIRTY_UNRESOLVED', { reason: 'gc-dirty' })
  }
  const now = env.now()
  // Artifacts referenced by a retained event must outlive that event's retention window.
  const artifactDays = Math.max(p.artifactRetentionDays, p.eventRetentionDays + 1)
  const artifactCutoff = now - artifactDays * DAY
  const eventCutoff = now - p.eventRetentionDays * DAY
  const txOpCutoff = now - p.txOpRetentionDays * DAY
  const contentCutoff = now - p.contentGraceDays * DAY
  const proposalCutoff = now - p.proposalRetentionDays * DAY
  const runCutoff = now - p.runRetentionDays * DAY
  const txCutoff = now - Math.max(p.txRetentionDays, p.txOpRetentionDays, p.eventRetentionDays, p.runRetentionDays) * DAY
  const tombstoneCutoff = now - p.tombstoneRetentionDays * DAY
  const archiveCutoff = now - p.archiveRetentionDays * DAY

  const report: GcReport = {
    rev: currentRev(db), txId: null, prunedSkillUnits: 0, deletedTxOp: 0, deletedEvents: 0, deletedArtifacts: 0,
    deletedProposals: 0, deletedRuns: 0, deletedTx: 0, deletedTombstones: 0, deletedArchivePaths: 0, archiveExpired: 0, wouldDeleteArchive: 0, archiveKept: 0, deletedContent: 0,
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRev(db) + 1
    const txId = newTxId(now)
    report.rev = rev
    report.txId = txId
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', 'gc', 'system', null, now, rev - 1, rev, null,
    )

    // 1. old terminal proposals (plan_json already cleared at terminal; pending never deleted)
    const delProposal = db.prepare("DELETE FROM proposal WHERE status <> 'pending' AND created_at < ?").run(proposalCutoff) as { changes?: number | bigint }
    report.deletedProposals = Number(delProposal.changes ?? 0)

    // 2. old terminal runs not referenced by any pending proposal
    const delRun = db.prepare(
      "DELETE FROM run WHERE status <> 'running' AND updated_at < ? AND NOT EXISTS (SELECT 1 FROM proposal p WHERE p.run_id = run.run_id AND p.status='pending')",
    ).run(runCutoff) as { changes?: number | bigint }
    report.deletedRuns = Number(delRun.changes ?? 0)

    // 3. old events (before artifacts, so retained-event reference checks see only retained events)
    const delEvent = db.prepare('DELETE FROM event WHERE at < ?').run(eventCutoff) as { changes?: number | bigint }
    report.deletedEvents = Number(delEvent.changes ?? 0)

    // 4. old artifacts, skipping any still referenced by a proposal or retained event
    const candidates = db.prepare('SELECT id FROM artifact WHERE created_at < ?').all(artifactCutoff) as Array<{ id: string }>
    const delArtifact = db.prepare('DELETE FROM artifact WHERE id = ?')
    for (const c of candidates) {
      if (artifactReferenced(db, c.id)) continue
      const r = delArtifact.run(c.id) as { changes?: number | bigint }
      report.deletedArtifacts += Number(r.changes ?? 0)
    }

    // 5. tx_op retention: per-skill version units (skillVersionKeep) + old non-skill ops; archive prune.
    const archiveCandidates = db.prepare(
      "SELECT p.path FROM path p WHERE p.kind='archive' AND (p.updated_tx IS NULL OR p.updated_tx IN (SELECT tx_id FROM tx WHERE at < ?))",
    ).all(archiveCutoff) as Array<{ path: string }>
    report.archiveExpired = archiveCandidates.length
    report.wouldDeleteArchive = Number((db.prepare(
      "SELECT COUNT(*) AS n FROM path p WHERE p.kind='archive' AND (p.updated_tx IS NULL OR p.updated_tx IN (SELECT tx_id FROM tx WHERE at < ?)) AND NOT EXISTS (SELECT 1 FROM dirty d WHERE d.path=p.path)",
    ).get(archiveCutoff) as { n?: number } | undefined)?.n ?? 0)
    const allA = db.prepare('SELECT tx_id, rev, at FROM tx WHERE "class"=\'A\' ORDER BY rev DESC').all() as Array<{ tx_id: string; rev: number; at: number }>
    const atByTx = new Map<string, number>()
    for (const t of allA) atByTx.set(t.tx_id, t.at)
    const ops = db.prepare('SELECT tx_id, seq, path FROM tx_op ORDER BY tx_id, seq').all() as Array<{ tx_id: string; seq: number; path: string }>
    const skillUnits = new Map<string, Map<string, Array<{ tx_id: string; seq: number; path: string }>>>()
    const nonSkillOld: Array<{ tx_id: string; seq: number }> = []
    const archiveOld: Array<{ tx_id: string; seq: number }> = []
    for (const op of ops) {
      const skill = skillOfPath(op.path)
      const at = atByTx.get(op.tx_id)
      let kind: string | null = null
      try {
        kind = parseLogicalPath(op.path).kind
      } catch {
        kind = null
      }
      if (skill) {
        let perTx = skillUnits.get(skill)
        if (!perTx) {
          perTx = new Map()
          skillUnits.set(skill, perTx)
        }
        const list = perTx.get(op.tx_id) ?? []
        list.push(op)
        perTx.set(op.tx_id, list)
      } else if (kind === 'archive') {
        if (p.archiveRetention === 'prune' && at !== undefined && at < archiveCutoff) archiveOld.push({ tx_id: op.tx_id, seq: op.seq })
      } else if (at !== undefined && at < txOpCutoff) {
        nonSkillOld.push({ tx_id: op.tx_id, seq: op.seq })
      }
    }
    const delOp = db.prepare('DELETE FROM tx_op WHERE tx_id = ? AND seq = ?')
    for (const [skill, perTx] of skillUnits) {
      const units = [...perTx.entries()].sort((a, b) => {
        const ra = allA.find((t) => t.tx_id === a[0])?.rev ?? 0
        const rb = allA.find((t) => t.tx_id === b[0])?.rev ?? 0
        return rb - ra
      })
      const oldUnits = units.slice(p.skillVersionKeep)
      for (const [, list] of oldUnits) {
        report.prunedSkillUnits++
        for (const op of list) {
          const r = delOp.run(op.tx_id, op.seq) as { changes?: number | bigint }
          report.deletedTxOp += Number(r.changes ?? 0)
        }
        void skill
      }
    }
    for (const op of [...nonSkillOld, ...archiveOld]) {
      const r = delOp.run(op.tx_id, op.seq) as { changes?: number | bigint }
      report.deletedTxOp += Number(r.changes ?? 0)
    }

    // 6. old tombstones with no retained tx_op/dirty reference
    const delTomb = db.prepare(
      "DELETE FROM path WHERE deleted=1 AND NOT EXISTS (SELECT 1 FROM tx_op o WHERE o.path=path.path) AND NOT EXISTS (SELECT 1 FROM dirty d WHERE d.path=path.path) AND (updated_tx IS NULL OR updated_tx IN (SELECT tx_id FROM tx WHERE at < ?))",
    ).run(tombstoneCutoff) as { changes?: number | bigint }
    report.deletedTombstones = Number(delTomb.changes ?? 0)

    // 7. archive prune (archiveRetention=prune): remove old archive path rows with no dirty/tx_op references
    if (p.archiveRetention === 'prune') {
      const candidates = db.prepare(
        "SELECT p.path, p.content_hash, p.materialized_hash FROM path p WHERE p.kind='archive' AND NOT EXISTS (SELECT 1 FROM dirty d WHERE d.path=p.path) AND NOT EXISTS (SELECT 1 FROM tx_op o WHERE o.path=p.path) AND (p.updated_tx IS NULL OR p.updated_tx IN (SELECT tx_id FROM tx WHERE at < ?))",
      ).all(archiveCutoff) as Array<{ path: string; content_hash: string | null; materialized_hash: string | null }>
      const removable: string[] = []
      for (const c of candidates) {
        // Never follow a symlinked archive directory out of home, even when disk content matches DB.
        if (symlinkEscapeReason(env.paths, c.path) !== null) { report.archiveKept++; continue }
        const disk = readDiskState(diskPathFor(env.paths, c.path))
        // Never delete externally edited archive bytes: only missing or known DB/materialized content is prunable.
        if (disk.tooLarge || disk.type === 'dir' || disk.type === 'symlink' || disk.type === 'unreadable') { report.archiveKept++; continue }
        if (disk.type === 'file' && disk.hash !== null && disk.hash !== c.content_hash && disk.hash !== c.materialized_hash) { report.archiveKept++; continue }
        try {
          unlinkSync(diskPathFor(env.paths, c.path))
          removable.push(c.path)
        } catch (e) {
          if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') removable.push(c.path)
          else report.archiveKept++
          // unlink failure: keep the DB row so materialized archive and DB stay consistent (retry next GC).
        }
      }
      const delArchive = db.prepare('DELETE FROM path WHERE path = ?')
      for (const logical of removable) report.deletedArchivePaths += Number((delArchive.run(logical) as { changes?: number | bigint }).changes ?? 0)
    }

    // 8. old tx rows with no remaining child rows (tx_op/event/dirty are RESTRICT; optional refs SET NULL)
    const delTx = db.prepare(
      'DELETE FROM tx WHERE at < ? AND NOT EXISTS (SELECT 1 FROM tx_op o WHERE o.tx_id=tx.tx_id) AND NOT EXISTS (SELECT 1 FROM event e WHERE e.tx_id=tx.tx_id) AND NOT EXISTS (SELECT 1 FROM dirty d WHERE d.tx_id=tx.tx_id) AND NOT EXISTS (SELECT 1 FROM tx u WHERE u.undo_of=tx.tx_id)',
    ).run(txCutoff) as { changes?: number | bigint }
    report.deletedTx = Number(delTx.changes ?? 0)

    // 9. unreferenced old content (path/tx_op/artifact/dirty are RESTRICT)
    const delContent = db.prepare(
      'DELETE FROM content WHERE created_at < ? AND NOT EXISTS (SELECT 1 FROM path p WHERE p.content_hash=content.hash) AND NOT EXISTS (SELECT 1 FROM tx_op o WHERE o.before_hash=content.hash OR o.after_hash=content.hash) AND NOT EXISTS (SELECT 1 FROM artifact a WHERE a.content_hash=content.hash) AND NOT EXISTS (SELECT 1 FROM dirty d WHERE d.before_hash=content.hash OR d.after_hash=content.hash)',
    ).run(contentCutoff) as { changes?: number | bigint }
    report.deletedContent = Number(delContent.changes ?? 0)

    // 10. foreign_key_check must be clean before commit; otherwise rollback (no partial GC).
    const fk = db.prepare('PRAGMA foreign_key_check').all()
    if (fk.length > 0) throw new EvolutionError('HOME_DB_CORRUPT', { reason: 'gc-fk', rows: fk.slice(0, 5) })
    db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify(report), txId)
    setRev(db, rev)
    db.exec('COMMIT')
    env.notify(rev, txId, 'B', 'gc')
    return report
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw e
  }
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  const out: Partial<T> = {}
  for (const [k, v] of Object.entries(value)) if (v !== undefined) (out as Record<string, unknown>)[k] = v
  return out
}
