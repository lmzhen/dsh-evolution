import { prepareContent } from '../shared/content.ts'
import { dirname } from 'node:path'
import { LIMITS } from '../shared/limits.ts'
import { EvolutionError, warning, type Warning } from '../shared/errors.ts'
import { newTxId } from './ids.ts'
import { cleanupInternalInDir, materializeDirtyRow, type MaterializeOutcome } from '../shared/materialize.ts'
import { materializeTarget } from '../shared/paths.ts'
import type { Actor, EventDraft, FileChange, TxPlan, TxReceipt } from './plan.ts'
import { HomeReader } from './read.ts'
import {
  currentRevision,
  dirtyRowInTx,
  insertContentInTx,
  insertEventInTx,
  listDirtyInTx,
  readContentInTx,
  readPathInTx,
  setRevision,
  touchedPaths,
  warningForOutcome,
  type KernelRuntime,
} from './store.ts'
import type { PlanPhase } from './home.ts'
import type { HealReport } from './home.ts'

export function contentReaderFor(rt: KernelRuntime): (hash: string) => { text: string | null; bytes: Uint8Array | null } | null {
  return (hash: string) => {
    const c = readContentInTx(rt.db, hash)
    return c ? { text: c.text, bytes: c.bytes } : null
  }
}

/** Heal all dirty rows and finalize path/materialized state in one B tx. Caller holds HomeLock. */
export function healDirty(rt: KernelRuntime): HealReport {
  const db = rt.db
  const dirty = listDirtyInTx(db)
  if (dirty.length === 0) {
    for (const p of rt.reader.listPaths({ includeDeleted: true })) cleanupInternalInDir(dirname(materializeTarget(rt.paths, p.path)))
    return { resolved: 0, conflicts: [], failed: [], pendingPaths: [], rev: currentRevision(db) }
  }
  const ctx = { paths: rt.paths, readContent: contentReaderFor(rt) }
  const outcomes = dirty.map((row) => materializeDirtyRow(ctx, row))
  for (const o of outcomes) cleanupInternalInDir(dirname(materializeTarget(rt.paths, o.path)))
  const now = rt.now()
  let rev = currentRevision(db)
  const conflicts: string[] = []
  const failed: string[] = []
  db.exec('BEGIN IMMEDIATE')
  try {
    rev = currentRevision(db) + 1
    const txId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', 'materialize.heal', 'system', null, now, rev - 1, rev, null,
    )
    for (const o of outcomes) {
      if (o.result === 'success') {
        if (o.op === 'write') db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(o.diskHash, o.stat?.size ?? null, o.stat?.mtimeMs ?? null, o.path)
        else db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)
        db.prepare('DELETE FROM dirty WHERE path=?').run(o.path)
      } else if (o.result === 'conflict') {
        db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)
        db.prepare('DELETE FROM dirty WHERE path=?').run(o.path)
        conflicts.push(o.path)
        const row = dirty.find((d) => d.path === o.path)
        insertEventInTx(db, txId, { type: 'system' }, now, {
          type: 'conflict',
          payload: { source: 'materialize', path: o.path, op: o.op, beforeHash: row?.beforeHash ?? null, afterHash: row?.afterHash ?? null, diskHash: o.diskHash, txId: row?.txId ?? null },
        })
      } else {
        failed.push(o.path)
      }
    }
    db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify({ resolved: dirty.length - conflicts.length - failed.length, conflicts, failed }), txId)
    setRevision(db, rev)
    db.exec('COMMIT')
    rt.notify(rev, txId, 'B', 'materialize.heal')
  } catch {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    return { resolved: 0, conflicts: [], failed: dirty.map((d) => d.path), pendingPaths: dirty.map((d) => d.path), rev: currentRevision(db) }
  }
  return { resolved: dirty.length - conflicts.length - failed.length, conflicts, failed, pendingPaths: listDirtyInTx(db).map((d) => d.path), rev }
}

export function assertNoTouchedDirty(rt: KernelRuntime, touched: string[]): void {
  const pending: string[] = []
  for (const p of touched) if (dirtyRowInTx(rt.db, p)) pending.push(p)
  if (pending.length > 0) throw new EvolutionError('HOME_DIRTY_UNRESOLVED', { paths: pending })
}

