import { EvolutionError } from '../shared/errors.ts'
import { newProposalId, newTxId } from './ids.ts'
import { applyCore, assertNoTouchedDirty } from './engine.ts'
import { HomeReader } from './read.ts'
import { isReservedPlanKind, serializePlan, type Actor, type ProposalView, type TxPlan } from './plan.ts'
import {
  currentRevision,
  insertEventInTx,
  setRevision,
  touchedPaths,
  type KernelRuntime,
} from './store.ts'
import { runSync } from './sync.ts'

const STALE_CODES = ['STALE', 'PROTECTED', 'THREAT_BLOCKED', 'BUDGET_EXCEEDED', 'READ_REQUIRED', 'PLAN_INVALID', 'CONTENT_MISSING']

function decisionEventType(action: 'reject' | 'cancel'): 'proposal.rejected' | 'proposal.cancelled' {
  return action === 'reject' ? 'proposal.rejected' : 'proposal.cancelled'
}

/** Create a pending proposal row (B tx). Caller holds lock, healed, synced touched, and validated entry. */
export function proposeTx(rt: KernelRuntime, plan: TxPlan): ProposalView {
  const db = rt.db
  const now = rt.now()
  let runId: string | null = null
  if (typeof plan.meta?.runId === 'string') {
    runId = plan.meta.runId
    if (!rt.reader.getRun(runId)) throw new EvolutionError('RUN_NOT_FOUND', { runId })
  }
  const proposalId = newProposalId(now)
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRevision(db) + 1
    const txId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id, run_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', 'proposal.create', plan.actor.type, plan.actor.id ?? null, now, plan.baseRevision, rev, null, null, null,
    )
    const handler = rt.handlers.get(plan.kind)
    if (!handler) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: plan.kind })
    handler.validate(plan, { reader: new HomeReader(db), now, evidence: rt.evidence, phase: 'plan' }, 'plan')
    db.prepare(
      'INSERT INTO proposal(proposal_id, kind, plan_json, base_rev, applicable, report_artifact_id, run_id, status, created_by_type, created_by_id, created_at) VALUES(?,?,?,?,1,?,?,?,?,?,?)',
    ).run(proposalId, plan.kind, serializePlan(plan), plan.baseRevision, null, runId, 'pending', plan.actor.type, plan.actor.id ?? null, now)
    insertEventInTx(db, txId, plan.actor, now, { type: 'proposal.created', payload: { proposalId, kind: plan.kind, applicable: true } })
    db.prepare('UPDATE tx SET proposal_id=? WHERE tx_id=?').run(proposalId, txId)
    db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify({ proposalId, kind: plan.kind }), txId)
    setRevision(db, rev)
    db.exec('COMMIT')
    rt.notify(rev, txId, 'B', 'proposal.create')
    return rt.reader.getProposal(proposalId)!
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw e
  }
}

function markTerminal(rt: KernelRuntime, proposalId: string, status: 'stale' | 'rejected', reason: string, actor: Actor, now: number, eventType: 'proposal.stale' | 'proposal.rejected'): void {
  const db = rt.db
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRevision(db) + 1
    const txId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', `proposal.${status}`, actor.type, actor.id ?? null, now, rev - 1, rev, JSON.stringify({ proposalId, reason }), proposalId,
    )
    db.prepare('UPDATE proposal SET status=?, plan_json=NULL, decided_by_type=?, decided_by_id=?, decided_at=?, reason=? WHERE proposal_id=?').run(
      status, actor.type, actor.id ?? null, now, reason, proposalId,
    )
    insertEventInTx(db, txId, actor, now, { type: eventType, payload: { proposalId, reason } })
    setRevision(db, rev)
    db.exec('COMMIT')
    rt.notify(rev, txId, 'B', `proposal.${status}`)
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw e
  }
}

function decideSimple(rt: KernelRuntime, proposalId: string, action: 'reject' | 'cancel', actor: Actor, now: number): ProposalView {
  const db = rt.db
  const status = action === 'reject' ? 'rejected' : 'cancelled'
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRevision(db) + 1
    const txId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', `proposal.${action}`, actor.type, actor.id ?? null, now, rev - 1, rev, JSON.stringify({ proposalId }), proposalId,
    )
    db.prepare('UPDATE proposal SET status=?, plan_json=NULL, decided_by_type=?, decided_by_id=?, decided_at=?, reason=COALESCE(reason, ?) WHERE proposal_id=?').run(
      status, actor.type, actor.id ?? null, now, action === 'reject' ? 'rejected' : 'cancelled', proposalId,
    )
    insertEventInTx(db, txId, actor, now, { type: decisionEventType(action), payload: { proposalId } })
    setRevision(db, rev)
    db.exec('COMMIT')
    rt.notify(rev, txId, 'B', `proposal.${action}`)
    return rt.reader.getProposal(proposalId)!
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw e
  }
}

export interface DecideOptions {
  ttlMs?: number
  now?: number
}

