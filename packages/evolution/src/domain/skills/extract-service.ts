/**
 * ExtractService — the two-step `skill.extract` write path (28 §3.3; DCR-G1b-04).
 *
 * Step 1 (`propose`): build the pure `ExtractPlanDraft` from a snapshot of the
 * current source/target/support state, project the documents, and stage a
 * `skill.extract` TxPlan via `home.propose` (`pendingOnly: true`; `requiresApproval`
 * from the approval config). Nothing is written; callers receive `proposalId` /
 * `proposal_id`.
 *
 * Step 2 (`resume`): validate the stored proposal and — ONLY when it is
 * `kind='skill.extract'`, `status='pending'`, `applicable`, `created_by` equals the
 * calling model actor, `policy.requiresApproval === false`, `policy.pendingOnly ===
 * true` and approval is not switched on — call `home.decide(proposalId, 'approve',
 * actor)`. This is the single domain call to `home.decide` (DCR-G1b-04). With
 * approval on (or any other actor/kind/state) the call returns pending/refuses and
 * never approves. A target-support baseline change surfaces as `SUPPORT_CHANGED`.
 *
 * External support files are never read from disk here (domain has no fs): callers
 * may pass already-validated `ExternalSupportFile`s in `propose`'s `external`.
 */
import { sha256Hex } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import type { Actor, ContentOp, FileDiff, InputRef, ProposalView, TxPlan } from '../../kernel/plan.ts'
import type { HomeReader } from '../../kernel/read.ts'
import type { DomainHost } from '../policy/ports.ts'
import { inputRef, skillResource, supportResource, skillPath, supportPath } from '../policy/read-ledger.ts'
import {
  planExtract,
  projectExtractBodies,
  type ExternalSupportFile,
  type ExtractOutcome,
  type ExtractPlanDraft,
  type OwnerDecision,
} from './extract-plan.ts'
import { normalizeHeading } from './document-body.ts'
import { readSkillDoc, skillMdOnDisk } from './skill-doc.ts'
import { isSkillName } from './skill-identity.ts'
import {
  clipSummary,
  contentDiff,
  makePlan,
  skillChanged,
  type WriteOrigin,
} from './plan-common.ts'
import { SkillService } from './skill-service.ts'
import { planInvalid, readSummaryLimit, requiresApprovalForExtract } from './write-shared.ts'
import { observeTxWrites } from './write-policy.ts'

/** One `skill_manage extract` item (tool parameter names). */
export interface ExtractRequestArg {
  heading?: unknown
  start?: unknown
  end?: unknown
  to_skill?: unknown
  to_heading?: unknown
}

export interface ExtractProposeInput {
  actor: Actor
  origin: WriteOrigin
  sessionPolicy?: 'never' | 'ask' | undefined
  source: string
  items: readonly unknown[]
  outcome?: 'extract' | 'mixed' | undefined
  ownerCovers?: boolean | undefined
  summary?: string | undefined
  external?: readonly ExternalSupportFile[] | undefined
}

export interface ExtractResumeInput {
  actor: Actor
  origin: WriteOrigin
  sessionPolicy?: 'never' | 'ask' | undefined
  proposalId: string
}

export interface ExtractResult {
  ok: true
  message: string
  skills: string[]
  proposalId: string
  proposal_id: string
  pending: boolean
  source: string
  target: string
  /** Applied transaction (resume only). */
  txId?: string
  rev?: number
  warnings?: string[]
}

interface SkillEntry {
  text: string
  hash: string
  body: string
}

interface SupportEntry {
  text: string
  hash: string
}

interface MovedSource {
  from: string
  to: string
  text: string
  hash: string
}

interface ExclusiveBefore {
  from: string
  text: string
  hash: string
}

/** Everything the plan assembly needs, read inside one transaction snapshot. */
interface ExtractSnapshot {
  src: SkillEntry
  tgt: SkillEntry
  draft: ExtractPlanDraft
  sourceAfter: string
  targetAfter: string
  movedSource: MovedSource[]
  exclusiveBefore: ExclusiveBefore[]
  targetBefore: Map<string, SupportEntry | null>
}

