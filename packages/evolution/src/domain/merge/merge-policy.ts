/**
 * Merge plan handler — the kind-specific counterpart of WritePolicy for `kind:'merge'`
 * (10 §6.5; 17 §3.4.4/§3.4.5). Registered on the kernel by `MergeService` through the public
 * `registerPlanHandler` mechanism (no kernel/WritePolicy change, DCR-G3-2).
 *
 * Re-validation from the transaction's projection: meta identity (pairKey/rowId/target/sources/
 * archive dirs), single target policy (current markers/occupancy), source protection, inputs/CAS,
 * target + support content rules (frontmatter/limits/threat/normalization), target-only block
 * preservation (`TARGET_CONTENT_LOST`), recomputed archive ops (`compareDerivedOps`), source read
 * evidence for model actors, and exact event/`merge.applied` payloads.
 */
import { sha256Hex } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import type { EventDraft, TxPlan } from '../../kernel/plan.ts'
import type { HomeKernel, PlanPhase, ValidationContext } from '../../kernel/home.ts'
import { archiveOpsFor, isArchiveDirFor } from './archive-ops.ts'
import { readSkillSnapshot, type MergeSkillSnapshot } from './authoring.ts'
import { citedSupportRefs } from './citations.ts'
import { pairKey, pairNames, rowIdOf } from './identity.ts'
import { missingTargetOnly, targetOnlyBlocks } from './target-content.ts'
import { decideMergeTarget, isValidTargetName, readTargetFacts, type MergeTargetPolicyRefusal } from './target-policy.ts'
import {
  assertSkillWriteContent,
  assertSupportWriteContent,
  compareDerivedOps,
  currentContent,
  evidenceCheck,
  planInvalid,
  readProtectedSkillNames,
  readSkillLimits,
  scanThreat,
  skillInputFor,
  staleError,
  supportInputFor,
  verifyInputs,
  type ExpectedInput,
  type ExpectedOp,
  type WriteValidation,
} from '../skills/write-shared.ts'
import { skillResource } from '../policy/read-ledger.ts'
import { protectionDecision, readProtection } from '../policy/protection.ts'
import { isSkillName, validateSupportPath } from '../skills/skill-identity.ts'
import { assertWriteOrigin, isBackgroundReviewOrigin, isForegroundOrigin, skillChanged } from '../skills/plan-common.ts'
import { readSkillDoc, renderSkillDoc, skillMdOnDisk, validateSkillFrontmatter } from '../skills/skill-doc.ts'
import { skillPath, supportPath } from '../policy/read-ledger.ts'
import type { MergePlanMeta, MergePolicyEnv, MergeSupportRef } from './plan-types.ts'

