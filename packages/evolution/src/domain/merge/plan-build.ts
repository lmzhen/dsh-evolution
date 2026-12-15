/**
 * Merge plan builder (10 §6.5; 17 §3.4.4/§3.4.5): decision + authoring result -> one `TxPlan` of
 * kind `merge`.
 *
 * The plan writes the target SKILL.md (+ authored target support files), archives every source
 * (SKILL.md + support + markers -> `archive/<dir>/...`, then deletes live source paths), and
 * emits `skill.changed` + `merge.applied`. The target is read-only input for authoring and its
 * target-only blocks must survive (else `TARGET_CONTENT_LOST`). Preview carries the complete
 * target old->new diff. Nothing is written here: `home.apply` / `home.propose` commit it and the
 * merge plan handler re-validates every derived op, input, protection and CAS baseline.
 */
import { sha256Hex } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import type { ContentOp, EventDraft, FileDiff, InputRef } from '../../kernel/plan.ts'
import { readProtectedSkillNames, readSkillLimits, readSummaryLimit, skillInputFor, supportInputFor } from '../skills/write-shared.ts'
import { protectionDecision, readProtection } from '../policy/protection.ts'
import { mergeInputs, skillPath, supportPath } from '../policy/read-ledger.ts'
import { archiveDirectoryFor, isSkillName, validateSupportPath } from '../skills/skill-identity.ts'
import { citedSupportRefs } from './citations.ts'
import { clipSummary, contentDiff, isBackgroundReviewOrigin, isForegroundOrigin, makePlan, skillChanged } from '../skills/plan-common.ts'
import { renderSkillDoc, skillMdOnDisk, validateSkillFrontmatter } from '../skills/skill-doc.ts'
import { archiveOpsFor } from './archive-ops.ts'
import { readSkillSnapshot, type MergeSkillSnapshot } from './authoring.ts'
import { readMergeConfig } from './config.ts'
import { pairKey, rowIdOf } from './identity.ts'
import type { MergePlanBuild, MergePlanHost, MergePlanInput, MergePlanMeta, MergePlanRefusal, MergeRefusalCode } from './plan-types.ts'
import { missingTargetOnly, targetOnlyBlocks, type TargetOnlyBlock } from './target-content.ts'
import { decideMergeTarget, isValidTargetName, readTargetFacts, type MergeTargetPolicyRefusal } from './target-policy.ts'

function refusal(code: MergeRefusalCode, message: string, extra: { target?: string; reason?: string; details?: Record<string, unknown> } = {}): MergePlanRefusal {
  return {
    ok: false,
    code,
    message,
    ...(extra.target === undefined ? {} : { target: extra.target }),
    ...(extra.reason === undefined ? {} : { reason: extra.reason }),
    ...(extra.details === undefined ? {} : { details: extra.details }),
  }
}

function policyRefusal(policy: MergeTargetPolicyRefusal): MergePlanRefusal {
  return refusal(policy.code, policy.message, {
    target: policy.target,
    ...(policy.reason === undefined ? {} : { reason: policy.reason }),
    ...(policy.details === undefined ? {} : { details: policy.details }),
  })
}

interface SnapshotData {
  policy: ReturnType<typeof decideMergeTarget>
  snapshots: Map<string, MergeSkillSnapshot>
  readOnlyIds: string[]
  inputs: InputRef[]
  protections: Array<{ name: string; reason: string | null; managed: boolean }>
  archiveDirs: Record<string, string>
  baseRevision: number
}

interface BuiltDraft {
  finalText: string
  finalHash: string
  finalBody: string
  targetOnly: TargetOnlyBlock[]
  mergedSupport: Array<{ path: string; content: string; hash: string; beforeHash: string | null; beforeContent: string | null }>
}

