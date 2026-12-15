/**
 * Approval queue + decide over the kernel's single Proposal table (10 §6.3/§6.9; old
 * `evolution-approval` queue/lease/executing state machine is NOT re-created — the proposal row IS
 * the pending record and `home.decide` IS the transition).
 *
 * - Pending list = `home.read.listProposals`; TTL expiry = `home.expireProposals` (old TTL closed
 *   the record as rejected WITHOUT executing; an expiry is never an approval).
 * - approve/reject/cancel = `home.decide` only (stale → `PROPOSAL_STALE`, expired →
 *   `PROPOSAL_EXPIRED`, already applied → idempotent success for approve / `PROPOSAL_NOT_PENDING`
 *   otherwise). There is no executing/lease/release/restage state in 1.0: a crashed apply is
 *   resolved by re-planning from current state.
 * - After an operator approve commits, `observeTxWrites(home, plan.actor, appliedTx)` records the
 *   write-observed evidence for the plan's own actor (the review/curator write path's read
 *   evidence comes from the committed tx; the operator's approval is not the author's read).
 * - The row read model (`views()`) is the approval UI contract: summary, full `FileDiff[]`,
 *   risk, expiry, and which actions are currently valid.
 * - Operator guard (review 35 G8-2): approve/reject/cancel (and the `decide` helper) are operator
 *   actions — only `user` and `system` actors are accepted; model actors (`session`/`agent`) and
 *   other non-operator classes are refused with typed `PLAN_INVALID {reason:'approval-actor-not-operator'}`
 *   BEFORE any TTL sweep, decide, or evidence observation. Read-only views/list and the system TTL
 *   sweep (`expire`) are not gated; the platform routes/commands always pass the operator (`user`).
 */
import { isEvolutionError } from '../../shared/errors.ts'
import type { Actor, FileDiff, ProposalStatus, ProposalView } from '../../kernel/plan.ts'
import type { DomainHost } from '../policy/ports.ts'
import { readProtection } from '../policy/protection.ts'
import { observeTxWrites } from '../skills/write-policy.ts'
import { readApprovalSettings } from '../skills/write-shared.ts'

export interface ApprovalSettingsView {
  enabled: boolean
  stageForeground: boolean
  pendingTtlMs: number
  approvalConfirm: 'auto' | 'ask'
}

export interface ApprovalRisk {
  level: 'low' | 'medium' | 'high'
  reasons: string[]
}

export interface ApprovalActions {
  approve: boolean
  reject: boolean
  cancel: boolean
  release: false
  restage: false
}

/** One pending/resolved row for the approval UI (plain JSON; `FileDiff[]` is the only preview shape). */
export interface ApprovalRow {
  id: string
  kind: string
  title: string
  summary: string
  status: ProposalStatus
  applicable: boolean
  createdAt: number
  decidedAt: number | null
  ageMs: number
  expiresAt: number | null
  expired: boolean
  operationCount: number
  files: FileDiff[]
  risk: ApprovalRisk
  actions: ApprovalActions
  createdBy: Actor
  decidedBy: Actor | null
  appliedTx: string | null
  runId: string | null
  reportArtifactId: string | null
  reason: string | null
  baseRevision: number
}

export interface ApprovalDecisionResult {
  ok: boolean
  code?: string
  message: string
  proposalId: string
  status?: ProposalStatus
  txId?: string | null
  alreadyApplied?: boolean
  staleCode?: string
  staleReason?: string
  params?: Record<string, unknown>
}

export interface ApprovalExpireResult {
  ok: true
  expired: string[]
  message: string
}

export const APPROVAL_DEFAULTS = { enabled: false, stageForeground: true, pendingTtlMs: 0, approvalConfirm: 'auto' as const }

/** Actor classes allowed to decide a pending proposal (the operator surface). */
const OPERATOR_ACTOR_TYPES: ReadonlySet<string> = new Set(['user', 'system'])

/**
 * Operator guard for proposal decisions: model actors (session/agent) and non-operator classes may
 * never approve/reject/cancel; typed `PLAN_INVALID` with `reason:'approval-actor-not-operator'`
 * (no new error code). Read-only views and the system TTL sweep are not decisions.
 */