const HASH_RE = /^[0-9a-f]{64}$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseMergedSupport(raw: unknown): MergeSupportRef[] {
  if (!Array.isArray(raw)) throw planInvalid('merge-merged-support')
  const out: MergeSupportRef[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isPlainObject(item) || typeof item.path !== 'string' || typeof item.hash !== 'string' || !HASH_RE.test(item.hash)) throw planInvalid('merge-merged-support')
    const issue = validateSupportPath(item.path)
    if (issue !== null) throw planInvalid('merge-support-path', { path: item.path, issue })
    if (seen.has(item.path)) throw planInvalid('merge-merged-support-duplicate', { path: item.path })
    seen.add(item.path)
    out.push({ path: item.path, hash: item.hash })
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** Parse + validate `plan.meta.merge`; pair identity is derived from target+sources (tamper-evident). */
export function mergeMetaOf(plan: TxPlan): MergePlanMeta {
  if (plan.kind !== 'merge') throw planInvalid('merge-kind', { kind: plan.kind })
  const raw = plan.meta?.merge
  if (!isPlainObject(raw)) throw planInvalid('merge-meta')
  const target = raw.target
  if (!isValidTargetName(target)) throw new EvolutionError('PLAN_INVALID', { reason: 'target-invalid' })
  const mode = raw.mode
  if (mode !== 'merge-into-existing' && mode !== 'create-umbrella') throw planInvalid('merge-mode')
  if (!Array.isArray(raw.sources)) throw planInvalid('merge-sources')
  const unique: string[] = []
  for (const item of raw.sources) {
    if (typeof item !== 'string' || !isSkillName(item) || item === target || unique.includes(item)) throw planInvalid('merge-sources')
    unique.push(item)
  }
  if (unique.length === 0 || unique.length > 2) throw planInvalid('merge-sources')
  const sources = unique.sort()
  if (raw.targetExisted !== true && raw.targetExisted !== false) throw planInvalid('merge-target-existed')
  if (typeof raw.targetHash !== 'string' || !HASH_RE.test(raw.targetHash)) throw planInvalid('merge-target-hash')
  if (typeof raw.archivedAt !== 'number' || !Number.isFinite(raw.archivedAt)) throw planInvalid('merge-archived-at')
  if (!isPlainObject(raw.archiveDirs) || Object.keys(raw.archiveDirs).length !== sources.length) throw planInvalid('merge-archive-dirs')
  const archiveDirs: Record<string, string> = {}
  for (const source of sources) {
    const dir = raw.archiveDirs[source]
    if (typeof dir !== 'string' || !isArchiveDirFor(source, dir)) throw planInvalid('merge-archive-dir', { source })
    archiveDirs[source] = dir
  }
  const mergedSupport = parseMergedSupport(raw.mergedSupport)
  const expectedPair = sources.length === 2 ? { a: sources[0] as string, b: sources[1] as string } : { a: sources[0] as string, b: target }
  const key = pairKey(expectedPair.a, expectedPair.b)
  if (raw.pairKey !== key) throw planInvalid('merge-pair-key')
  if (raw.rowId !== rowIdOf(key)) throw planInvalid('merge-row-id')
  if (raw.confidence !== undefined && (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence))) throw planInvalid('merge-confidence')
  return {
    pairKey: key,
    rowId: rowIdOf(key),
    target,
    mode,
    sources,
    targetExisted: raw.targetExisted,
    targetHash: raw.targetHash,
    archiveDirs,
    archivedAt: raw.archivedAt,
    mergedSupport,
    ...(typeof raw.confidence === 'number' ? { confidence: raw.confidence } : {}),
  }
}

function targetPolicyError(policy: MergeTargetPolicyRefusal, phase: PlanPhase): never {
  switch (policy.code) {
    case 'KEEP':
      throw planInvalid('merge-keep-not-committable')
    case 'PLAN_INVALID':
      throw new EvolutionError('PLAN_INVALID', { reason: policy.reason ?? 'target-invalid', target: policy.target })
    case 'TARGET_PROTECTED':
      throw new EvolutionError('TARGET_PROTECTED', { target: policy.target, ...(policy.reason === undefined ? {} : { reason: policy.reason }), action: 'merge' })
    case 'TARGET_PROTECTION_UNKNOWN':
      throw new EvolutionError('TARGET_PROTECTION_UNKNOWN', { target: policy.target, action: 'merge' })
    case 'TARGET_MISSING':
    case 'TARGET_TAKEN':
    case 'TARGET_NOT_MANAGED':
      // Apply phase (operator approval of a stored plan): the target state changed after planning -> STALE
      // (decideProposal marks the proposal stale and surfaces PROPOSAL_STALE with reason=TARGET_*).
      if (phase === 'apply') throw new EvolutionError('STALE', { reason: policy.code, target: policy.target })
      throw new EvolutionError(policy.code, { target: policy.target, ...(policy.reason === undefined ? {} : { reason: policy.reason }) })
    case 'TARGET_CONTENT_LOST':
      throw new EvolutionError('TARGET_CONTENT_LOST', { target: policy.target })
  }
}

interface TargetWriteResult {
  finalText: string
  targetChanged: boolean
}