/** Decide a proposal (caller holds lock; dirty was healed; concurrency serialized by HomeLock). */
export function decideProposal(
  rt: KernelRuntime,
  proposalId: string,
  action: 'approve' | 'reject' | 'cancel',
  actor: Actor,
  opts: DecideOptions = {},
): ProposalView {
  const existing = rt.reader.getProposal(proposalId)
  if (!existing) throw new EvolutionError('PROPOSAL_NOT_FOUND', { proposalId })
  const now = opts.now ?? rt.now()
  if (!existing.applicable && action === 'approve') throw new EvolutionError('PLAN_NOT_APPLICABLE', { proposalId })
  if (existing.status !== 'pending') {
    if (action === 'approve') {
      if (existing.status === 'applied') return existing
      if (existing.status === 'stale') throw new EvolutionError('PROPOSAL_STALE', { proposalId })
      if (existing.status === 'rejected') {
        throw new EvolutionError(existing.reason === 'ttl_expired' ? 'PROPOSAL_EXPIRED' : 'PROPOSAL_NOT_PENDING', { proposalId, status: existing.status })
      }
      throw new EvolutionError('PROPOSAL_NOT_PENDING', { proposalId, status: existing.status })
    }
    if (action === 'reject' && existing.status === 'rejected') return existing
    if (action === 'cancel' && existing.status === 'cancelled') return existing
    throw new EvolutionError('PROPOSAL_NOT_PENDING', { proposalId, status: existing.status })
  }
  if (action === 'reject' || action === 'cancel') return decideSimple(rt, proposalId, action, actor, now)

  const ttl = opts.ttlMs ?? 0
  if (ttl > 0 && now - existing.createdAt > ttl) {
    markTerminal(rt, proposalId, 'rejected', 'ttl_expired', actor, now, 'proposal.rejected')
    throw new EvolutionError('PROPOSAL_EXPIRED', { proposalId, ttlMs: ttl })
  }
  if (!existing.plan) throw new EvolutionError('PLAN_NOT_APPLICABLE', { proposalId })
  const plan = existing.plan
  if (isReservedPlanKind(plan.kind)) throw new EvolutionError('PLAN_INVALID', { reason: 'reserved-kind', kind: plan.kind })
  const handler = rt.handlers.get(plan.kind)
  if (!handler) throw new EvolutionError('PLAN_HANDLER_MISSING', { kind: plan.kind })
  if (existing.runId && !rt.reader.getRun(existing.runId)) throw new EvolutionError('RUN_NOT_FOUND', { runId: existing.runId })
  const touched = touchedPaths(plan)
  assertNoTouchedDirty(rt, touched)
  const sync = runSync(rt, { paths: touched, mode: 'hash', fromPlan: true })
  for (const p of touched) if (sync.issues.some((i) => i.path === p)) throw new EvolutionError('EXTERNAL_UNRESOLVED', { path: p })
  try {
    applyCore(rt, plan, { phase: 'apply', proposalId, runId: existing.runId, decideActor: actor, decideNow: now })
    return rt.reader.getProposal(proposalId) ?? { ...existing, status: 'applied', plan: null, decidedBy: actor, decidedAt: now, appliedTx: null }
  } catch (e) {
    if (e instanceof EvolutionError && STALE_CODES.includes(e.code)) {
      markTerminal(rt, proposalId, 'stale', e.code, actor, now, 'proposal.stale')
      throw new EvolutionError('PROPOSAL_STALE', { proposalId, code: e.code, ...e.params })
    }
    throw e
  }
}

/** Expire pending proposals older than cutoff (TTL -> rejected). Caller holds lock. */
export function expireProposalsTx(rt: KernelRuntime, cutoffMs: number, actor: Actor = { type: 'system' }): { expired: string[] } {
  const db = rt.db
  const now = rt.now()
  const rows = db.prepare("SELECT proposal_id FROM proposal WHERE status='pending' AND created_at < ? ORDER BY created_at").all(cutoffMs) as Array<{ proposal_id: string }>
  if (rows.length === 0) return { expired: [] }
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRevision(db) + 1
    const txId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, proposal_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', 'proposal.expire', actor.type, actor.id ?? null, now, rev - 1, rev, null, null,
    )
    for (const r of rows) {
      db.prepare("UPDATE proposal SET status='rejected', plan_json=NULL, decided_by_type=?, decided_by_id=?, decided_at=?, reason='ttl_expired' WHERE proposal_id=?").run(
        actor.type, actor.id ?? null, now, r.proposal_id,
      )
      insertEventInTx(db, txId, actor, now, { type: 'proposal.rejected', payload: { proposalId: r.proposal_id, reason: 'ttl_expired' } })
    }
    db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify({ expired: rows.map((r) => r.proposal_id) }), txId)
    setRevision(db, rev)
    db.exec('COMMIT')
    rt.notify(rev, txId, 'B', 'proposal.expire')
    return { expired: rows.map((r) => r.proposal_id) }
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw e
  }
}
