/**
 * SkillWriteService — the `skill_manage` 13-action tool entry over the G1b write
 * policy (28 §5.3/§5.5/§6.4; DCR-G1b-04/05).
 *
 * Every mutating action becomes a real `TxPlan` (built by `SkillPlanBuilders` /
 * `ArchiveService` / `ExtractService`, also exposed as `planCreate`, ... here), is
 * pre-flighted read-only through the registered WritePolicy handlers, and is then
 * staged with `home.propose` (approval gate) or applied with `home.apply`; a model
 * actor's committed writes are recorded as write-observed evidence. Noop results
 * never call apply and never write a tx. Confirmation (`userQuestions.ask` port)
 * is a tool-entry gate only: foreground create / bare archive may prompt; an
 * unavailable prompt proceeds with a warning.
 *
 * Actions: review, list, create, update, patch (body/section/support),
 * write_file, remove_file, pin, unpin, delete (archive), restructure, extract,
 * feedback (B state write through `home.state`).
 */
import { EvolutionError, type ErrorCode } from '../../shared/errors.ts'
import type { EditRoundContext } from '../../shared/contract.ts'
import type { Actor, TxPlan } from '../../kernel/plan.ts'
import type { DomainHost } from '../policy/ports.ts'
import { resolveConfirm } from '../policy/confirm.ts'
import { isModelActor } from '../policy/read-ledger.ts'
import { observeWriteOutcome } from './write-shared.ts'
import { isSkillName } from './skill-identity.ts'
import { assertWriteOrigin, clipSummary, type PlanBuild, type WriteOrigin } from './plan-common.ts'
import { SkillService } from './skill-service.ts'
import { ArchiveService } from './archive-service.ts'
import { ExtractService } from './extract-service.ts'
import { FeedbackService } from './feedback-service.ts'
import {
  SkillPlanBuilders,
  type CreateInput,
  type DeleteInput,
  type PatchInput,
  type PatchSection,
  type PinInput,
  type RemoveFileInput,
  type RestructureArg,
  type RestructureInput,
  type UpdateInput,
  type WriteFileInput,
} from './skill-plan-builders.ts'
import {
  assertGraphemeBudget,
  planInvalid,
  readConfirmSettings,
  readSummaryLimit,
} from './write-shared.ts'

export const SKILL_ACTIONS = ['review', 'list', 'inspect', 'create', 'update', 'patch', 'delete', 'write_file', 'remove_file', 'restructure', 'extract', 'feedback', 'pin', 'unpin'] as const
export type SkillAction = (typeof SKILL_ACTIONS)[number]

/** Action names exposed to the tool schema (old `SKILL_ACTION_IDS`). */
export function isSkillAction(value: unknown): value is SkillAction {
  return typeof value === 'string' && (SKILL_ACTIONS as readonly string[]).includes(value)
}

/** Required parameters per action (shared by the tool schema and this service's checks). */
export const SKILL_ACTION_REQUIRED_FIELDS: Readonly<Record<SkillAction, readonly string[]>> = {
  review: [],
  list: [],
  inspect: [],
  create: ['name', 'content'],
  update: ['name', 'content'],
  patch: ['name'],
  delete: ['name'],
  write_file: ['name', 'file_path', 'file_content'],
  remove_file: ['name', 'file_path'],
  restructure: ['name', 'restructure'],
  extract: ['name'],
  feedback: ['name', 'problem'],
  pin: ['name'],
  unpin: ['name'],
}

export interface SkillWriteContext {
  actor: Actor
  origin: WriteOrigin
  sessionPolicy?: 'never' | 'ask' | undefined
  signal?: AbortSignal | undefined
  /** Execution-round provenance resolved at the tool entry (or ambient aux context); optional for non-model/direct callers. */
  provenance?: EditRoundContext | undefined
}

export interface SkillManageRequest extends SkillWriteContext {
  args: Record<string, unknown>
  /** Proposal a restaged write originates from (set by the approval route). */
  restagedFrom?: string | undefined
}