function readSkillEntry(reader: HomeReader, id: string): SkillEntry | null {
  const row = reader.getPath(skillPath(id))
  if (row === null || row.deleted || row.contentHash === null) return null
  const content = reader.getContent(row.contentHash)
  if (content === null || content.text === null) return null
  const doc = readSkillDoc(content.text)
  return { text: content.text, hash: row.contentHash, body: doc?.body ?? content.text }
}

function readSupportEntry(reader: HomeReader, id: string, rel: string): SupportEntry | null {
  const row = reader.getPath(supportPath(id, rel))
  if (row === null || row.deleted || row.contentHash === null) return null
  const content = reader.getContent(row.contentHash)
  if (content === null || content.text === null) return null
  return { text: content.text, hash: row.contentHash }
}

/** Map pure-plan refusal codes to the domain error table (28 §1.3; messages stay diagnostics). */
function extractRefusal(code: string, message: string, extra: Record<string, unknown> = {}): EvolutionError {
  if (code === 'owner-gap-mismatch' || code === 'owner-gap-needed-owner' || code === 'owner-not-covered') {
    return new EvolutionError('EXTRACT_OWNER_GAP', { reason: code, ...extra }, message)
  }
  if (code === 'target-missing') return new EvolutionError('EXTRACT_TARGET_MISSING', { ...extra }, message)
  if (code === 'external-target-unsafe' || code === 'external-collision' || code === 'external-ref-not-selected') {
    return new EvolutionError('EXTRACT_EXTERNAL_UNSAFE', { reason: code, ...extra }, message)
  }
  return new EvolutionError('PLAN_INVALID', { reason: code, ...extra }, message)
}

interface ParsedExtractArgs {
  target: string
  requests: Array<{ heading: string; start?: string | undefined; end?: string | undefined }>
  outcome: ExtractOutcome
}

function parseExtractArgs(source: string, items: readonly unknown[], outcome: unknown): ParsedExtractArgs {
  if (!isSkillName(source)) throw planInvalid('args-name', { name: source })
  if (!Array.isArray(items) || items.length === 0) throw planInvalid('extract-empty')
  if (items.length > 32) throw planInvalid('extract-too-many', { count: items.length })
  if (outcome !== undefined && outcome !== 'extract' && outcome !== 'mixed') throw planInvalid('extract-outcome', { outcome: String(outcome) })
  const requests: ParsedExtractArgs['requests'] = []
  let target = ''
  for (const raw of items) {
    const item = (typeof raw === 'object' && raw !== null ? raw : {}) as ExtractRequestArg
    const heading = typeof item.heading === 'string' ? normalizeHeading(item.heading) : ''
    const toSkill = typeof item.to_skill === 'string' ? item.to_skill.trim() : ''
    if (heading === '' || toSkill === '') throw planInvalid('extract-item', { reason: 'heading-and-to-skill-required' })
    if (!isSkillName(toSkill)) throw planInvalid('extract-item', { reason: 'to-skill-invalid', toSkill })
    if (target === '') target = toSkill
    if (target !== toSkill) throw planInvalid('extract-item', { reason: 'single-target', target, toSkill })
    if (item.to_heading !== undefined) {
      const toHeading = typeof item.to_heading === 'string' ? normalizeHeading(item.to_heading) : ''
      if (toHeading !== heading) throw planInvalid('extract-item', { reason: 'to-heading-unsupported', heading, toHeading })
    }
    const start = item.start
    const end = item.end
    if ((start === undefined) !== (end === undefined)) throw planInvalid('extract-item', { reason: 'anchor-pair', heading })
    if (start !== undefined && (typeof start !== 'string' || typeof end !== 'string' || start === '' || end === '')) throw planInvalid('extract-item', { reason: 'anchor-type', heading })
    requests.push({ heading, ...(typeof start === 'string' ? { start } : {}), ...(typeof end === 'string' ? { end } : {}) })
  }
  if (target === source) throw planInvalid('extract-source-equals-target', { source })
  return { target, requests, outcome: outcome ?? 'extract' }
}