function operatorRefusal(actor: Actor | null | undefined, action: 'approve' | 'reject' | 'cancel', proposalId: string): ApprovalDecisionResult | null {
  const type = actor !== null && typeof actor === 'object' ? (actor as { type?: unknown }).type : undefined
  if (typeof type === 'string' && OPERATOR_ACTOR_TYPES.has(type)) return null
  const actorType = typeof type === 'string' ? type : null
  return {
    ok: false,
    code: 'PLAN_INVALID',
    proposalId,
    message: `操作员守卫：${action} 只能由操作员（user/system）发起；模型或其他 actor（${actorType ?? 'missing'}）不能批准、拒绝或取消待批写入。`,
    params: { reason: 'approval-actor-not-operator', action, actorType },
  }
}

function skillIdsFromPreview(files: readonly FileDiff[]): string[] {
  const ids = new Set<string>()
  for (const file of files) {
    const parts = file.path.split('/')
    if (parts[0] === 'skills' && parts[1] !== undefined) ids.add(parts[1])
    else if (parts[0] === 'archive' && parts[1] !== undefined) ids.add(parts[1].replace(/-\d{14}(-\d+)?$/, ''))
    else if (parts[0] === 'markers' && parts[1] !== undefined) ids.add(parts[1])
  }
  return [...ids].sort()
}

const DESTRUCTIVE_KINDS = new Set(['skill.archive', 'skill.consolidate', 'skill.extract', 'skill.restructure'])

export class ApprovalService {
  readonly #host: DomainHost
  readonly #now: () => number

  constructor(host: DomainHost, deps: { now?: () => number } = {}) {
    this.#host = host
    this.#now = deps.now ?? host.now
  }