function readSnapshot(host: MergePlanHost, input: MergePlanInput, target: string, now: number): SnapshotData | MergePlanRefusal {
  const config = host.config
  const origin = input.origin
  const foreground = isForegroundOrigin(origin)
  const pair = input.pair
  const mode = input.decision.mode
  const result = host.home.read((reader): SnapshotData | MergePlanRefusal => {
    const protectedSkillNames = readProtectedSkillNames(config)
    const facts = readTargetFacts(reader, target, { protectedSkillNames })
    const policy = decideMergeTarget({ mode, target, pair, facts, foreground })
    if (!policy.ok) return policyRefusal(policy)
    const archiveSources = [...policy.sources].sort()
    const readOnlyIds = [...new Set([pair.a, pair.b, ...(policy.create ? [] : [target])])].sort()
    const snapshots = new Map<string, MergeSkillSnapshot>()
    for (const id of readOnlyIds) {
      const snapshot = readSkillSnapshot(reader, id)
      if (snapshot !== null) snapshots.set(id, snapshot)
    }
    const rawInputs: InputRef[] = []
    for (const id of readOnlyIds) {
      const snapshot = snapshots.get(id)
      if (snapshot === undefined) continue
      rawInputs.push(skillInputFor(reader, id))
      for (const file of [...snapshot.support, ...snapshot.binarySupport]) rawInputs.push(supportInputFor(reader, id, file.path))
    }
    const protectionCtx = { foreground, backgroundReview: isBackgroundReviewOrigin(origin), actorType: input.actor.type, protectedSkillNames }
    const protections = archiveSources.map((name) => {
      const state = readProtection(reader, name)
      if (!state.known) return { name, reason: 'unknown', managed: false }
      return { name, reason: protectionDecision(state, 'archive', protectionCtx, name), managed: state.managed }
    })
    const taken = new Set<string>()
    for (const row of reader.listPaths({ kind: 'archive', includeDeleted: true })) {
      const dir = row.path.split('/')[1]
      if (dir !== undefined && dir !== '') taken.add(dir)
    }
    const archiveDirs: Record<string, string> = {}
    for (const source of archiveSources) {
      const dir = archiveDirectoryFor(source, now, taken)
      archiveDirs[source] = dir
      taken.add(dir)
    }
    return { policy, snapshots, readOnlyIds, inputs: mergeInputs(rawInputs), protections, archiveDirs, baseRevision: reader.revision() }
  })
  return result
}

function buildDraft(snap: SnapshotData, input: MergePlanInput, target: string, config: MergePlanHost['config']): BuiltDraft | MergePlanRefusal {
  const policy = snap.policy
  if (!policy.ok) return policyRefusal(policy)
  const sources = [...policy.sources].sort()
  for (const id of snap.readOnlyIds) {
    if (!snap.snapshots.has(id)) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id, action: 'merge' })
  }
  for (const protection of snap.protections) {
    if (protection.reason === 'unknown') throw new EvolutionError('PROTECTED', { skillId: protection.name, reason: 'unknown', action: 'merge' })
    if (!protection.managed) throw new EvolutionError('PROTECTED', { skillId: protection.name, reason: 'not-managed', action: 'merge' })
    if (protection.reason !== null) throw new EvolutionError('PROTECTED', { skillId: protection.name, reason: protection.reason, action: 'merge' })
  }
  const targetSnap = snap.snapshots.get(target) ?? null
  const partnerContents = sources.map((name) => snap.snapshots.get(name)!.content)
  const targetOnly = targetSnap === null ? [] : targetOnlyBlocks(targetSnap.content, partnerContents)
  const validation = validateSkillFrontmatter(input.authoring.skillMd, target, readSkillLimits(config), targetSnap?.content ?? null)
  if (!validation.ok) throw new EvolutionError(validation.code, validation.params, validation.message)
  const finalText = skillMdOnDisk(renderSkillDoc(validation.doc))
  const finalHash = sha256Hex(finalText)
  const finalBody = validation.doc.body
  if (targetSnap !== null) {
    const missing = missingTargetOnly(targetOnly, finalText)
    if (missing.length > 0) {
      return refusal('TARGET_CONTENT_LOST', `merged draft drops target-only content: ${missing.map((block) => `${block.kind}:${block.text}`).join('; ')}`, { details: { target, missing: missing.map((block) => ({ kind: block.kind, text: block.text })) } })
    }
  }
  const targetSupport = new Map<string, { hash: string; content: string }>()
  for (const file of targetSnap?.support ?? []) targetSupport.set(file.path, { hash: file.hash, content: file.content })
  for (const file of targetSnap?.binarySupport ?? []) targetSupport.set(file.path, { hash: file.hash, content: '' })
  const mergedSupport: BuiltDraft['mergedSupport'] = []
  const seen = new Set<string>()
  for (const file of input.authoring.supportFiles ?? []) {
    if (typeof file.path !== 'string' || typeof file.content !== 'string') throw new EvolutionError('PLAN_INVALID', { reason: 'merge-support-shape' })
    const issue = validateSupportPath(file.path)
    if (issue !== null) throw new EvolutionError('PLAN_INVALID', { reason: 'merge-support-path', path: file.path, issue })
    if (seen.has(file.path)) throw new EvolutionError('PLAN_INVALID', { reason: 'merge-support-duplicate', path: file.path })
    seen.add(file.path)
    const before = targetSupport.get(file.path) ?? null
    mergedSupport.push({ path: file.path, content: file.content, hash: sha256Hex(file.content), beforeHash: before?.hash ?? null, beforeContent: before === null ? null : before.content })
  }
  mergedSupport.sort((a, b) => a.path.localeCompare(b.path))
  for (const ref of citedSupportRefs(finalBody)) {
    if (seen.has(ref) || targetSupport.has(ref)) continue
    throw new EvolutionError('PLAN_INVALID', { reason: 'merge-support-missing', path: ref })
  }
  return { finalText, finalHash, finalBody, targetOnly, mergedSupport }
}