function validateTargetWrite(v: WriteValidation, meta: MergePlanMeta, targetSnap: MergeSkillSnapshot | null): TargetWriteResult {
  const targetPath = skillPath(meta.target)
  const targetOps = v.plan.ops.filter((op) => op.path === targetPath)
  const currentHash = targetSnap?.hash ?? null
  if (currentHash === meta.targetHash) {
    if (targetOps.length !== 0) throw planInvalid('merge-target-noop-op', { path: targetPath })
    if (targetSnap === null) throw planInvalid('merge-target-snapshot-missing', { path: targetPath })
    return { finalText: targetSnap.content, targetChanged: false }
  }
  if (targetOps.length !== 1) throw planInvalid('merge-target-ops', { count: targetOps.length })
  const op = targetOps[0]!
  if (op.op !== 'write') throw planInvalid('merge-target-op', { path: targetPath })
  if (op.expectedBefore !== currentHash) throw staleError('target-changed', { path: targetPath, expected: currentHash, actual: op.expectedBefore })
  if (op.content.hash !== meta.targetHash) throw planInvalid('merge-target-hash', { path: targetPath })
  if (typeof op.content.text !== 'string') throw planInvalid('merge-target-text', { path: targetPath })
  if (sha256Hex(op.content.text) !== meta.targetHash) throw planInvalid('merge-target-hash', { path: targetPath })
  if (targetSnap !== null) {
    // Overwriting an existing target is a model-actor read-then-write: the authoring stage recorded the read.
    evidenceCheck(v, skillResource(meta.target), targetSnap.hash, op.expectedBefore, 'merge')
    assertSkillWriteContent(v, op, meta.target, { hash: targetSnap.hash, text: targetSnap.content, mode: targetSnap.mode })
  } else {
    const validation = validateSkillFrontmatter(op.content.text, meta.target, readSkillLimits(v.config), null)
    if (!validation.ok) throw new EvolutionError(validation.code, validation.params, validation.message)
    if (skillMdOnDisk(renderSkillDoc(validation.doc)) !== op.content.text) throw planInvalid('merge-target-not-normalized', { path: targetPath })
    scanThreat(v, op.content.text, targetPath)
  }
  return { finalText: op.content.text, targetChanged: true }
}

interface SupportWriteResult {
  expected: ExpectedOp[]
}

function validateSupportWrites(v: WriteValidation, meta: MergePlanMeta, targetSnap: MergeSkillSnapshot | null): SupportWriteResult {
  const targetPath = skillPath(meta.target)
  const targetPrefix = `skills/${meta.target}/`
  const targetSupportOps = v.plan.ops.filter((op) => op.path.startsWith(targetPrefix) && op.path !== targetPath)
  const allowed = new Set<string>()
  const expected: ExpectedOp[] = []
  for (const file of meta.mergedSupport) {
    const path = supportPath(meta.target, file.path)
    allowed.add(path)
    const current = currentContent(v.reader, path)
    const opsForPath = targetSupportOps.filter((op) => op.path === path)
    if (current.hash === file.hash) {
      if (opsForPath.length !== 0) throw planInvalid('merge-support-noop-op', { path })
      continue
    }
    if (opsForPath.length !== 1) throw planInvalid('merge-support-ops', { path, count: opsForPath.length })
    const op = opsForPath[0]!
    if (op.op !== 'write') throw planInvalid('merge-support-op', { path })
    if (op.expectedBefore !== current.hash) throw staleError('support-changed', { path, expected: op.expectedBefore, actual: current.hash })
    if (op.content.hash !== file.hash || typeof op.content.text !== 'string' || sha256Hex(op.content.text) !== file.hash) throw planInvalid('merge-support-hash', { path })
    assertSupportWriteContent(v, op, meta.target, file.path, current)
    expected.push({ op: 'write', path, content: { kind: 'support', text: op.content.text }, skillId: meta.target })
  }
  for (const op of targetSupportOps) if (!allowed.has(op.path)) throw planInvalid('merge-support-extra', { path: op.path })
  return { expected }
}