function finalizeDirty(rt: KernelRuntime, txId: string, actor: Actor): { finalizeTxId?: string; rev: number; warnings: Warning[]; materialized: 'done' | 'partial' } {
  const db = rt.db
  const dirty = listDirtyInTx(db, txId)
  const warnings: Warning[] = []
  if (dirty.length === 0) return { rev: currentRevision(db), warnings, materialized: 'done' }
  const ctx = { paths: rt.paths, readContent: contentReaderFor(rt) }
  const outcomes: MaterializeOutcome[] = []
  for (const row of dirty) {
    const o = materializeDirtyRow(ctx, row)
    outcomes.push(o)
    const w = warningForOutcome(o)
    if (w) warnings.push(w)
    rt.fault?.('materialize.after-row', { path: row.path, result: o.result })
  }
  for (const o of outcomes) cleanupInternalInDir(dirname(materializeTarget(rt.paths, o.path)))
  const now = rt.now()
  let finalizeTxId: string | undefined
  let rev = currentRevision(db)
  db.exec('BEGIN IMMEDIATE')
  try {
    rev = currentRevision(db) + 1
    finalizeTxId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
      finalizeTxId, 'B', 'materialize.finalize', actor.type, actor.id ?? null, now, rev - 1, rev, null,
    )
    const conflicts: Array<{ path: string; op: string; beforeHash: string | null; afterHash: string | null; diskHash: string | null }> = []
    for (const o of outcomes) {
      if (o.result === 'success') {
        if (o.op === 'write') db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(o.diskHash, o.stat?.size ?? null, o.stat?.mtimeMs ?? null, o.path)
        else db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)
        db.prepare('DELETE FROM dirty WHERE path=? AND tx_id=?').run(o.path, txId)
      } else if (o.result === 'conflict') {
        db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)
        db.prepare('DELETE FROM dirty WHERE path=? AND tx_id=?').run(o.path, txId)
        const d = dirty.find((x) => x.path === o.path)
        conflicts.push({ path: o.path, op: o.op, beforeHash: d?.beforeHash ?? null, afterHash: d?.afterHash ?? null, diskHash: o.diskHash })
      }
    }
    for (const c of conflicts) {
      insertEventInTx(db, finalizeTxId, actor, now, {
        type: 'conflict',
        payload: { source: 'materialize', path: c.path, op: c.op, beforeHash: c.beforeHash, afterHash: c.afterHash, diskHash: c.diskHash, txId },
      })
    }
    db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(
      JSON.stringify({ sourceTxId: txId, conflicts: conflicts.length, failed: outcomes.filter((o) => o.result === 'failed').length }),
      finalizeTxId,
    )
    setRevision(db, rev)
    rt.fault?.('finalize.before-commit', { finalizeTxId, txId })
    db.exec('COMMIT')
    rt.notify(rev, finalizeTxId, 'B', 'materialize.finalize')
  } catch {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    warnings.push(warning('MATERIALIZE_PENDING', { reason: 'finalize-failed', txId }))
    return { rev: currentRevision(db), warnings, materialized: 'partial' }
  }
  return { finalizeTxId, rev, warnings, materialized: outcomes.some((o) => o.result !== 'success') ? 'partial' : 'done' }
}

export interface ApplyCoreOptions {
  phase: PlanPhase
  proposalId: string | null
  runId: string | null
  decideActor?: Actor
  decideNow?: number
}