function mergeAppliedEvent(input: { pairKey: string; rowId: string; target: string; mode: MergePlanMeta['mode']; sources: string[]; targetExisted: boolean; targetHash: string; archiveDirs: Record<string, string> }): EventDraft {
  return {
    type: 'merge.applied',
    payload: {
      pairKey: input.pairKey,
      rowId: input.rowId,
      target: input.target,
      mode: input.mode,
      sources: [...input.sources],
      targetExisted: input.targetExisted,
      targetHash: input.targetHash,
      archiveDirs: Object.fromEntries(input.sources.map((source) => [source, input.archiveDirs[source] as string])),
    },
  }
}

interface OpsAssembly {
  ops: ContentOp[]
  preview: FileDiff[]
  events: EventDraft[]
}

function assembleOps(snap: SnapshotData, draft: BuiltDraft, input: MergePlanInput, target: string, now: number, key: string, targetRowId: string): OpsAssembly {
  const policy = snap.policy
  if (!policy.ok) throw new EvolutionError('PLAN_INVALID', { reason: 'merge-policy' })
  const sources = [...policy.sources].sort()
  const targetSnap = snap.snapshots.get(target) ?? null
  const targetExisted = targetSnap !== null
  const targetPath = skillPath(target)
  const ops: ContentOp[] = []
  const preview: FileDiff[] = []
  const events: EventDraft[] = []
  const beforeSide = targetSnap === null ? null : { hash: targetSnap.hash, text: targetSnap.content }
  const afterSide = { hash: draft.finalHash, text: draft.finalText }
  preview.push(contentDiff(targetPath, beforeSide, afterSide))
  if (draft.finalHash !== (targetSnap?.hash ?? null)) {
    ops.push({ op: 'write', path: targetPath, pathKind: 'skill', skillId: target, content: { kind: 'skill', hash: draft.finalHash, text: draft.finalText }, expectedBefore: targetSnap?.hash ?? null })
    events.push(skillChanged(targetExisted ? 'updated' : 'created', target, targetPath, draft.finalHash))
  }
  for (const file of draft.mergedSupport) {
    const path = supportPath(target, file.path)
    const before = file.beforeHash === null ? null : { hash: file.beforeHash, text: file.beforeContent ?? '' }
    preview.push(contentDiff(path, before, { hash: file.hash, text: file.content }))
    if (file.hash === file.beforeHash) continue
    ops.push({ op: 'write', path, pathKind: 'support', skillId: target, content: { kind: 'support', hash: file.hash, text: file.content }, expectedBefore: file.beforeHash })
  }
  for (const source of sources) {
    const snapshot = snap.snapshots.get(source)
    const archiveDir = snap.archiveDirs[source]
    if (snapshot === undefined || archiveDir === undefined) throw new EvolutionError('PLAN_INVALID', { reason: 'merge-source-missing', skillId: source })
    const built = archiveOpsFor(snapshot, target, archiveDir, now)
    ops.push(...built.ops)
    preview.push(...built.preview)
    events.push(...built.events)
  }
  events.push(mergeAppliedEvent({ pairKey: key, rowId: targetRowId, target, mode: policy.mode, sources, targetExisted, targetHash: draft.finalHash, archiveDirs: snap.archiveDirs }))
  return { ops, preview, events }
}