export interface SkillManageResult {
  ok: true
  action: SkillAction
  message: string
  skills: string[]
  noop?: boolean
  pending?: boolean
  proposalId?: string
  proposal_id?: string
  txId?: string
  rev?: number
  warning?: 'CONFIRM_UNAVAILABLE'
  warnings?: string[]
  source?: string
  target?: string
  feedbackId?: string
}

/* ------------------------------------------------------------------ */
/* Argument helpers (raw tool args → typed values)                     */
/* ------------------------------------------------------------------ */

function requireNameValue(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') throw planInvalid('args-name', { name: typeof raw === 'string' ? raw : null })
  const name = raw.trim()
  if (!isSkillName(name)) throw planInvalid('args-name', { name })
  return name
}

function optString(args: Record<string, unknown>, field: string): string | undefined {
  const raw = args[field]
  if (raw === undefined) return undefined
  if (typeof raw !== 'string') throw planInvalid('args-type', { field })
  return raw
}

function requireString(args: Record<string, unknown>, field: string): string {
  const raw = args[field]
  if (typeof raw !== 'string') throw planInvalid('args-missing', { field })
  return raw
}

function optBool(args: Record<string, unknown>, field: string): boolean | undefined {
  const raw = args[field]
  if (raw === undefined) return undefined
  if (typeof raw !== 'boolean') throw planInvalid('args-type', { field })
  return raw
}

function sectionArg(raw: unknown): PatchSection | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw planInvalid('args-section')
  const obj = raw as Record<string, unknown>
  if (typeof obj.heading !== 'string' || obj.heading.trim() === '' || typeof obj.content !== 'string') throw planInvalid('args-section', { reason: 'heading-and-content-required' })
  if ((obj.start === undefined) !== (obj.end === undefined)) throw planInvalid('args-section', { reason: 'anchor-pair' })
  if (obj.start !== undefined && (typeof obj.start !== 'string' || typeof obj.end !== 'string' || obj.start === '' || obj.end === '')) throw planInvalid('args-section', { reason: 'anchor-type' })
  return {
    heading: obj.heading,
    content: obj.content,
    ...(typeof obj.start === 'string' ? { start: obj.start } : {}),
    ...(typeof obj.end === 'string' ? { end: obj.end } : {}),
  }
}

function movesArg(raw: unknown): RestructureArg[] {
  if (raw === undefined) throw planInvalid('args-missing', { field: 'restructure' })
  if (!Array.isArray(raw) || raw.length === 0) throw planInvalid('args-restructure', { reason: 'non-empty-array-required' })
  return raw.map((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw planInvalid('args-restructure', { index })
    const obj = item as Record<string, unknown>
    if (typeof obj.heading !== 'string' || obj.heading.trim() === '') throw planInvalid('args-restructure', { index, field: 'heading' })
    if (typeof obj.to_file !== 'string' || obj.to_file === '') throw planInvalid('args-restructure', { index, field: 'to_file' })
    if (obj.start !== undefined && typeof obj.start !== 'string') throw planInvalid('args-restructure', { index, field: 'start' })
    if (obj.end !== undefined && typeof obj.end !== 'string') throw planInvalid('args-restructure', { index, field: 'end' })
    return {
      heading: obj.heading,
      to_file: obj.to_file,
      ...(typeof obj.start === 'string' ? { start: obj.start } : {}),
      ...(typeof obj.end === 'string' ? { end: obj.end } : {}),
    }
  })
}

function absorbedArg(args: Record<string, unknown>): string | undefined {
  const raw = optString(args, 'absorbed_into')
  const trimmed = raw?.trim() ?? ''
  if (trimmed === '') return undefined
  if (!isSkillName(trimmed)) throw planInvalid('args-absorbed-into', { absorbedInto: trimmed })
  return trimmed
}

