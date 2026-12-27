/**
 * MergeService — the real merge capability service behind the `merge` row and `evolutionMerge`.
 *
 * Owns: deterministic candidate discovery + admission (with the skill read model + usage +
 * protection projection), the in-memory authoring stage registry, the live-parent author port
 * (absent -> typed NEEDS_LIVE_SESSION, never a fake model/author), plan build/submit/apply/
 * propose, operator approve/reject with `observeTxWrites`, whole-transaction undo through the
 * builtin `undo` handler, and the view/rows/body/history read models.
 *
 * Construction registers the `merge` plan handler on the kernel (DCR-G3-2); the service never
 * writes SQL/fs and never keeps a second journal.
 */
import { EvolutionError, isEvolutionError } from '../../shared/errors.ts'
import { randomUUID } from 'node:crypto'
import type { Actor, TxReceipt, TxPlan } from '../../kernel/plan.ts'
import type { HomeReader } from '../../kernel/read.ts'
import type { DomainHost } from '../policy/ports.ts'
import { isModelActor } from '../policy/read-ledger.ts'
import { readProtection } from '../policy/protection.ts'
import { observeTxWrites } from '../skills/write-shared.ts'
import { buildUndoPlan } from '../history.ts'
import { collectAuthoringInputs, recordMergeReadEvidence, type MergeAuthoringInputs } from './authoring.ts'
import { runMergeCommand, type MergeCommandContext, type MergeCommandDiscovery, type MergeCommandStatus } from './commands.ts'
import { readMergeConfig, type MergeConfig } from './config.ts'
import type { MergeDecision } from './decision.ts'
import type { MergeSkillInput, MergeSkillSignals } from './features.ts'
import { pairKey, rowIdOf } from '../../diagnosis/merge-scan.ts'
import type { MergeMode } from './decision.ts'
import { registerMergePlanHandler } from './merge-policy.ts'
import { buildMergePlan } from './plan-build.ts'
import type { MergeAuthoringResult, MergePlanBuild, MergePlanInput } from './plan-types.ts'
import type { WriteOrigin } from '../skills/plan-common.ts'

function mergeRunIdOf(plan: TxPlan): string | undefined {
  const merge = (plan.meta as { merge?: { runId?: unknown } } | undefined)?.merge
  return typeof merge?.runId === 'string' && merge.runId !== '' ? merge.runId : undefined
}

function withMergeRunId(plan: TxPlan, runId: string | undefined): TxPlan {
  if (runId === undefined || runId === '') return plan
  const meta = plan.meta as { merge?: Record<string, unknown> } | undefined
  return { ...plan, meta: { ...meta, merge: { ...(meta?.merge ?? {}), runId }, editRound: { kind: 'run', source: 'merge', runId } } }
}
import { eligibilityOf, prescreenSkills, selectCandidates } from './prescreen.ts'
import { createMergeStage, type MergeStageData } from './stage.ts'
import type { MergeCandidate } from './types.ts'
import {
  buildMergeHistory,
  buildMergeRows,
  buildMergeView,
  readMergeBody,
  type MergeBodyData,
  type MergeBodyQuery,
  type MergeDecisionResult,
  type MergeHistoryData,
  type MergeRowsData,
  type MergeRowsQuery,
  type MergeUndoResult,
  type MergeViewData,
} from './view.ts'

/** Live-parent author port (10 §6.6): the row wires a subagent-backed implementation when available. */
export interface MergeAuthorPort {
  author(input: MergeAuthorRequest): Promise<MergeAuthorOutcome>
  available?(): boolean
  /** The author port owns the run record (Agency Runtime task); do not also create a legacy lease. */
  readonly ownedRun?: boolean
}

export interface MergeAuthorRequest {
  runId: string
  stage: MergeStageData
  prompt: string
  target: string
  targetExisted: boolean
  pair: { a: string; b: string }
  mode: 'merge-into-existing' | 'create-umbrella'
  actor: Actor
  /** Live session id for the Agency task path (optional for old author ports/tests). */
  childId?: string
}

export type MergeAuthorOutcome =
  | { ok: true; result: MergeAuthoringResult; proposalId?: string }
  | { ok: false; code: string; message: string }

export interface MergeAuxModelPort {
  available?(): boolean
  review(input: { prompt: string; skillMd: string; supportFiles: Array<{ path: string; content: string }> }): Promise<{ ok: true } | { ok: false; reason: string }>
}