  /** Live approval settings (`approval.*`; `approvalConfirm` legacy `timeout` maps to `ask`). */
  settings(): ApprovalSettingsView {
    const base = readApprovalSettings(this.#host.config)
    const ttlRaw = this.#host.config.get<unknown>('evolution-approval.pendingTtlMs')
    const pendingTtlMs = typeof ttlRaw === 'number' && Number.isFinite(ttlRaw) && ttlRaw > 0 ? Math.floor(ttlRaw) : 0
    const confirmRaw = this.#host.config.get<unknown>('evolution-approval.approvalConfirm')
    const approvalConfirm: 'auto' | 'ask' = confirmRaw === 'ask' || confirmRaw === 'timeout' ? 'ask' : 'auto'
    return { enabled: base.enabled, stageForeground: base.stageForeground, pendingTtlMs, approvalConfirm }
  }

  get enabled(): boolean {
    return this.settings().enabled
  }

  get ttlMs(): number {
    return this.settings().pendingTtlMs
  }

  get stageForeground(): boolean {
    return this.settings().stageForeground
  }

  /** Read-only proposal list (never writes; no TTL sweep). */
  list(status: ProposalStatus = 'pending', opts: { limit?: number } = {}): ProposalView[] {
    return this.#host.home.read((reader) => reader.listProposals({ status, ...(opts.limit === undefined ? {} : { limit: opts.limit }) }))
  }

  /** Expire pending proposals older than the TTL (closed as rejected WITHOUT executing). */
  async expire(now: number = this.#now()): Promise<ApprovalExpireResult> {
    const ttl = this.ttlMs
    if (ttl <= 0) return { ok: true, expired: [], message: '待批没有过期时间（pendingTtlMs=0）。' }
    const result = await this.#host.home.expireProposals(now - ttl, { type: 'system' })
    return {
      ok: true,
      expired: result.expired,
      message: result.expired.length === 0 ? '没有过期的待批写入。' : `已将 ${result.expired.length} 条过期待批关闭为拒绝（未执行）：${result.expired.join(', ')}`,
    }
  }

  /** Pending proposals after the TTL sweep (the operator queue). */
  async pending(opts: { expire?: boolean; limit?: number } = {}): Promise<ProposalView[]> {
    if (opts.expire !== false) await this.expire()
    return this.list('pending', opts.limit === undefined ? {} : { limit: opts.limit })
  }

  /** UI row for one proposal (pending rows carry the full plan preview; terminal rows carry the reason). */
  rowOf(proposal: ProposalView, now: number = this.#now()): ApprovalRow {
    const settings = this.settings()
    const expiresAt = settings.pendingTtlMs > 0 ? proposal.createdAt + settings.pendingTtlMs : null
    const expired = proposal.status === 'pending' && expiresAt !== null && now > expiresAt
    const files: FileDiff[] = proposal.plan?.preview.files ?? []
    const plan = proposal.plan
    const reasons: string[] = []
    let level: ApprovalRisk['level'] = 'low'
    const protectedSkills: string[] = []
    if (plan !== null) {
      if (plan.policy.requiresApproval) { reasons.push('approval-required'); level = 'medium' }
      if (plan.policy.pendingOnly === true) { reasons.push('pending-only'); level = 'high' }
      for (const reason of plan.policy.reasons ?? []) if (typeof reason === 'string') reasons.push(reason)
      if (DESTRUCTIVE_KINDS.has(plan.kind)) { reasons.push('destructive-kind'); level = 'high' }
      else if (plan.ops.length > 8) { reasons.push('multi-file'); if (level === 'low') level = 'medium' }
      for (const file of files) {
        if (file.kind === 'deleted') { reasons.push(`delete:${file.path}`); if (level === 'low') level = 'medium' }
      }
      const ids = skillIdsFromPreview(files)
      const markers = this.#host.home.read((reader) => ids.map((id) => ({ id, protection: readProtection(reader, id) })))
      for (const entry of markers) {
        if (!entry.protection.known) {
          protectedSkills.push(entry.id)
          reasons.push(`protection-unknown:${entry.id}`)
          level = 'high'
          continue
        }
        const marker = entry.protection.bundled ? 'bundled' : entry.protection.hubInstalled ? 'hub-installed' : entry.protection.pinned ? 'pinned' : null
        if (marker !== null) {
          protectedSkills.push(entry.id)
          reasons.push(`protected:${entry.id}:${marker}`)
          level = 'high'
        }
      }
      if (plan.meta !== undefined && typeof plan.meta.origin === 'string' && plan.meta.origin === 'background_review') {
        reasons.push('background-review')
        if (level === 'low') level = 'medium'
      }
    } else if (proposal.status === 'pending') {
      reasons.push('plan-unavailable')
      level = 'high'
    }
    const runnable = proposal.status === 'pending' && proposal.applicable && !expired && plan !== null
    return {
      id: proposal.proposalId,
      kind: proposal.kind,
      title: plan?.title ?? proposal.kind,
      summary: plan?.summary ?? (plan?.rationale ?? proposal.reason ?? '').slice(0, 400),
      status: proposal.status,
      applicable: proposal.applicable,
      createdAt: proposal.createdAt,
      decidedAt: proposal.decidedAt,
      ageMs: Math.max(0, now - proposal.createdAt),
      expiresAt,
      expired,
      operationCount: plan?.ops.length ?? 0,
      files,
      risk: { level, reasons: [...new Set(reasons)] },
      actions: {
        approve: runnable,
        reject: proposal.status === 'pending',
        cancel: proposal.status === 'pending',
        release: false,
        restage: false,
      },
      createdBy: proposal.createdBy,
      decidedBy: proposal.decidedBy,
      appliedTx: proposal.appliedTx,
      runId: proposal.runId,
      reportArtifactId: proposal.reportArtifactId,
      reason: proposal.reason,
      baseRevision: proposal.baseRevision,
    }
  }

  /** UI rows for one status (default pending, after the TTL sweep). */
  async views(opts: { status?: ProposalStatus; expire?: boolean; limit?: number } = {}): Promise<ApprovalRow[]> {
    const status = opts.status ?? 'pending'
    if (status === 'pending' && opts.expire !== false) await this.expire()
    const now = this.#now()
    return this.list(status, opts.limit === undefined ? {} : { limit: opts.limit }).map((proposal) => this.rowOf(proposal, now))
  }

  /** UI row for one proposal id (no TTL sweep; null when absent). */
  view(id: string): ApprovalRow | null {
    const proposal = this.#host.home.read((reader) => reader.getProposal(id))
    return proposal === null ? null : this.rowOf(proposal, this.#now())
  }

  /** Decision result builder for one proposal id; operator-guarded, all transitions go through `home.decide`. */
  async decide(id: string, action: 'approve' | 'reject' | 'cancel', actor: Actor): Promise<ApprovalDecisionResult> {
    if (action === 'approve') return this.approve(id, actor)
    if (action === 'reject') return this.reject(id, actor)
    return this.cancel(id, actor)
  }

  async approve(id: string, actor: Actor): Promise<ApprovalDecisionResult> {
    const guarded = operatorRefusal(actor, 'approve', id)
    if (guarded !== null) return guarded
    if (typeof id !== 'string' || id.length === 0) return { ok: false, code: 'PLAN_INVALID', message: '缺少 proposal id。', proposalId: String(id) }
    await this.expire()
    const before = this.#host.home.read((reader) => reader.getProposal(id))
    if (before === null) return { ok: false, code: 'PROPOSAL_NOT_FOUND', message: `待批写入「${id}」不存在。`, proposalId: id }
    if (before.status === 'applied') {
      return { ok: true, alreadyApplied: true, proposalId: id, status: 'applied', txId: before.appliedTx, message: `待批写入「${id}」已执行过，不会重复应用。` }
    }
    if (before.status === 'rejected' && before.reason === 'ttl_expired') {
      return { ok: false, code: 'PROPOSAL_EXPIRED', proposalId: id, status: before.status, message: `待批写入「${id}」已过期并关闭为拒绝（未执行）；如需执行请重新生成计划。` }
    }
    if (before.status !== 'pending') {
      return { ok: false, code: before.status === 'stale' ? 'PROPOSAL_STALE' : 'PROPOSAL_NOT_PENDING', proposalId: id, status: before.status, message: `待批写入「${id}」已了结（${before.status}），不能再批准。` }
    }
    if (!before.applicable) return { ok: false, code: 'PLAN_NOT_APPLICABLE', proposalId: id, status: before.status, message: `待批写入「${id}」的计划不适用，不能批准。` }
    const planActor: Actor = before.plan?.actor ?? { type: 'system' }
    const ttlMs = this.ttlMs
    try {
      const after = await this.#host.home.decide(id, 'approve', actor, { ttlMs })
      let observed = false
      if (after.appliedTx !== null) {
        try {
          observeTxWrites(this.#host.home, planActor, after.appliedTx, this.#now())
          observed = true
        } catch {
          // evidence observation is best-effort; the applied tx is authoritative
        }
      }
      return {
        ok: true,
        proposalId: id,
        status: after.status,
        txId: after.appliedTx,
        message: `已批准并应用「${id}」${after.appliedTx === null ? '' : `（tx ${after.appliedTx}）`}。${observed ? '' : ''}`,
      }
    } catch (error) {
      if (isEvolutionError(error)) {
        const staleCode = typeof error.params.code === 'string' ? error.params.code : undefined
        const staleReason = typeof error.params.reason === 'string' ? error.params.reason : undefined
        return {
          ok: false,
          code: error.code,
          proposalId: id,
          message: error.code === 'PROPOSAL_STALE'
            ? `待批写入「${id}」已过期失效（${staleReason === undefined ? (staleCode ?? '状态已变化') : `${staleCode ?? 'STALE'}:${staleReason}`}）；请重新生成计划。`
            : `批准失败：${error.code}${error.params.reason === undefined ? '' : `（${String(error.params.reason)}）`}`,
          params: error.params,
          ...(staleCode === undefined ? {} : { staleCode }),
          ...(staleReason === undefined ? {} : { staleReason }),
        }
      }
      return { ok: false, code: 'ERROR', proposalId: id, message: error instanceof Error ? error.message : String(error) }
    }
  }

  async reject(id: string, actor: Actor): Promise<ApprovalDecisionResult> {
    const guarded = operatorRefusal(actor, 'reject', id)
    if (guarded !== null) return guarded
    if (typeof id !== 'string' || id.length === 0) return { ok: false, code: 'PLAN_INVALID', message: '缺少 proposal id。', proposalId: String(id) }
    const before = this.#host.home.read((reader) => reader.getProposal(id))
    if (before === null) return { ok: false, code: 'PROPOSAL_NOT_FOUND', message: `待批写入「${id}」不存在。`, proposalId: id }
    if (before.status === 'rejected' && before.reason !== 'ttl_expired') {
      return { ok: true, proposalId: id, status: 'rejected', message: `待批写入「${id}」已拒绝过。` }
    }
    if (before.status !== 'pending') {
      return { ok: false, code: 'PROPOSAL_NOT_PENDING', proposalId: id, status: before.status, message: `待批写入「${id}」不在待批状态（${before.status}），不能拒绝。` }
    }
    try {
      const after = await this.#host.home.decide(id, 'reject', actor)
      return { ok: true, proposalId: id, status: after.status, message: `已拒绝待批写入「${id}」；不会执行任何内容改动。` }
    } catch (error) {
      if (isEvolutionError(error)) return { ok: false, code: error.code, proposalId: id, message: `拒绝失败：${error.code}`, params: error.params }
      return { ok: false, code: 'ERROR', proposalId: id, message: error instanceof Error ? error.message : String(error) }
    }
  }

  async cancel(id: string, actor: Actor): Promise<ApprovalDecisionResult> {
    const guarded = operatorRefusal(actor, 'cancel', id)
    if (guarded !== null) return guarded
    if (typeof id !== 'string' || id.length === 0) return { ok: false, code: 'PLAN_INVALID', message: '缺少 proposal id。', proposalId: String(id) }
    const before = this.#host.home.read((reader) => reader.getProposal(id))
    if (before === null) return { ok: false, code: 'PROPOSAL_NOT_FOUND', message: `待批写入「${id}」不存在。`, proposalId: id }
    if (before.status === 'cancelled') return { ok: true, proposalId: id, status: 'cancelled', message: `待批写入「${id}」已取消过。` }
    if (before.status !== 'pending') {
      return { ok: false, code: 'PROPOSAL_NOT_PENDING', proposalId: id, status: before.status, message: `待批写入「${id}」不在待批状态（${before.status}），不能取消。` }
    }
    try {
      const after = await this.#host.home.decide(id, 'cancel', actor)
      return { ok: true, proposalId: id, status: after.status, message: `已取消待批写入「${id}」；不会执行任何内容改动。` }
    } catch (error) {
      if (isEvolutionError(error)) return { ok: false, code: error.code, proposalId: id, message: `取消失败：${error.code}`, params: error.params }
      return { ok: false, code: 'ERROR', proposalId: id, message: error instanceof Error ? error.message : String(error) }
    }
  }

  /** 1.0 has no `executing` claim: there is nothing to release (typed NOT_SUPPORTED for the old route). */
  release(id: string): { ok: false; code: 'NOT_SUPPORTED'; message: string } {
    return { ok: false, code: 'NOT_SUPPORTED', message: `1.0 没有 executing/lease 占位状态：待批写入「${id}」要么 pending、要么已了结；无 release 可做。` }
  }

  /** 1.0 has no restager: a stale record is re-planned from current state by re-running the operation. */
  restage(id: string): { ok: false; code: 'NOT_RESTAGEABLE'; message: string } {
    return { ok: false, code: 'NOT_RESTAGEABLE', message: `1.0 不保留 restager：待批写入「${id}」若已过期失效，请按当前状态重新执行该操作生成新计划（不会自动批准）。` }
  }

  /** Bounded proposal counts for the overview (`applied`/`rejected`/`stale`/`cancelled` may be capped at 500). */
  counts(): { pending: number; applied: number; rejected: number; stale: number; cancelled: number; capped: boolean } {
    const pending = this.#host.home.read((reader) => reader.quickStats().pendingProposals)
    const read = (status: ProposalStatus): { count: number; capped: boolean } => {
      const rows = this.#host.home.read((reader) => reader.listProposals({ status, limit: 500 }))
      return { count: rows.length, capped: rows.length >= 500 }
    }
    const applied = read('applied')
    const rejected = read('rejected')
    const stale = read('stale')
    const cancelled = read('cancelled')
    return { pending, applied: applied.count, rejected: rejected.count, stale: stale.count, cancelled: cancelled.count, capped: applied.capped || rejected.capped || stale.capped || cancelled.capped }
  }
}