/** Snapshot the source/target/support state and compute the pure extract draft + projected documents. */
function readExtractSnapshot(
  reader: HomeReader,
  skill: SkillService,
  input: ExtractProposeInput,
  source: string,
  target: string,
  parsed: ParsedExtractArgs,
): ExtractSnapshot {
  const src = readSkillEntry(reader, source)
  if (src === null || readSkillDoc(src.text) === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: source })
  if (src.body.trim() === '') throw new EvolutionError('SKILL_INVALID', { reason: 'frontmatter', skillId: source })
  const tgt = readSkillEntry(reader, target)
  if (tgt === null || input.ownerCovers !== true) {
    throw new EvolutionError('EXTRACT_OWNER_GAP', {
      source,
      target,
      neededOwner: target,
      reason: tgt === null ? 'target-missing' : 'owner-not-covered',
    })
  }
  if (readSkillDoc(tgt.text) === null) throw new EvolutionError('SKILL_INVALID', { reason: 'frontmatter', skillId: target })
  const sourceListing = skill.supportListingOf(reader, source)
  const targetListing = skill.supportListingOf(reader, target)
  if (sourceListing.kind === 'unknown' || targetListing.kind === 'unknown') throw planInvalid('support-unknown', { source, target })
  const targetSupport: Record<string, string | null> = {}
  for (const rel of targetListing.files) targetSupport[rel] = readSupportEntry(reader, target, rel)?.text ?? null
  const owner: OwnerDecision = { mode: 'covered', name: target, triggerCovers: true, outcomeCovers: true, reason: 'explicit target' }
  const planned = planExtract({
    body: src.body,
    sourceName: source,
    targetName: target,
    targetExists: true,
    outcome: parsed.outcome,
    owner,
    requests: parsed.requests,
    sourceFiles: sourceListing.files,
    targetFiles: targetListing.files,
    external: input.external ?? [],
    targetSupport,
    sourceMd: src.text,
    targetMd: tgt.text,
  })
  if (!planned.ok) throw extractRefusal(planned.code, planned.message, { source, target })
  const draft = planned.plan
  const projected = projectExtractBodies(draft, src.text, tgt.text)
  if (!projected.ok) throw planInvalid('extract-projection', { code: projected.code, message: projected.message })
  const movedSource: MovedSource[] = []
  for (const move of [...draft.support.exclusive, ...draft.support.shared]) {
    const cur = readSupportEntry(reader, source, move.from)
    if (cur === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: source, path: move.from })
    movedSource.push({ from: move.from, to: move.to, text: cur.text, hash: cur.hash })
  }
  const exclusiveBefore: ExclusiveBefore[] = []
  for (const move of draft.support.exclusive) {
    const cur = readSupportEntry(reader, source, move.from)
    if (cur === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: source, path: move.from })
    exclusiveBefore.push({ from: move.from, text: cur.text, hash: cur.hash })
  }
  const targetBefore = new Map<string, SupportEntry | null>()
  for (const anchor of draft.targetSupportAnchors) targetBefore.set(anchor.to, readSupportEntry(reader, target, anchor.to))
  return {
    src,
    tgt,
    draft,
    sourceAfter: skillMdOnDisk(projected.projection.sourceAfter),
    targetAfter: skillMdOnDisk(projected.projection.targetAfter),
    movedSource,
    exclusiveBefore,
    targetBefore,
  }
}

interface ExtractPlanParts {
  ops: ContentOp[]
  inputs: InputRef[]
  preview: FileDiff[]
  targetHash: string
  sourceHash: string
}