export interface MergeServiceOptions {
  /** Live-parent subagent author port; omitted -> authoring returns NEEDS_LIVE_SESSION. */
  author?: MergeAuthorPort | undefined
  /** Optional AuxModel second-pass reviewer; omitted -> deterministic prescreen only. */
  auxModel?: MergeAuxModelPort | undefined
  /** Trusted operator-session liveness check; required for merge decision approvals. */
  verifyOperatorSession?: ((sessionId: string) => boolean) | undefined
}

export interface MergeDiscoveryResult {
  /** Golden-scope deterministic candidates (ranked, capped at 20). */
  candidates: MergeCandidate[]
  /** Candidates admitted by the single protection/managed projection (scan rows). */
  selected: MergeCandidate[]
  excluded: Array<{ pairKey: string; a: string; b: string; reason: string }>
  /** Pairs actually evaluated (<= totalPairs). */
  evaluatedPairs: number
  /** All unordered pairs among live skills. */
  totalPairs: number
  /** True when the pair budget stopped the sweep; candidates may be incomplete. */
  truncated: boolean
  maxPairComparisons: number
  skills: number
  unreadable: string[]
  maxCandidates: number
  config: MergeConfig
}

export interface MergeAuthoringStatus {
  authoring: { available: boolean; code: 'NEEDS_LIVE_SESSION' | null; detail: string }
  screening: { mode: 'deterministic'; auxModel: { available: boolean; code: 'AUX_UNAVAILABLE' | null } }
  config: MergeConfig
}

export interface MergeStageOpenInput {
  actor: Actor
  origin: MergePlanInput['origin']
  pair: { a: string; b: string }
  target: string
  mode: MergeMode
  runId?: string
}

export type MergeStageOpenResult =
  | { ok: true; runId: string; stage: MergeStageData; inputs: MergeAuthoringInputs; prompt: string }
  | { ok: false; code: string; message: string; reason?: string }

export interface MergeAuthoringRunInput {
  actor: Actor
  origin: MergePlanInput['origin']
  pair: { a: string; b: string }
  decision: MergeDecision
  childId: string
  sessionPolicy?: 'never' | 'ask'
  summary?: string
  runId?: string
  now?: number
}

export type MergeAuthoringRunResult =
  | (Omit<Extract<MergePlanBuild, { ok: true }>, 'ok'> & { ok: true; stage: MergeStageData; inputs: MergeAuthoringInputs; proposalId?: string })
  | { ok: false; code: string; message: string; reason?: string; details?: Record<string, unknown> }

export type MergeSubmitResult =
  | { ok: true; pending: true; proposalId: string; runId: string | null }
  | { ok: true; pending: false; txId: string; rev: number }

function flattenUsage(reader: Pick<HomeReader, 'getUsage'>): Map<string, { useCount: number; viewCount: number; patchCount: number }> {
  const out = new Map<string, { useCount: number; viewCount: number; patchCount: number }>()
  const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  for (const row of reader.getUsage({ prefix: 'skill:' })) {
    const id = row.key.slice('skill:'.length)
    const meta = typeof row.meta === 'object' && row.meta !== null && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : {}
    const entry = { useCount: count(meta.use_count), viewCount: count(meta.view_count), patchCount: count(meta.patch_count) }
    if (row.window === 'all' || !out.has(id)) out.set(id, entry)
  }
  return out
}

function protectedByOf(state: ReturnType<typeof readProtection>): 'bundled' | 'hub-installed' | 'pinned' | null {
  if (!state.known) return null
  return state.bundled ? 'bundled' : state.hubInstalled ? 'hub-installed' : state.pinned ? 'pinned' : null
}

function readMergeCards(reader: HomeReader): { skills: MergeSkillInput[]; unreadable: string[] } {
  const usage = flattenUsage(reader)
  const skills: MergeSkillInput[] = []
  const unreadable: string[] = []
  for (const row of reader.listPaths({ kind: 'skill' }).sort((a, b) => a.path.localeCompare(b.path))) {
    const name = row.skillId
    if (name === null) continue
    const content = row.contentHash === null ? null : (reader.getContent(row.contentHash)?.text ?? null)
    if (content === null) {
      unreadable.push(name)
      continue
    }
    const protection = readProtection(reader, name)
    const supportFiles = reader
      .listPaths({ prefix: `skills/${name}/`, kind: 'support' })
      .map((supportRow) => supportRow.path.slice(`skills/${name}/`.length))
      .sort()
    const signals: MergeSkillSignals = {
      managed: protection.known && protection.managed,
      protectedBy: protectedByOf(protection),
      protectionUnknown: !protection.known,
      archived: false,
      ...(usage.has(name) ? { usage: usage.get(name) as { useCount: number; viewCount: number; patchCount: number } } : {}),
    }
    skills.push({ name, content, supportFiles, signals })
  }
  return { skills, unreadable }
}