interface BuildCtx {
  actor: Actor
  origin: WriteOrigin
  sessionPolicy?: 'never' | 'ask' | undefined
}

export class SkillWriteService {
  readonly #host: DomainHost
  readonly #builders: SkillPlanBuilders
  readonly skills: SkillService
  readonly archive: ArchiveService
  readonly extract: ExtractService

  constructor(host: DomainHost) {
    this.#host = host
    this.skills = new SkillService(host)
    this.archive = new ArchiveService(host)
    this.extract = new ExtractService(host, this.skills)
    this.#builders = new SkillPlanBuilders(host, this.skills, this.archive)
  }

  /* ---------------- plan builders (thin delegates; see skill-plan-builders.ts) ---------------- */

  planCreate(input: CreateInput): PlanBuild { return this.#builders.planCreate(input) }
  planUpdate(input: UpdateInput): PlanBuild { return this.#builders.planUpdate(input) }
  planPatch(input: PatchInput): PlanBuild { return this.#builders.planPatch(input) }
  planWriteSupport(input: WriteFileInput): PlanBuild { return this.#builders.planWriteSupport(input) }
  planRemoveSupport(input: RemoveFileInput): PlanBuild { return this.#builders.planRemoveSupport(input) }
  planPin(input: PinInput, pinned: boolean): PlanBuild { return this.#builders.planPin(input, pinned) }
  planRestructure(input: RestructureInput): PlanBuild { return this.#builders.planRestructure(input) }
  planDelete(input: DeleteInput): PlanBuild { return this.#builders.planDelete(input) }

  /* ---------------- execute ---------------- */

  /**
   * Run one `skill_manage` call: argument checks, read-only actions, plan build
   * (+ noop), read-only preflight through WritePolicy, tool-entry confirmation
   * (foreground create / bare archive), then apply or propose by approval gate.
   */
  async execute(request: SkillManageRequest): Promise<SkillManageResult> {
    const args = request.args
    if (typeof args !== 'object' || args === null || Array.isArray(args)) throw planInvalid('args-shape')
    const rawAction = (args as Record<string, unknown>).action
    if (!isSkillAction(rawAction)) throw new EvolutionError('UNKNOWN_ACTION', { action: typeof rawAction === 'string' ? rawAction : null })
    const action = rawAction
    const actor = request.actor
    const origin = assertWriteOrigin(actor, request.origin)
    const ctx: BuildCtx = { actor, origin, ...(request.sessionPolicy === undefined ? {} : { sessionPolicy: request.sessionPolicy }) }
    if (action === 'list') {
      const skills = this.skills.list()
      return { ok: true, action, message: skills.length === 0 ? '没有找到技能。' : `已列出 ${skills.length} 个技能：${skills.join('、')}`, skills }
    }
    if (action === 'review') return { ok: true, action, message: this.skills.reviewText(), skills: [] }
    if (action === 'inspect') {
      const name = optString(args, 'name')
      if (name === undefined) {
        const summaries = this.skills.listSummaries()
        return { ok: true, action, message: JSON.stringify({ skills: summaries, count: summaries.length }), skills: summaries.map((summary) => summary.name) }
      }
      const doc = this.skills.readDoc(name)
      if (doc === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: name })
      const listing = this.skills.listSupportFiles(name)
      const supportFiles = listing.kind === 'present'
        ? listing.files.map((rel) => ({ path: rel, text: this.skills.readSupport(name, rel) }))
        : []
      return { ok: true, action, message: JSON.stringify({ name, doc: { hash: doc.hash, content: doc.content }, supportFiles, supportListing: listing.kind }), skills: [name] }
    }
    if (action === 'feedback') return this.#feedback(args, ctx)
    if (action === 'extract') return this.#extract(args, ctx, request.provenance)

    const built = this.#build(action, args, ctx)
    if (built.noop === true) return { ok: true, action, message: built.message, skills: [], noop: true }
    const plan = built.plan
    this.#attachProvenance(plan, request.provenance)
    const warnings = Array.isArray(built.extra?.warnings) ? (built.extra.warnings as string[]) : undefined
    this.#preflight(plan)

    let warning: 'CONFIRM_UNAVAILABLE' | undefined
    if (action === 'create' || action === 'delete') {
      const name = requireNameValue(args.name)
      const absorbed = action === 'delete' ? absorbedArg(args) : undefined
      const settings = readConfirmSettings(this.#host.config, origin, request.sessionPolicy)
      const resolution = await resolveConfirm({
        settings,
        action: action === 'create' ? 'create' : 'archive',
        skillId: name,
        reason: action === 'create' ? `创建技能「${name}」` : `归档（删除）技能「${name}」`,
        ...(absorbed === undefined ? {} : { absorbedInto: absorbed }),
        port: this.#host.confirm,
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      })
      if (resolution.warning === 'CONFIRM_UNAVAILABLE') {
        warning = 'CONFIRM_UNAVAILABLE'
        this.#host.diagnostics.record('confirm', { code: 'confirm.unavailable', detail: name })
      }
    }

    if (plan.policy.requiresApproval === true || plan.policy.pendingOnly === true) {
      plan.meta = { ...(plan.meta ?? {}), restage: { action, args } }
      const proposal = await this.#host.home.propose(plan)
      return {
        ok: true, action,
        message: `已提交待审批（proposal_id: ${proposal.proposalId}）；批准后生效。`,
        skills: [], pending: true, proposalId: proposal.proposalId,
        ...(warning === undefined ? {} : { warning }),
        ...(warnings === undefined ? {} : { warnings }),
      }
    }
    const receipt = await this.#host.home.apply(plan)
    observeWriteOutcome(this.#host.home, actor, receipt.files, this.#host.now())
    return {
      ok: true,
      action,
      message: built.message,
      skills: [],
      txId: receipt.txId,
      rev: receipt.rev,
      ...(warning === undefined ? {} : { warning }),
      ...(warnings === undefined ? {} : { warnings }),
    }
  }

  /** Rebuild a staged skill write from its original args against current content and stage it again as the operator. */
  async restage(request: SkillManageRequest): Promise<SkillManageResult> {
    const args = request.args
    const rawAction = (args as Record<string, unknown>).action
    if (!isSkillAction(rawAction) || rawAction === 'review' || rawAction === 'list' || rawAction === 'inspect' || rawAction === 'feedback' || rawAction === 'extract') {
      throw new EvolutionError('UNKNOWN_ACTION', { action: typeof rawAction === 'string' ? rawAction : null })
    }
    const action = rawAction
    const actor = request.actor
    const origin = assertWriteOrigin(actor, request.origin)
    const ctx: BuildCtx = { actor, origin, ...(request.sessionPolicy === undefined ? {} : { sessionPolicy: request.sessionPolicy }) }
    const built = this.#build(action, args, ctx)
    if (built.noop === true) throw new EvolutionError('PLAN_INVALID', { reason: 'restage-noop' })
    const plan = built.plan
    plan.policy = { ...plan.policy, requiresApproval: true, pendingOnly: false }
    plan.meta = {
      ...(plan.meta ?? {}), restage: { action, args },
      ...(request.provenance === undefined ? {} : { editRound: request.provenance }),
      ...(request.restagedFrom === undefined ? {} : { restagedFrom: request.restagedFrom }),
    }
    this.#preflight(plan)
    const proposal = await this.#host.home.propose(plan)
    return {
      ok: true, action,
      message: `已重新暂存（proposal_id: ${proposal.proposalId}）；批准后生效。`,
      skills: [], pending: true, proposalId: proposal.proposalId,
    }
  }

  /** `extract` resume wrapper (second step); the only path that may auto-approve (DCR-G1b-04). */
  async resumeExtract(proposalId: string, ctx: SkillWriteContext): Promise<SkillManageResult> {
    const result = await this.extract.resume({
      actor: ctx.actor,
      origin: assertWriteOrigin(ctx.actor, ctx.origin),
      proposalId,
      ...(ctx.sessionPolicy === undefined ? {} : { sessionPolicy: ctx.sessionPolicy }),
    })
    return {
      ok: true,
      action: 'extract',
      message: result.message,
      skills: result.skills,
      proposalId: result.proposalId,
      proposal_id: result.proposal_id,
      pending: result.pending,
      source: result.source,
      target: result.target,
      ...(result.txId === undefined ? {} : { txId: result.txId }),
      ...(result.rev === undefined ? {} : { rev: result.rev }),
    }
  }

  /* ---------------- internals ---------------- */

  #preflight(plan: TxPlan): void {
    const report = this.#host.home.validatePlan(plan, 'plan')
    if (report.ok) return
    const issue = report.issues[0]
    if (issue === undefined) throw planInvalid('preflight')
    throw new EvolutionError(issue.code as ErrorCode, issue.params ?? {}, issue.message)
  }

  #summary(args: Record<string, unknown>, action: SkillAction, ctx: BuildCtx, fallback: string): string {
    const raw = optString(args, 'summary')
    const limit = readSummaryLimit(this.#host.config)
    if (raw !== undefined) {
      if (raw.trim() === '') throw planInvalid('summary-empty')
      if (/[\r\n]/.test(raw)) throw planInvalid('summary-multiline')
      assertGraphemeBudget(raw, limit, 'summary')
      return raw.trim()
    }
    const structural = action === 'patch' || action === 'restructure' || action === 'extract' || action === 'delete'
    if (structural && isModelActor(ctx.actor)) throw planInvalid('summary-required', { action })
    return clipSummary(fallback, limit)
  }

  #build(action: Exclude<SkillAction, 'review' | 'list' | 'feedback' | 'extract'>, args: Record<string, unknown>, ctx: BuildCtx): PlanBuild {
    switch (action) {
      case 'create': {
        const name = requireNameValue(args.name)
        const content = requireString(args, 'content')
        return this.planCreate({ ...ctx, name, content, summary: this.#summary(args, action, ctx, `created ${name}`) })
      }
      case 'update': {
        const name = requireNameValue(args.name)
        const content = requireString(args, 'content')
        return this.planUpdate({ ...ctx, name, content, summary: this.#summary(args, action, ctx, `updated ${name}`) })
      }
      case 'patch': {
        const name = requireNameValue(args.name)
        const filePath = optString(args, 'file_path')
        const section = sectionArg(args.section)
        const oldString = optString(args, 'old_string')
        const newString = optString(args, 'new_string')
        const replaceAll = optBool(args, 'replace_all')
        if (section !== undefined && filePath !== undefined && filePath !== '') throw planInvalid('args-mutex', { fields: ['section', 'file_path'] })
        const fallback = `patched ${name}${filePath === undefined || filePath === '' ? '' : ' ' + filePath}`
        return this.planPatch({
          ...ctx,
          name,
          ...(filePath === undefined ? {} : { file_path: filePath }),
          ...(oldString === undefined ? {} : { old_string: oldString }),
          ...(newString === undefined ? {} : { new_string: newString }),
          ...(replaceAll === undefined ? {} : { replace_all: replaceAll }),
          ...(section === undefined ? {} : { section }),
          summary: this.#summary(args, action, ctx, fallback),
        })
      }
      case 'write_file': {
        const name = requireNameValue(args.name)
        const filePath = requireString(args, 'file_path')
        const content = requireString(args, 'file_content')
        return this.planWriteSupport({ ...ctx, name, file_path: filePath, file_content: content, summary: this.#summary(args, action, ctx, `wrote ${filePath}`) })
      }
      case 'remove_file': {
        const name = requireNameValue(args.name)
        const filePath = requireString(args, 'file_path')
        return this.planRemoveSupport({ ...ctx, name, file_path: filePath, summary: this.#summary(args, action, ctx, `removed ${filePath}`) })
      }
      case 'pin':
      case 'unpin': {
        const name = requireNameValue(args.name)
        return this.planPin({ ...ctx, name }, action === 'pin')
      }
      case 'restructure': {
        const name = requireNameValue(args.name)
        const moves = movesArg(args.restructure)
        return this.planRestructure({ ...ctx, name, moves, summary: this.#summary(args, action, ctx, `restructured ${name}`) })
      }
      case 'delete': {
        const name = requireNameValue(args.name)
        const absorbed = absorbedArg(args)
        const fallback = absorbed === undefined ? `archived ${name}` : `Consolidated into ${absorbed}`
        return this.planDelete({
          ...ctx,
          name,
          ...(absorbed === undefined ? {} : { absorbed_into: absorbed }),
          summary: this.#summary(args, action, ctx, fallback),
        })
      }
      default:
        throw new EvolutionError('UNKNOWN_ACTION', { action: action as string })
    }
  }

  async #extract(args: Record<string, unknown>, ctx: BuildCtx, provenance?: EditRoundContext): Promise<SkillManageResult> {
    if (ctx.origin === 'background_review') throw planInvalid('extract-not-in-background-review')
    const proposalRaw = optString(args, 'proposal_id')
    if (proposalRaw !== undefined && proposalRaw.trim() !== '') {
      if (args.extract !== undefined || args.outcome !== undefined || args.owner_covers !== undefined) throw planInvalid('args-mutex', { fields: ['proposal_id', 'extract'] })
      return this.resumeExtract(proposalRaw.trim(), ctx)
    }
    const name = requireNameValue(args.name)
    const items = args.extract
    if (items === undefined) throw planInvalid('args-missing', { field: 'extract' })
    if (!Array.isArray(items) || items.length === 0) throw planInvalid('extract-empty')
    const outcome = args.outcome
    if (outcome !== undefined && outcome !== 'extract' && outcome !== 'mixed') throw planInvalid('extract-outcome', { outcome: String(outcome) })
    const ownerCovers = optBool(args, 'owner_covers')
    const summary = this.#summary(args, 'extract', ctx, 'extracted')
    const result = await this.extract.propose({
      actor: ctx.actor,
      origin: ctx.origin,
      ...(ctx.sessionPolicy === undefined ? {} : { sessionPolicy: ctx.sessionPolicy }),
      ...(provenance === undefined ? {} : { provenance }),
      source: name,
      items,
      ...(outcome === undefined ? {} : { outcome }),
      ...(ownerCovers === undefined ? {} : { ownerCovers }),
      summary,
    })
    return {
      ok: true,
      action: 'extract',
      message: result.message,
      skills: result.skills,
      proposalId: result.proposalId,
      proposal_id: result.proposal_id,
      pending: result.pending,
      source: result.source,
      target: result.target,
      ...(result.warnings === undefined ? {} : { warnings: result.warnings }),
    }
  }

  async #feedback(args: Record<string, unknown>, ctx: BuildCtx): Promise<SkillManageResult> {
    const name = requireNameValue(args.name)
    const note = optString(args, 'note')
    const svc = new FeedbackService(this.#host.home, { config: this.#host.config, now: this.#host.now })
    const result = await svc.record({ skillId: name, problem: args.problem, ...(note === undefined ? {} : { note }), source: 'skill', actor: ctx.actor, rating: args.rating })
    return { ok: true, action: 'feedback', message: `已记录对「${name}」的报错反馈。`, skills: [], txId: result.txId, rev: result.rev, feedbackId: result.feedbackId }
  }

  #attachProvenance(plan: TxPlan, provenance: EditRoundContext | undefined): void {
    if (provenance === undefined) return
    plan.meta = { ...(plan.meta ?? {}), editRound: provenance }
  }
}