/** Core A transaction + finalize. Caller holds HomeLock; plan shape/entry checks already done. */
export function applyCore(rt: KernelRuntime, plan: TxPlan, opts: ApplyCoreOptions): TxReceipt {
  const db = rt.db
  const now = opts.decideNow ?? rt.now()
  const actor = opts.decideActor ?? plan.actor
  const handler = rt.handlers.get(plan.kind)
  if (!handler) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: plan.kind })
  const events: EventDraft[] = [...plan.events]
  if (opts.proposalId) {
    if (events.length >= LIMITS.maxEventsPerTx) throw new EvolutionError('EVENT_INVALID', { reason: 'too-many-events' })
    events.push({ type: 'proposal.applied', payload: { proposalId: opts.proposalId, txId: '' } })
  }
  let txId = ''
  let rev = 0
  const files: FileChange[] = []
  db.exec('BEGIN IMMEDIATE')
  try {
    const reader = new HomeReader(db)
    const baseRev = currentRevision(db)
    handler.validate(plan, { reader, now, evidence: rt.evidence, phase: opts.phase }, opts.phase)

    if (opts.proposalId) {
      const p = reader.getProposal(opts.proposalId)
      if (!p) throw new EvolutionError('PROPOSAL_NOT_FOUND', { proposalId: opts.proposalId })
      if (p.status !== 'pending') throw new EvolutionError('PROPOSAL_NOT_PENDING', { proposalId: opts.proposalId, status: p.status })
      if (!p.applicable || !p.plan) throw new EvolutionError('PLAN_NOT_APPLICABLE', { proposalId: opts.proposalId })
      if (opts.runId !== null && !reader.getRun(opts.runId)) throw new EvolutionError('RUN_NOT_FOUND', { runId: opts.runId })
    } else if (opts.runId !== null) {
      const run = reader.getRun(opts.runId)
      if (!run) throw new EvolutionError('RUN_NOT_FOUND', { runId: opts.runId })
      if (run.status !== 'running') throw new EvolutionError('RUN_NOT_ACTIVE', { runId: opts.runId, status: run.status })
    }

    rev = baseRev + 1
    txId = newTxId(now)
    db.prepare(
      'INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id, run_id, undo_of) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    ).run(
      txId, 'A', plan.kind, actor.type, actor.id ?? null, now, plan.baseRevision, rev, null,
      opts.proposalId, opts.runId, plan.kind === 'undo' && typeof plan.meta?.undoOf === 'string' ? plan.meta.undoOf : null,
    )

    for (const op of plan.ops) {
      const current = readPathInTx(db, op.path)
      const currentHash = current && !current.deleted ? current.contentHash : null
      if (currentHash !== op.expectedBefore) throw new EvolutionError('STALE', { path: op.path, expected: op.expectedBefore, actual: currentHash })
      const beforeMode = current?.mode ?? null
      if (op.op === 'write') {
        const prepared = prepareContent({
          kind: op.content.kind,
          ...(op.content.text !== undefined ? { text: op.content.text } : {}),
          ...(op.content.bytesBase64 !== undefined ? { bytesBase64: op.content.bytesBase64 } : {}),
          hash: op.content.hash,
        })
        insertContentInTx(db, prepared.hash, prepared.kind, prepared.text, prepared.bytes, prepared.size, now)
        const mode = op.mode ?? (op.content as { mode?: number }).mode ?? current?.mode ?? 0o644
        if (current) {
          if (current.deleted) {
            db.prepare('UPDATE path SET kind=?, skill_id=?, content_hash=?, materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL, mode=?, deleted=0, updated_tx=?, updated_rev=? WHERE path=?').run(
              op.pathKind, op.skillId ?? null, prepared.hash, mode, txId, rev, op.path,
            )
          } else {
            db.prepare('UPDATE path SET kind=?, skill_id=?, content_hash=?, mode=?, deleted=0, updated_tx=?, updated_rev=? WHERE path=?').run(
              op.pathKind, op.skillId ?? null, prepared.hash, mode, txId, rev, op.path,
            )
          }
        } else {
          db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, materialized_hash, disk_size, disk_mtime_ms, mode, deleted, updated_tx, updated_rev) VALUES(?,?,?,?,NULL,NULL,NULL,?,0,?,?)').run(
            op.path, op.pathKind, op.skillId ?? null, prepared.hash, mode, txId, rev,
          )
        }
        db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash, before_mode, after_mode) VALUES(?,?,?,?,?,?,?,?)').run(
          txId, files.length + 1, 'write', op.path, currentHash, prepared.hash, beforeMode, mode,
        )
        db.prepare('INSERT INTO dirty(path, before_hash, after_hash, op, mode, tx_id, created_at) VALUES(?,?,?,?,?,?,?)').run(
          op.path, currentHash, prepared.hash, 'write', mode, txId, now,
        )
        files.push({ path: op.path, op: 'write', pathKind: op.pathKind, ...(op.skillId ? { skillId: op.skillId } : {}), beforeHash: currentHash, afterHash: prepared.hash, mode })
      } else {
        if (!current || current.deleted) throw new EvolutionError('STALE', { path: op.path, expected: op.expectedBefore, actual: null })
        db.prepare('UPDATE path SET content_hash=NULL, deleted=1, updated_tx=?, updated_rev=? WHERE path=?').run(txId, rev, op.path)
        db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash, before_mode, after_mode) VALUES(?,?,?,?,?,?,?,?)').run(
          txId, files.length + 1, 'delete', op.path, currentHash, null, beforeMode, null,
        )
        db.prepare('INSERT INTO dirty(path, before_hash, after_hash, op, mode, tx_id, created_at) VALUES(?,?,?,?,?,?,?)').run(
          op.path, currentHash, null, 'delete', null, txId, now,
        )
        files.push({ path: op.path, op: 'delete', pathKind: op.pathKind, ...(op.skillId ? { skillId: op.skillId } : {}), beforeHash: currentHash, afterHash: null, mode: current.mode })
      }
    }

    for (const e of events) {
      const payload = opts.proposalId && e.type === 'proposal.applied' ? { ...e.payload, txId } : e.payload
      insertEventInTx(db, txId, actor, now, { type: e.type, payload })
    }
    if (opts.proposalId) {
      db.prepare("UPDATE proposal SET status='applied', plan_json=NULL, applied_tx=?, decided_by_type=?, decided_by_id=?, decided_at=?, reason=NULL WHERE proposal_id=?").run(
        txId, actor.type, actor.id ?? null, now, opts.proposalId,
      )
    }
    db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(
      JSON.stringify({ title: plan.title, summary: plan.summary ?? '', files: files.map((f) => ({ path: f.path, op: f.op, beforeHash: f.beforeHash, afterHash: f.afterHash })) }),
      txId,
    )
    setRevision(db, rev)
    rt.fault?.('apply.before-commit', { txId, rev })
    db.exec('COMMIT')
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw e
  }
  rt.notify(rev, txId, 'A', plan.kind)
  rt.fault?.('apply.after-commit', { txId, rev })
  const fin = finalizeDirty(rt, txId, actor)
  return {
    txId,
    contentRev: rev,
    rev: fin.rev,
    baseRevision: plan.baseRevision,
    class: 'A',
    kind: plan.kind,
    files,
    events,
    warnings: fin.warnings,
    materialized: fin.materialized,
    ...(fin.finalizeTxId ? { finalizeTxId: fin.finalizeTxId } : {}),
  }
}

export { touchedPaths }