function targetSupportPathsOf(meta: MergePlanMeta, targetSnap: MergeSkillSnapshot | null): Set<string> {
  const out = new Set<string>()
  for (const file of targetSnap?.support ?? []) out.add(file.path)
  for (const file of targetSnap?.binarySupport ?? []) out.add(file.path)
  for (const file of meta.mergedSupport) out.add(file.path)
  return out
}

function checkCitedSupport(meta: MergePlanMeta, targetSnap: MergeSkillSnapshot | null, finalText: string): void {
  const body = readSkillDoc(finalText)?.body ?? finalText
  const paths = targetSupportPathsOf(meta, targetSnap)
  for (const ref of citedSupportRefs(body)) {
    if (!paths.has(ref)) throw planInvalid('merge-support-missing', { path: ref })
  }
}

function expectedEventsFor(meta: MergePlanMeta, snaps: ReadonlyMap<string, MergeSkillSnapshot>, targetChanged: boolean): EventDraft[] {
  const events: EventDraft[] = []
  if (targetChanged) events.push(skillChanged(meta.targetExisted ? 'updated' : 'created', meta.target, skillPath(meta.target), meta.targetHash))
  for (const source of meta.sources) events.push(skillChanged('archived', source, skillPath(source), snaps.get(source)!.hash))
  events.push({
    type: 'merge.applied',
    payload: {
      pairKey: meta.pairKey,
      rowId: meta.rowId,
      target: meta.target,
      mode: meta.mode,
      sources: [...meta.sources],
      targetExisted: meta.targetExisted,
      targetHash: meta.targetHash,
      archiveDirs: Object.fromEntries(meta.sources.map((source) => [source, meta.archiveDirs[source] as string])),
    },
  })
  return events
}

function verifyMergeInputs(v: WriteValidation, readOnlyIds: readonly string[], snaps: ReadonlyMap<string, MergeSkillSnapshot>): void {
  const expected: ExpectedInput[] = []
  for (const id of readOnlyIds) {
    const snapshot = snaps.get(id)
    if (snapshot === undefined) throw planInvalid('merge-input-snapshot', { skillId: id })
    expected.push(skillInputFor(v.reader, id))
    for (const file of [...snapshot.support, ...snapshot.binarySupport]) expected.push(supportInputFor(v.reader, id, file.path))
  }
  verifyInputs(v, expected)
}

/**
 * Validate one `merge` plan in the `plan` phase (apply/propose) or `apply` phase (decide replay).
 * @throws EvolutionError with TARGET_`*`, STALE, PROTECTED, READ_REQUIRED, PLAN_INVALID, SKILL_`*` or THREAT_`*` codes.
 */