/** Assemble the tx ops/inputs/preview from one snapshot (target supports → target SKILL → source deletes → source SKILL). */
function buildExtractPlanParts(source: string, target: string, snap: ExtractSnapshot): ExtractPlanParts {
  const { src, tgt, draft, sourceAfter, targetAfter, movedSource, exclusiveBefore, targetBefore } = snap
  const ops: ContentOp[] = []
  const preview: FileDiff[] = []
  const inputs: InputRef[] = [
    inputRef(skillResource(source), src.hash, [skillPath(source)]),
    inputRef(skillResource(target), tgt.hash, [skillPath(target)]),
  ]
  const supportText = new Map<string, string>()
  for (const move of movedSource) {
    supportText.set(move.to, move.text)
    inputs.push(inputRef(supportResource(source, move.from), move.hash, [supportPath(source, move.from)]))
  }
  for (const file of draft.support.external) {
    if (typeof file.content !== 'string') throw planInvalid('extract-external-content', { to: file.to })
    supportText.set(file.to, file.content)
  }
  for (const anchor of draft.targetSupportAnchors) {
    const content = supportText.get(anchor.to)
    if (content === undefined) throw planInvalid('extract-supports', { to: anchor.to })
    const before = targetBefore.get(anchor.to) ?? null
    const hash = sha256Hex(content)
    ops.push({ op: 'write', path: supportPath(target, anchor.to), pathKind: 'support', content: { kind: 'support', hash, text: content }, expectedBefore: anchor.expectedHash })
    preview.push(contentDiff(supportPath(target, anchor.to), before === null ? null : { hash: before.hash, text: before.text }, { hash, text: content }))
    if (anchor.expectedHash !== null) {
      if (before === null) throw planInvalid('extract-anchors', { to: anchor.to })
      inputs.push(inputRef(supportResource(target, anchor.to), before.hash, [supportPath(target, anchor.to)]))
    }
  }
  const targetHash = sha256Hex(targetAfter)
  ops.push({ op: 'write', path: skillPath(target), pathKind: 'skill', content: { kind: 'skill', hash: targetHash, text: targetAfter }, expectedBefore: tgt.hash })
  preview.push(contentDiff(skillPath(target), { hash: tgt.hash, text: tgt.text }, { hash: targetHash, text: targetAfter }))
  for (const move of exclusiveBefore) {
    ops.push({ op: 'delete', path: supportPath(source, move.from), pathKind: 'support', expectedBefore: move.hash })
    preview.push(contentDiff(supportPath(source, move.from), { hash: move.hash, text: move.text }, null))
  }
  const sourceHash = sha256Hex(sourceAfter)
  ops.push({ op: 'write', path: skillPath(source), pathKind: 'skill', content: { kind: 'skill', hash: sourceHash, text: sourceAfter }, expectedBefore: src.hash })
  preview.push(contentDiff(skillPath(source), { hash: src.hash, text: src.text }, { hash: sourceHash, text: sourceAfter }))
  return { ops, inputs, preview, targetHash, sourceHash }
}

/** Extract proposals are model-only: a model actor with an id (session/agent) is required. */
function assertExtractActor(actor: Actor): void {
  if ((actor.type !== 'session' && actor.type !== 'agent') || typeof actor.id !== 'string' || actor.id === '') {
    throw planInvalid('extract-actor-not-eligible', { actorType: actor.type })
  }
}

export class ExtractService {
  readonly #host: DomainHost
  readonly #skill: SkillService

  constructor(host: DomainHost, skill?: SkillService) {
    this.#host = host
    this.#skill = skill ?? new SkillService(host)
  }