export class MergeService implements MergeCommandContext {
  readonly #host: DomainHost
  readonly #author: MergeAuthorPort | undefined
  readonly #auxModel: MergeAuxModelPort | undefined
  readonly #verifyOperatorSession: ((sessionId: string) => boolean) | undefined
  #seq = 0

  constructor(host: DomainHost, options: MergeServiceOptions = {}) {
    this.#host = host
    this.#author = options.author
    this.#auxModel = options.auxModel
    this.#verifyOperatorSession = options.verifyOperatorSession
    registerMergePlanHandler(host.home, { config: host.config, diagnostics: host.diagnostics })
  }

  /** Honest capability status: authoring needs a live parent; screening is deterministic only. */
  status(): MergeAuthoringStatus {
    const available = this.#author !== undefined && (this.#author.available?.() ?? true)
    return {
      authoring: {
        available,
        code: available ? null : 'NEEDS_LIVE_SESSION',
        detail: available
          ? 'live-parent author port is wired'
          : 'merge authoring requires a live parent session (merge.author Job); no live-parent author is wired in this row',
      },
      screening: {
        mode: 'deterministic',
    auxModel: (this.#auxModel?.available?.() ?? (this.#auxModel !== undefined)) ? { available: true, code: null } : { available: false, code: 'AUX_UNAVAILABLE' },
      },
      config: readMergeConfig(this.#host.config),
    }
  }

  /* ---------------- discovery / admission ---------------- */

  /** Deterministic prescreen + admission projection over the live skill library. */
  candidates(): MergeDiscoveryResult {
    const { skills, unreadable } = this.#host.home.read((reader) => readMergeCards(reader))
    const prescreen = prescreenSkills(skills)
    const eligibility = eligibilityOf(skills)
    const selection = selectCandidates(prescreen.candidates, (name) => eligibility.get(name) ?? { eligible: false, reason: 'unknown-skill' })
    return {
      candidates: prescreen.candidates,
      selected: selection.selected,
      excluded: selection.excluded,
      evaluatedPairs: prescreen.evaluatedPairs,
      totalPairs: prescreen.totalPairs,
      truncated: prescreen.truncated,
      maxPairComparisons: prescreen.maxPairComparisons,
      skills: skills.length,
      unreadable,
      maxCandidates: prescreen.maxCandidates,
      config: readMergeConfig(this.#host.config),
    }
  }

  /** Command-context alias (shape-compatible with `MergeDiscoveryResult`). */
  discovery(): MergeDiscoveryResult {
    return this.candidates()
  }

  /* ---------------- read models ---------------- */

  view(): MergeViewData {
    const now = this.#host.now()
    return this.#host.home.read((reader) => buildMergeView(reader, this.#host.config, now))
  }

  rows(query: MergeRowsQuery): MergeRowsData {
    const now = this.#host.now()
    return this.#host.home.read((reader) => buildMergeRows(reader, this.#host.config, query, now))
  }

  body(query: MergeBodyQuery): MergeBodyData {
    return this.#host.home.read((reader) => readMergeBody(reader, query))
  }

  history(): MergeHistoryData {
    return this.#host.home.read((reader) => buildMergeHistory(reader))
  }

  /* ---------------- authoring stage ---------------- */

  /**
   * Open an in-memory authoring stage: collects A/B/existing-target read-only inputs, renders the
   * authoring prompt, records read evidence for the authoring actor, and applies the target policy.
   */
  openStage(input: MergeStageOpenInput): MergeStageOpenResult {
    const collected = collectAuthoringInputs(this.#host, {
      pair: input.pair,
      target: input.target,
      mode: input.mode,
      actor: input.actor,
      origin: input.origin,
    })
    if (!collected.ok) {
      return { ok: false, code: collected.code, message: collected.message, ...(collected.reason === undefined ? {} : { reason: collected.reason }) }
    }
    const key = pairKey(input.pair.a, input.pair.b)
    const rowId = rowIdOf(key)
    let runId = input.runId
    if (runId === undefined) {
      this.#seq += 1
      // A persisted/random suffix keeps run ids unique across restarts (the old process-local
      // sequence restarted at 1 and could merge two distinct authoring runs under one id).
      runId = `run_merge_${rowId}_${this.#seq}_${randomUUID().replaceAll('-', '').slice(0, 12)}`
    }
    if (!/^run_[a-z0-9_]+$/.test(runId)) {
      return { ok: false, code: 'PLAN_INVALID', reason: 'run-id', message: 'runId must match /^run_[a-z0-9_]+$/' }
    }
    const stage = createMergeStage(collected.inputs, runId)
    recordMergeReadEvidence(this.#host.home, input.actor, collected.inputs, this.#host.now())
    return { ok: true, runId, stage, inputs: collected.inputs, prompt: collected.inputs.prompt }
  }

  /**
   * Run one authoring round through the live-parent author port, then build the merge plan.
   * Without a wired port this is an honest typed `NEEDS_LIVE_SESSION` (never a fake author/model).
   */
  async runAuthoring(input: MergeAuthoringRunInput): Promise<MergeAuthoringRunResult> {
    if (this.#author === undefined) return { ok: false, code: 'NEEDS_LIVE_SESSION', message: 'merge authoring requires a live parent session (merge.author Job); no live-parent author is wired in this row' }
    let runId: string | undefined
    let owner: { instanceId: string; pid: number } | undefined
    if (this.#author.ownedRun !== true) {
      owner = { instanceId: this.#host.home.instanceId, pid: process.pid }
      const claim = await this.#host.home.run.claim({ kind: 'merge', key: `${input.pair.a}:${input.pair.b}:${input.decision.target}`, owner, ttlMs: 15 * 60_000 })
      if (!claim.claimed || claim.runId === undefined) return { ok: false, code: 'RUN_ACTIVE', message: 'another merge authoring run for this pair/target is still running' }
      runId = claim.runId
    }
    let runStatus: 'succeeded' | 'failed' = 'failed'
    try {
    const claimedRunId = runId ?? input.runId
    const opened = this.openStage({
      actor: input.actor,
      origin: input.origin,
      pair: input.pair,
      target: input.decision.target,
      mode: input.decision.mode,
      ...(claimedRunId === undefined ? {} : { runId: claimedRunId }),
    })
    if (!opened.ok) return { ok: false, code: opened.code, message: opened.message, ...(opened.reason === undefined ? {} : { reason: opened.reason }) }
    const outcome: MergeAuthorOutcome = await this.#author.author({
        runId: opened.runId,
        stage: opened.stage,
        prompt: opened.prompt,
        target: opened.inputs.target.name,
        targetExisted: opened.inputs.target.exists,
        pair: opened.inputs.pair,
        mode: opened.inputs.target.mode,
        actor: input.actor,
        childId: input.childId,
    })
    if (!outcome.ok) return { ok: false, code: outcome.code, message: outcome.message }
    const stagedProposalId = outcome.proposalId
    if (this.#auxModel !== undefined && (this.#auxModel.available?.() ?? true)) {
      const review = await this.#auxModel.review({
        prompt: opened.prompt,
        skillMd: outcome.result.skillMd,
        supportFiles: outcome.result.supportFiles === undefined ? [] : [...outcome.result.supportFiles],
      })
      if (!review.ok) {
        if (stagedProposalId !== undefined) {
          try { await this.#host.home.decide(stagedProposalId, 'reject', { type: 'system' }) } catch { /* author port may already have withdrawn it */ }
        }
        return { ok: false, code: 'AUX_REJECTED', message: review.reason }
      }
    }
    const built = this.planMerge({
      actor: input.actor,
      origin: input.origin,
      decision: input.decision,
      authoring: outcome.result,
      pair: input.pair,
      ...(input.sessionPolicy === undefined ? {} : { sessionPolicy: input.sessionPolicy }),
      ...(input.summary === undefined ? {} : { summary: input.summary }),
      ...(input.now === undefined ? {} : { now: input.now }),
    })
    if (!built.ok) return built
    const plan = withMergeRunId(built.plan, opened.runId ?? input.runId)
    runStatus = 'succeeded'
    return { ...built, plan, stage: opened.stage, inputs: opened.inputs, ...(stagedProposalId === undefined ? {} : { proposalId: stagedProposalId }) }
    } finally {
      if (runId !== undefined && owner !== undefined) {
        await this.#host.home.run.finish(runId, owner, runStatus, {
          kind: 'merge',
          target: input.decision.target,
          pair: [input.pair.a, input.pair.b],
          mode: input.decision.mode,
        })
      }
    }
  }