export function validateMergePlan(plan: TxPlan, ctx: ValidationContext, phase: PlanPhase, env: MergePolicyEnv = {}): void {
  const origin = assertWriteOrigin(plan.actor, plan.meta?.origin)
  const meta = mergeMetaOf(plan)
  const pair = pairNames(meta.pairKey)
  if (pair === null) throw planInvalid('merge-pair-key')
  const v: WriteValidation = { plan, phase, actor: plan.actor, origin, reader: ctx.reader, evidence: ctx.evidence, config: env.config, diagnostics: env.diagnostics, now: ctx.now }
  const protectedSkillNames = readProtectedSkillNames(env.config)
  const foreground = isForegroundOrigin(origin)
  const facts = readTargetFacts(ctx.reader, meta.target, { protectedSkillNames })
  const policy = decideMergeTarget({ mode: meta.mode, target: meta.target, pair, facts, foreground })
  if (!policy.ok) throw targetPolicyError(policy, phase)
  if (policy.create === meta.targetExisted) throw planInvalid('merge-target-existed', { target: meta.target, targetExisted: meta.targetExisted })
  if (JSON.stringify([...policy.sources].sort()) !== JSON.stringify(meta.sources)) throw planInvalid('merge-sources', { pair: [pair.a, pair.b], target: meta.target, sources: meta.sources })
  const ids = [...new Set([pair.a, pair.b, meta.target, ...meta.sources])].sort()
  const snaps = new Map<string, MergeSkillSnapshot>()
  for (const id of ids) {
    const snapshot = readSkillSnapshot(ctx.reader, id)
    if (snapshot !== null) snaps.set(id, snapshot)
  }
  const targetSnap = snaps.get(meta.target) ?? null
  if (meta.targetExisted && targetSnap === null) {
    if (phase === 'apply') throw staleError('target-missing', { skillId: meta.target })
    throw new EvolutionError('SKILL_NOT_FOUND', { skillId: meta.target, action: 'merge' })
  }
  const protectionCtx = { foreground, backgroundReview: isBackgroundReviewOrigin(origin), actorType: plan.actor.type, protectedSkillNames }
  for (const source of meta.sources) {
    if (!snaps.has(source)) {
      if (phase === 'apply') throw staleError('source-missing', { skillId: source })
      throw new EvolutionError('SKILL_NOT_FOUND', { skillId: source, action: 'merge' })
    }
    const state = readProtection(ctx.reader, source)
    if (!state.known) throw new EvolutionError('PROTECTED', { skillId: source, reason: 'unknown', action: 'merge' })
    if (!state.managed) throw new EvolutionError('PROTECTED', { skillId: source, reason: 'not-managed', action: 'merge' })
    const reason = protectionDecision(state, 'archive', protectionCtx, source)
    if (reason !== null) throw new EvolutionError('PROTECTED', { skillId: source, reason, action: 'merge' })
  }
  const readOnlyIds = [...new Set([pair.a, pair.b, ...(meta.targetExisted ? [meta.target] : [])])].sort()
  verifyMergeInputs(v, readOnlyIds, snaps)
  const targetResult = validateTargetWrite(v, meta, targetSnap)
  const supportResult = validateSupportWrites(v, meta, targetSnap)
  checkCitedSupport(meta, targetSnap, targetResult.finalText)
  if (targetSnap !== null) {
    const partnerContents = meta.sources.map((source) => snaps.get(source)!.content)
    const targetOnly = targetOnlyBlocks(targetSnap.content, partnerContents)
    const missing = missingTargetOnly(targetOnly, targetResult.finalText)
    if (missing.length > 0) {
      throw new EvolutionError('TARGET_CONTENT_LOST', { target: meta.target, missing: missing.map((block) => `${block.kind}:${block.text}`) })
    }
  }
  const expectedOps: ExpectedOp[] = []
  if (targetResult.targetChanged) expectedOps.push({ op: 'write', path: skillPath(meta.target), content: { kind: 'skill', text: targetResult.finalText }, skillId: meta.target })
  expectedOps.push(...supportResult.expected)
  for (const source of meta.sources) {
    const built = archiveOpsFor(snaps.get(source)!, meta.target, meta.archiveDirs[source]!, meta.archivedAt)
    expectedOps.push(...built.expected)
  }
  compareDerivedOps(v, expectedOps, 'merge-ops-changed')
  for (const source of meta.sources) {
    const deleteOp = plan.ops.find((op) => op.op === 'delete' && op.path === skillPath(source))
    if (deleteOp === undefined || deleteOp.op !== 'delete') throw planInvalid('merge-source-delete-missing', { skillId: source })
    evidenceCheck(v, skillResource(source), snaps.get(source)!.hash, deleteOp.expectedBefore, 'merge')
  }
  const expectedEvents = expectedEventsFor(meta, snaps, targetResult.targetChanged)
  if (JSON.stringify(plan.events) !== JSON.stringify(expectedEvents)) throw planInvalid('merge-events-mismatch')
}

/** Register the `merge` plan handler on one kernel instance (domain wiring; no kernel change). */
export function registerMergePlanHandler(home: Pick<HomeKernel, 'registerPlanHandler'>, env: MergePolicyEnv = {}): void {
  home.registerPlanHandler({ kind: 'merge', validate: (plan, ctx, phase) => validateMergePlan(plan, ctx, phase, env) })
}