  /** Step 1: build and stage the `skill.extract` proposal (never writes content). */
  async propose(input: ExtractProposeInput): Promise<ExtractResult> {
    const source = input.source
    assertExtractActor(input.actor)
    const parsed = parseExtractArgs(source, input.items, input.outcome)
    const target = parsed.target
    const summary = input.summary ?? clipSummary(`extracted from ${source} into ${target}`, readSummaryLimit(this.#host.config))
    const requiresApproval = requiresApprovalForExtract(this.#host.config, { sessionPolicy: input.sessionPolicy })
    const snap = this.#host.home.read((reader) => readExtractSnapshot(reader, this.#skill, input, source, target, parsed))
    const { ops, inputs, preview, targetHash, sourceHash } = buildExtractPlanParts(source, target, snap)
    const plan: TxPlan = makePlan({
      kind: 'skill.extract',
      actor: input.actor,
      origin: input.origin,
      title: `extract ${source} -> ${target}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs,
      ops,
      events: [
        skillChanged('updated', target, skillPath(target), targetHash),
        skillChanged('updated', source, skillPath(source), sourceHash),
      ],
      preview,
      summary,
      requiresApproval,
      pendingOnly: true,
      reasons: ['extract-two-step'],
      meta: { extract: snap.draft },
    })
    const proposal = await this.#host.home.propose(plan)
    return {
      ok: true,
      message: `提取提议已保存（未写入技能）。proposal_id: ${proposal.proposalId}`,
      skills: [],
      proposalId: proposal.proposalId,
      proposal_id: proposal.proposalId,
      pending: requiresApproval,
      source,
      target,
      ...(snap.draft.warnings.length === 0 ? {} : { warnings: [...snap.draft.warnings] }),
    }
  }

  /**
   * Step 2: resume a staged extract proposal. Auto-approves via `home.decide` only
   * under the DCR-G1b-04 narrow conditions; otherwise returns `pending: true`.
   */
  async resume(input: ExtractResumeInput): Promise<ExtractResult> {
    const proposalId = input.proposalId
    if (typeof proposalId !== 'string' || proposalId.trim() === '') throw planInvalid('args-missing', { field: 'proposal_id' })
    const actor = input.actor
    assertExtractActor(actor)
    const view = this.#host.home.read((reader) => {
      const proposal = reader.getProposal(proposalId)
      if (proposal === null) throw new EvolutionError('PROPOSAL_NOT_FOUND', { proposalId })
      if (proposal.kind !== 'skill.extract') throw planInvalid('extract-proposal-kind', { kind: proposal.kind })
      const createdBy = proposal.createdBy
      if (createdBy.type !== actor.type || createdBy.id !== actor.id) throw planInvalid('extract-actor-mismatch', { actorType: actor.type })
      if (proposal.status !== 'pending') throw new EvolutionError('PROPOSAL_NOT_PENDING', { proposalId, status: proposal.status })
      if (!proposal.applicable || proposal.plan === null) throw new EvolutionError('PLAN_NOT_APPLICABLE', { proposalId })
      const plan = proposal.plan
      if (plan.kind !== 'skill.extract') throw planInvalid('extract-proposal-kind', { kind: plan.kind })
      if (plan.actor.type !== actor.type || plan.actor.id !== actor.id) throw planInvalid('extract-actor-mismatch', { actorType: actor.type })
      if (plan.policy.pendingOnly !== true) throw planInvalid('extract-pending-only', { proposalId })
      const meta = plan.meta?.extract as { source?: unknown; target?: { name?: unknown } } | undefined
      const source = typeof meta?.source === 'string' ? meta.source : ''
      const target = typeof meta?.target?.name === 'string' ? meta.target.name : ''
      return { plan, source, target }
    })
    const requiresApproval = view.plan.policy.requiresApproval !== false
    const approvalOn = requiresApprovalForExtract(this.#host.config, { sessionPolicy: input.sessionPolicy })
    if (requiresApproval || approvalOn) {
      return {
        ok: true,
        message: `提取提案等待审批（proposal_id: ${proposalId}）；请通过 /evolution approve 或 UI 批准。`,
        skills: [],
        proposalId,
        proposal_id: proposalId,
        pending: true,
        source: view.source,
        target: view.target,
      }
    }
    let decided: ProposalView
    try {
      // DCR-G1b-04 narrow exception: the ONLY `home.decide` call inside domain.
      decided = await this.#host.home.decide(proposalId, 'approve', actor)
    } catch (e) {
      if (e instanceof EvolutionError && e.code === 'PROPOSAL_STALE' && e.params.reason === 'support-changed') {
        throw new EvolutionError('SUPPORT_CHANGED', { ...e.params, proposalId }, e.message)
      }
      throw e
    }
    if (decided.status !== 'applied' || decided.appliedTx === null) {
      if (decided.status === 'stale') throw new EvolutionError('PROPOSAL_STALE', { proposalId })
      throw new EvolutionError('PROPOSAL_NOT_PENDING', { proposalId, status: decided.status })
    }
    const txId = decided.appliedTx
    observeTxWrites(this.#host.home, actor, txId, this.#host.now())
    const tx = this.#host.home.read((reader) => reader.getTx(txId))
    return {
      ok: true,
      message: `已应用提取：${view.source} → ${view.target}（tx ${txId}）。`,
      skills: [],
      proposalId,
      proposal_id: proposalId,
      pending: false,
      source: view.source,
      target: view.target,
      txId,
      ...(tx === null ? {} : { rev: tx.rev }),
    }
  }
}

/** Re-export for tests/tool layers that build external support files (pure provenance annotation). */
export { planExtract, projectExtractBodies }
export type { ExtractPlanDraft, ExternalSupportFile }