  /* ---------------- plan / apply / proposal ---------------- */

  planMerge(input: MergePlanInput): MergePlanBuild {
    return buildMergePlan({ home: this.#host.home, config: this.#host.config, now: this.#host.now }, input)
  }

  /**
   * Stage a task-authored merge candidate as a pending Proposal. Used by the optional TaskProposalPort;
   * the Agency task coordinator owns the live-session run and records the returned proposalId.
   */
  async stageMergeJobDraft(draft: { readonly candidate: unknown; readonly runId?: string }, actor: Actor, origin: WriteOrigin): Promise<{ proposalId: string }> {
    const c = draft.candidate as { target?: unknown; content?: unknown; sources?: unknown; supportFiles?: unknown } | null
    if (c === null || typeof c !== 'object' || typeof c.target !== 'string' || typeof c.content !== 'string' || !Array.isArray(c.sources) || c.sources.length !== 2 || !c.sources.every((s) => typeof s === 'string')) {
      throw new EvolutionError('PLAN_INVALID', { field: 'merge-draft', reason: 'target-content-two-sources' })
    }
    const target = c.target
    const sources = c.sources as [string, string]
    const supportFiles = Array.isArray(c.supportFiles)
      ? c.supportFiles.flatMap((item) => {
          if (typeof item !== 'object' || item === null) return []
          const file = item as { path?: unknown; content?: unknown }
          return typeof file.path === 'string' && typeof file.content === 'string' ? [{ path: file.path, content: file.content }] : []
        })
      : []
    const targetExists = this.#host.home.read((reader) => reader.getPath('skills/' + target + '/SKILL.md') !== null)
    const built = this.planMerge({
      actor, origin,
      decision: { shouldMerge: true, mode: targetExists ? 'merge-into-existing' : 'create-umbrella', target, sources: [...sources], rationale: 'merge.author job' },
      authoring: { skillMd: c.content, supportFiles },
      pair: { a: sources[0], b: sources[1] },
    })
    if (!built.ok) throw new EvolutionError('PLAN_INVALID', { reason: 'merge-job-draft', code: built.code, message: built.message })
    const proposed = await this.propose(withMergeRunId(built.plan, draft.runId))
    return { proposalId: proposed.proposalId }
  }

  /** Auto-apply one merge plan (requiresApproval=false); the merge plan handler re-validates. */
  async apply(plan: TxPlan): Promise<TxReceipt> {
    const runId = mergeRunIdOf(plan)
    const stamped = withMergeRunId(plan, runId)
    const receipt = await this.#host.home.apply(stamped, runId === undefined ? {} : { runId })
    if (isModelActor(plan.actor)) {
      try {
        observeTxWrites(this.#host.home, stamped.actor, receipt.txId, this.#host.now())
      } catch {
        // write-observed evidence is advisory; the committed merge stands
      }
    }
    return receipt
  }

  /** Stage one merge plan as a pending Proposal for operator approval. */
  async propose(plan: TxPlan): Promise<{ proposalId: string; runId: string | null }> {
    const proposal = await this.#host.home.propose(withMergeRunId(plan, mergeRunIdOf(plan)))
    return { proposalId: proposal.proposalId, runId: proposal.runId }
  }

  /** Submit according to the plan's approval policy: proposal when approval is required, else apply. */
  async submit(plan: TxPlan): Promise<MergeSubmitResult> {
    if (plan.policy.requiresApproval === true) {
      const proposal = await this.propose(plan)
      return { ok: true, pending: true, proposalId: proposal.proposalId, runId: proposal.runId }
    }
    const receipt = await this.apply(plan)
    return { ok: true, pending: false, txId: receipt.txId, rev: receipt.rev }
  }

  /* ---------------- operator decisions / cancel / undo ---------------- */

  /**
   * Approve or reject a pending merge proposal. Expected refusals are returned as typed
   * `{ok:false, code, message}` (no throws for missing/invalid proposals); a missing session is
   * `SESSION_REQUIRED`. On a successful approve the model actor's write-observed evidence is
   * recorded from the committed tx (`observeTxWrites`).
   */
  async decision(query: { rowId: string; verb: 'approve' | 'reject'; sessionId?: string }): Promise<MergeDecisionResult> {
    const rowId = typeof query?.rowId === 'string' ? query.rowId : ''
    if (rowId === '') return { ok: false, code: 'PLAN_INVALID', message: 'rowId is required' }
    if (query.verb !== 'approve' && query.verb !== 'reject') return { ok: false, code: 'PLAN_INVALID', message: 'verb must be approve or reject' }
    if (typeof query.sessionId !== 'string' || query.sessionId === '') {
      return { ok: false, code: 'SESSION_REQUIRED', message: 'merge decision requires a session (open the merge panel in a session or approve on the approval page)' }
    }
    if (this.#verifyOperatorSession?.(query.sessionId) !== true) return { ok: false, code: 'PROTECTED', message: 'merge decision requires a live operator session' }
    const actor: Actor = { type: 'session', id: query.sessionId }
    try {
      const view = await this.#host.home.decide(rowId, query.verb, actor, { operatorSessionVerified: true })
      if (query.verb === 'approve' && view.status === 'applied') {
        const txId = view.appliedTx
        if (txId !== null) {
          try {
            observeTxWrites(this.#host.home, view.createdBy, txId, this.#host.now())
          } catch {
            // write-observed evidence is advisory; the committed merge stands
          }
        }
        return {
          ok: true,
          message: `合并计划已应用${txId === null ? '' : `（tx ${txId}）`}`,
          ...(txId === null ? {} : { txId }),
          ...(view.runId === null ? {} : { runId: view.runId }),
        }
      }
      if (query.verb === 'reject') return { ok: true, message: '已拒绝合并计划' }
      return { ok: true, message: `合并计划状态：${view.status}` }
    } catch (error) {
      if (isEvolutionError(error)) return { ok: false, code: error.code, message: error.message }
      throw error
    }
  }

  /** Cancel one pending merge proposal (cancel/discard/resume --clear verbs). */
  async cancel(rowId: string): Promise<MergeDecisionResult> {
    if (typeof rowId !== 'string' || rowId === '') return { ok: false, code: 'PLAN_INVALID', message: 'rowId is required' }
    try {
      const view = await this.#host.home.decide(rowId, 'cancel', { type: 'system' })
      return { ok: true, message: `已取消待批合并计划（status=${view.status}）` }
    } catch (error) {
      if (isEvolutionError(error)) return { ok: false, code: error.code, message: error.message }
      throw error
    }
  }

  /**
   * Undo one merge transaction as a whole through HistoryService's builtin `undo` plan
   * (`buildUndoPlan` + `history`'s validator add `merge.undone`; target/sources/archives restored).
   * `runId` resolves a run's A tx; if it names an existing tx id directly it is used as `txId`.
   */
  async undo(input: { runId?: string; txId?: string; actor: Actor; reason?: string }): Promise<MergeUndoResult> {
    try {
      const build = this.#host.home.read((reader) => {
        let target: { txId?: string; runId?: string } = {}
        if (input.txId !== undefined) target = { txId: input.txId }
        else if (input.runId !== undefined) target = reader.getTx(input.runId) !== null ? { txId: input.runId } : { runId: input.runId }
        return buildUndoPlan({ reader, paths: this.#host.paths }, {
          actor: input.actor,
          ...target,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
        })
      })
      if (build.kind === 'noop') return { ok: false, code: 'NOOP', message: build.reason ?? 'nothing to undo' }
      const plan = build.plan
      if (plan === undefined) return { ok: false, code: 'UNDO_UNAVAILABLE', message: 'undo plan is missing' }
      const receipt = await this.#host.home.apply(plan)
      const undoOf = typeof plan.meta?.undoOf === 'string' ? plan.meta.undoOf : undefined
      return { ok: true, message: '已撤销合并事务', txId: receipt.txId, ...(undoOf === undefined ? {} : { undoOf }), rev: receipt.rev }
    } catch (error) {
      if (isEvolutionError(error)) return { ok: false, code: error.code, message: error.message }
      throw error
    }
  }

  /* ---------------- command surface ---------------- */

  /** `/evolution merge <raw>` forwarding: parses verbs and returns stdout-style text. */
  async run(rawInput: string, opts: { agent?: unknown; signal?: AbortSignal } = {}): Promise<string> {
    return await runMergeCommand(this, rawInput, opts)
  }

}

export type { MergeCommandDiscovery, MergeCommandStatus }