/**
 * Build the merge `TxPlan` for one decision + authoring result.
 * @returns `{ok:true, plan, ...}` or a typed `{ok:false, code}` refusal (`KEEP`/`TARGET_*`/
 *   `TARGET_CONTENT_LOST`/`PLAN_INVALID`). Content/frontmatter failures throw the codec's typed
 *   `EvolutionError` (SKILL_INVALID/SKILL_NAME_MISMATCH/BUDGET_EXCEEDED); missing preconditions
 *   throw SKILL_NOT_FOUND/PROTECTED.
 */
export function buildMergePlan(host: MergePlanHost, input: MergePlanInput): MergePlanBuild {
  const config = host.config
  const pair = input.pair
  if (!isSkillName(pair.a) || !isSkillName(pair.b) || pair.a === pair.b) throw new EvolutionError('PLAN_INVALID', { reason: 'merge-pair' })
  const decision = input.decision
  if (decision.shouldMerge !== true || decision.mode === 'keep') return refusal('KEEP', 'merge decision is keep; nothing to commit')
  if (decision.mode !== 'merge-into-existing' && decision.mode !== 'create-umbrella') throw new EvolutionError('PLAN_INVALID', { reason: 'merge-mode', mode: decision.mode })
  const target = typeof decision.target === 'string' ? decision.target.trim() : ''
  const declared = [...new Set(Array.isArray(decision.sources) ? decision.sources.filter((name): name is string => typeof name === 'string') : [])]
  const wanted = new Set([pair.a, pair.b])
  if (declared.length !== wanted.size || declared.some((name) => !wanted.has(name))) {
    throw new EvolutionError('PLAN_INVALID', { reason: 'merge-sources', pair: [pair.a, pair.b], sources: decision.sources })
  }
  if (!isValidTargetName(target)) {
    return refusal('PLAN_INVALID', 'target name must be a lowercase hyphenated skill name of at most 64 characters', { reason: 'target-invalid' })
  }
  const now = input.now ?? host.now?.() ?? Date.now()
  const snap = readSnapshot(host, input, target, now)
  if ('ok' in snap) return snap
  if (!snap.policy.ok) return policyRefusal(snap.policy)
  const draft = buildDraft(snap, input, target, config)
  if ('ok' in draft) return draft
  const key = pairKey(pair.a, pair.b)
  const rowId = rowIdOf(key)
  const sources = [...snap.policy.sources].sort()
  const assembled = assembleOps(snap, draft, input, target, now, key, rowId)
  const targetExisted = (snap.snapshots.get(target) ?? null) !== null
  const meta: MergePlanMeta = {
    pairKey: key,
    rowId,
    target,
    mode: snap.policy.mode,
    sources,
    targetExisted,
    targetHash: draft.finalHash,
    archiveDirs: Object.fromEntries(sources.map((source) => [source, snap.archiveDirs[source] as string])),
    archivedAt: now,
    mergedSupport: draft.mergedSupport.map((file) => ({ path: file.path, hash: file.hash })),
    ...(typeof input.decision.confidence === 'number' ? { confidence: input.decision.confidence } : {}),
  }
  const rationaleRaw = typeof input.decision.rationale === 'string' ? input.decision.rationale.trim() : ''
  const rationale = (rationaleRaw === '' ? `Merge ${sources.join(' + ')} into ${target}` : rationaleRaw).slice(0, 4000)
  const summary = input.summary ?? clipSummary(`merged ${sources.join('+')} into ${target}`, readSummaryLimit(config))
  const plan = makePlan({
    kind: 'merge',
    actor: input.actor,
    origin: input.origin,
    title: `merge into ${target}`,
    rationale,
    baseRevision: snap.baseRevision,
    inputs: snap.inputs,
    ops: assembled.ops,
    events: assembled.events,
    preview: assembled.preview,
    summary,
    requiresApproval: readMergeConfig(config).approval,
    pendingOnly: false,
    meta: { merge: meta },
  })
  return {
    ok: true,
    plan,
    target,
    mode: snap.policy.mode,
    sources,
    targetExisted,
    pairKey: key,
    rowId,
    targetHash: draft.finalHash,
    archiveDirs: meta.archiveDirs,
    targetOnly: draft.targetOnly,
    mergedSupport: meta.mergedSupport,
  }
}
