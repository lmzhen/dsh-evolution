/**
 * WritePolicy — the ONE PlanHandler validator for G1b content writes (28 §5.2).
 *
 * Every write kind registers a handler built from the same skeleton: `meta.origin`
 * must be a legal origin for the actor class; evidence is checked in the `plan`
 * phase for model actors (`requireEvidence`), inputs/CAS are re-checked in both
 * phases against the transaction's reader, then protection, threat and budget run
 * before kind-specific rules. `apply` checks in the `plan` phase; `decide` checks
 * the stored plan in the `apply` phase (no ledger, inputs/CAS instead).
 *
 * Lives in `domain/skills/` (next to the services and codec, importing only
 * `domain/policy/*`, `domain/memory/memory-model*` and `domain/text-metrics.ts`)
 * so the dependency graph stays acyclic: policy/ is a leaf, memory → text-metrics,
 * skills → {policy, memory, text-metrics}. The plan builders live in
 * `skill-plan-builders.ts` / `archive-service.ts` / `extract-service.ts`; the
 * shared checks in `write-shared.ts`; the derived-op heavy archive/restore/extract
 * rules in `write-rules.ts` (split out to keep files under the 600-line budget).
 *
 * `registerWriteHandlers(home, env)` registers every kind once per kernel instance
 * (a second registration on the same home is refused; kernel-reserved kinds are
 * still rejected by `HomeKernel.registerPlanHandler`). `observeWriteOutcome` /
 * `observeTxWrites` record write-observed evidence for model actors only.
 */
import { sha256Hex } from '../../shared/content.ts'
import { ERROR_CODES, EvolutionError, type ErrorCode } from '../../shared/errors.ts'
import { parseLogicalPath } from '../../shared/paths.ts'
import type { HomeKernel, PlanHandler, PlanPhase, ValidationContext } from '../../kernel/home.ts'
import type { Actor, FileChange, TxPlan } from '../../kernel/plan.ts'
import { isModelActor, memoryResource, skillPath, supportPath } from '../policy/read-ledger.ts'
import type { ConfigPort, DiagnosticsSink } from '../policy/ports.ts'
import { applyMemoryBatch, memoryFileFor, memoryLogicalPath, type MemoryOperation } from '../memory/memory-model.ts'
import { isSkillName } from './skill-identity.ts'
import { MAX_RESTRUCTURE_MOVES, validateRestructureTarget } from './restructure-plan.ts'
import { assertWriteOrigin, isAgentAuthoredOrigin } from './plan-common.ts'
import {
  assertGraphemeBudget,
  assertSkillWriteContent,
  assertSupportWriteContent,
  contentFor,
  currentContent,
  currentHash,
  evidenceCheck,
  observeWrites,
  planInvalid,
  readMaxSkillFileBytes,
  readMemoryLimits,
  readSkillLimits,
  readSummaryLimit,
  readSupportFileCharPolicy,
  requireMemoryChanged,
  requireSkillChanged,
  requireSupportRel,
  scanThreat,
  skillIdOfPath,
  skillInputFor,
  staleError,
  supportInputFor,
  verifyInputs,
  verifyProtection,
  type ExpectedInput,
  type ObservedWrite,
  type WriteValidation,
} from './write-shared.ts'
import { validateArchivePlan, validateExtractPlan, validateRestorePlan } from './write-rules.ts'
import { validateConsolidatePlan } from './consolidate-policy.ts'

export interface WritePolicyEnv {
  config?: ConfigPort | undefined
  diagnostics?: DiagnosticsSink | undefined
}

/** Plan kinds WritePolicy owns (28 §5.3; `undo`/`restore` belong to HistoryService). */
export const WRITE_PLAN_KINDS = [
  'skill.create',
  'skill.update',
  'skill.patch',
  'skill.writeFile',
  'skill.removeFile',
  'skill.pin',
  'skill.unpin',
  'skill.archive',
  'skill.restoreFromArchive',
  'skill.restructure',
  'skill.extract',
  'skill.consolidate',
  'memory.write',
] as const
export type WritePlanKind = (typeof WRITE_PLAN_KINDS)[number]

const SUMMARY_KINDS: ReadonlySet<string> = new Set(['skill.create', 'skill.update', 'skill.patch', 'skill.writeFile', 'skill.removeFile', 'skill.archive', 'skill.restructure', 'skill.extract', 'skill.consolidate'])
const NO_APPROVAL_KINDS: ReadonlySet<string> = new Set(['skill.pin', 'skill.unpin', 'skill.restoreFromArchive'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/* ------------------------------------------------------------------ */
/* Small shared helpers for the simple kinds                           */
/* ------------------------------------------------------------------ */

function requireSkillId(id: string): string {
  if (!isSkillName(id)) throw planInvalid('skill-id', { skillId: id })
  return id
}

function skillIdFromPath(path: string): string {
  try {
    return parseLogicalPath(path).skillId ?? ''
  } catch {
    throw planInvalid('path', { path })
  }
}

function skillMissing(v: WriteValidation, id: string): never {
  if (v.phase === 'apply') throw staleError('skill-missing', { skillId: id })
  throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
}

function supportRelOf(id: string, path: string, kind: string): string {
  const prefix = `skills/${id}/`
  if (!path.startsWith(prefix)) throw planInvalid(`${kind}-path`, { path })
  const rel = path.slice(prefix.length)
  requireSupportRel(rel)
  if (path !== supportPath(id, rel)) throw planInvalid(`${kind}-path`, { path })
  return rel
}

function validateSummary(v: WriteValidation, kind: string): void {
  const raw = v.plan.summary ?? ''
  if (raw.trim() !== '') {
    if (/[\r\n]/.test(raw)) throw planInvalid('summary-multiline')
    assertGraphemeBudget(raw, readSummaryLimit(v.config), 'summary')
    return
  }
  if (SUMMARY_KINDS.has(kind)) throw planInvalid('summary-required', { kind })
}

function assertNameFree(v: WriteValidation, id: string): void {
  const live = v.reader.listPaths({ prefix: 'skills/' }).filter((row) => row.skillId !== null)
  if (live.some((row) => row.skillId === id)) throw new EvolutionError('SKILL_ALREADY_EXISTS', { skillId: id })
  const variant = live.find((row) => row.skillId !== null && row.skillId.toLowerCase() === id.toLowerCase())
  if (variant !== undefined) throw new EvolutionError('SKILL_ALREADY_EXISTS', { skillId: id, conflict: variant.skillId })
  if (v.reader.listPaths({ prefix: `markers/${id}/`, kind: 'marker' }).length > 0) {
    throw new EvolutionError('SKILL_ALREADY_EXISTS', { skillId: id, reason: 'marker-exists' })
  }
}

/* ------------------------------------------------------------------ */
/* skill.create / update / patch / writeFile / removeFile             */
/* ------------------------------------------------------------------ */

function validateCreate(v: WriteValidation): void {
  const skillOps = v.plan.ops.filter((op) => op.pathKind === 'skill')
  if (skillOps.length !== 1) throw planInvalid('create-ops', { count: skillOps.length })
  const op = skillOps[0]!
  if (op.op !== 'write' || op.expectedBefore !== null) throw planInvalid('create-baseline')
  const id = requireSkillId(skillIdFromPath(op.path))
  if (op.path !== skillPath(id)) throw planInvalid('create-path', { path: op.path })
  if (v.plan.inputs.length !== 0) throw planInvalid('create-inputs')
  const markerOps = v.plan.ops.filter((op) => op.pathKind === 'marker')
  const other = v.plan.ops.filter((op) => op.pathKind !== 'skill' && op.pathKind !== 'marker')
  if (other.length > 0 || markerOps.length > 1) throw planInvalid('create-ops', { paths: other.concat(markerOps).map((o) => o.path) })
  verifyProtection(v, id, 'write')
  assertNameFree(v, id)
  const managedPath = `markers/${id}/.hermes-managed`
  if (isAgentAuthoredOrigin(v.origin)) {
    const marker = markerOps[0]
    if (marker === undefined || marker.op !== 'write' || marker.path !== managedPath || marker.expectedBefore !== null
      || marker.content.text !== '' || marker.content.hash !== sha256Hex('')) throw planInvalid('create-managed-marker')
    if (currentHash(v.reader, managedPath) !== null) throw staleError('marker-exists', { path: managedPath })
  } else if (markerOps.length > 0) {
    throw planInvalid('create-unexpected-marker')
  }
  assertSkillWriteContent(v, op, id, { hash: null, text: null, mode: null })
  requireSkillChanged(v, id, ['created'], { path: skillPath(id), hash: op.content.hash })
}

/** Shared body-write validation for `skill.update` and a body `skill.patch`. */
function validateSkillBodyWrite(v: WriteValidation, action: 'update' | 'patch'): void {
  if (v.plan.ops.length !== 1) throw planInvalid(`${action}-ops`, { count: v.plan.ops.length })
  const op = v.plan.ops[0]!
  if (op.op !== 'write' || op.pathKind !== 'skill') throw planInvalid(`${action}-path`, { path: op.path })
  const id = requireSkillId(skillIdFromPath(op.path))
  if (op.path !== skillPath(id)) throw planInvalid(`${action}-path`, { path: op.path })
  const current = currentContent(v.reader, op.path)
  if (current.hash === null) skillMissing(v, id)
  evidenceCheck(v, `skill:${id}`, current.hash, op.expectedBefore, action)
  verifyInputs(v, [skillInputFor(v.reader, id)])
  verifyProtection(v, id, 'write')
  assertSkillWriteContent(v, op, id, current)
  requireSkillChanged(v, id, ['updated'], { path: skillPath(id), hash: op.content.hash })
}

function validatePatch(v: WriteValidation): void {
  if (v.plan.ops.length !== 1) throw planInvalid('patch-ops', { count: v.plan.ops.length })
  const op = v.plan.ops[0]!
  if (op.op !== 'write') throw planInvalid('patch-op', { path: op.path })
  if (op.pathKind === 'skill') {
    validateSkillBodyWrite(v, 'patch')
    return
  }
  if (op.pathKind !== 'support') throw planInvalid('patch-path', { path: op.path })
  const id = requireSkillId(skillIdFromPath(op.path))
  const rel = supportRelOf(id, op.path, 'patch')
  if (currentHash(v.reader, skillPath(id)) === null) skillMissing(v, id)
  const current = currentContent(v.reader, op.path)
  if (current.hash === null) {
    if (v.phase === 'apply') throw staleError('support-missing', { skillId: id, path: rel })
    throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id, path: rel })
  }
  evidenceCheck(v, `support:${id}:${rel}`, current.hash, op.expectedBefore, 'patch')
  verifyInputs(v, [supportInputFor(v.reader, id, rel)])
  verifyProtection(v, id, 'write')
  assertSupportWriteContent(v, op, id, rel, current)
  requireSkillChanged(v, id, ['updated'], { path: op.path, hash: op.content.hash })
}

function validateWriteFile(v: WriteValidation): void {
  if (v.plan.ops.length !== 1) throw planInvalid('write-file-ops', { count: v.plan.ops.length })
  const op = v.plan.ops[0]!
  if (op.op !== 'write' || op.pathKind !== 'support') throw planInvalid('write-file-path', { path: op.path })
  const id = requireSkillId(skillIdFromPath(op.path))
  const rel = supportRelOf(id, op.path, 'write-file')
  if (currentHash(v.reader, skillPath(id)) === null) skillMissing(v, id)
  const current = currentContent(v.reader, op.path)
  if (current.hash === null) {
    if (op.expectedBefore !== null) throw staleError('write-baseline', { path: op.path, expected: op.expectedBefore, actual: null })
    verifyInputs(v, [])
  } else {
    if (op.expectedBefore === null && !isModelActor(v.actor)) throw staleError('write-baseline', { path: op.path, expected: null, actual: current.hash })
    // Missing evidence on an existing support file is READ_REQUIRED (28 §3.7: overwrite = read first).
    evidenceCheck(v, `support:${id}:${rel}`, current.hash, current.hash, 'writeFile')
    verifyInputs(v, [supportInputFor(v.reader, id, rel)])
    if (op.expectedBefore !== current.hash) throw staleError('write-baseline', { path: op.path, expected: op.expectedBefore, actual: current.hash })
  }
  verifyProtection(v, id, 'write')
  assertSupportWriteContent(v, op, id, rel, current)
  requireSkillChanged(v, id, ['updated'], { path: op.path, hash: op.content.hash })
}

function validateRemoveFile(v: WriteValidation): void {
  if (v.plan.ops.length !== 1) throw planInvalid('remove-file-ops', { count: v.plan.ops.length })
  const op = v.plan.ops[0]!
  if (op.op !== 'delete' || op.pathKind !== 'support') throw planInvalid('remove-file-path', { path: op.path })
  const id = requireSkillId(skillIdFromPath(op.path))
  const rel = supportRelOf(id, op.path, 'remove-file')
  if (currentHash(v.reader, skillPath(id)) === null) skillMissing(v, id)
  const current = currentContent(v.reader, op.path)
  if (current.hash === null) {
    if (v.phase === 'apply') throw staleError('support-missing', { skillId: id, path: rel })
    throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id, path: rel })
  }
  evidenceCheck(v, `support:${id}:${rel}`, current.hash, op.expectedBefore, 'removeFile')
  verifyInputs(v, [supportInputFor(v.reader, id, rel)])
  verifyProtection(v, id, 'write')
  if (op.expectedBefore !== current.hash) throw staleError('write-baseline', { path: op.path, expected: op.expectedBefore, actual: current.hash })
  requireSkillChanged(v, id, ['updated'], { path: op.path })
}

/* ------------------------------------------------------------------ */
/* skill.pin / skill.unpin                                             */
/* ------------------------------------------------------------------ */

function validatePinLike(v: WriteValidation, pin: boolean): void {
  const kind = pin ? 'pin' : 'unpin'
  if (v.plan.ops.length !== 1) throw planInvalid(`${kind}-ops`, { count: v.plan.ops.length })
  const op = v.plan.ops[0]!
  if (op.pathKind !== 'marker') throw planInvalid(`${kind}-path`, { path: op.path })
  let parsed: ReturnType<typeof parseLogicalPath>
  try {
    parsed = parseLogicalPath(op.path)
  } catch {
    throw planInvalid(`${kind}-path`, { path: op.path })
  }
  const id = parsed.skillId ?? ''
  if (!isSkillName(id) || op.path !== `markers/${id}/.pinned`) throw planInvalid(`${kind}-path`, { path: op.path })
  if (v.plan.inputs.length !== 0) throw planInvalid(`${kind}-inputs`)
  if (currentHash(v.reader, skillPath(id)) === null) skillMissing(v, id)
  verifyProtection(v, id, pin ? 'pin' : 'unpin')
  const current = currentHash(v.reader, op.path)
  if (pin) {
    if (op.op !== 'write' || op.expectedBefore !== null || op.content.text !== '' || op.content.hash !== sha256Hex('')) throw planInvalid('pin-op', { path: op.path })
    if (current !== null) throw staleError('already-pinned', { path: op.path })
  } else if (op.op !== 'delete' || current === null || op.expectedBefore !== current) {
    throw staleError('not-pinned', { path: op.path, actual: current })
  }
}

/* ------------------------------------------------------------------ */
/* skill.restructure                                                   */
/* ------------------------------------------------------------------ */

function validateRestructure(v: WriteValidation): void {
  const meta = v.plan.meta?.restructure
  if (!isPlainObject(meta) || !Array.isArray(meta.moves) || meta.moves.length === 0 || meta.moves.length > MAX_RESTRUCTURE_MOVES) throw planInvalid('restructure-meta')
  const moveTargets = new Set<string>()
  for (const raw of meta.moves) {
    if (!isPlainObject(raw) || typeof raw.heading !== 'string' || typeof raw.toFile !== 'string' || validateRestructureTarget(raw.toFile) !== null) throw planInvalid('restructure-moves')
    moveTargets.add(raw.toFile)
  }
  const skillOps = v.plan.ops.filter((op) => op.pathKind === 'skill')
  const supportOps = v.plan.ops.filter((op) => op.pathKind === 'support')
  if (skillOps.length !== 1 || supportOps.length === 0 || supportOps.length > MAX_RESTRUCTURE_MOVES || v.plan.ops.length !== skillOps.length + supportOps.length) {
    throw planInvalid('restructure-ops', { skills: skillOps.length, support: supportOps.length })
  }
  const skillOp = skillOps[0]!
  if (skillOp.op !== 'write') throw planInvalid('restructure-skill-op')
  const id = requireSkillId(skillIdFromPath(skillOp.path))
  if (skillOp.path !== skillPath(id)) throw planInvalid('restructure-path', { path: skillOp.path })
  const current = currentContent(v.reader, skillPath(id))
  if (current.hash === null) skillMissing(v, id)
  evidenceCheck(v, `skill:${id}`, current.hash, skillOp.expectedBefore, 'restructure')
  const expectedInputs: ExpectedInput[] = [skillInputFor(v.reader, id)]
  const destinations = new Set<string>()
  for (const op of supportOps) {
    if (op.op !== 'write') throw planInvalid('restructure-support-op', { path: op.path })
    const rel = supportRelOf(id, op.path, 'restructure')
    if (validateRestructureTarget(rel) !== null) throw planInvalid('restructure-target', { path: op.path })
    if (destinations.has(rel)) throw planInvalid('restructure-target', { path: op.path })
    destinations.add(rel)
    const cur = currentContent(v.reader, op.path)
    if (cur.hash !== null) {
      expectedInputs.push(supportInputFor(v.reader, id, rel))
    } else if (op.expectedBefore !== null) {
      throw staleError('write-baseline', { path: op.path, expected: op.expectedBefore, actual: null })
    }
  }
  if (destinations.size !== moveTargets.size || [...moveTargets].some((rel) => !destinations.has(rel))) throw planInvalid('restructure-target', { moves: [...moveTargets], ops: [...destinations] })
  verifyInputs(v, expectedInputs)
  verifyProtection(v, id, 'write')
  assertSkillWriteContent(v, skillOp, id, current)
  for (const op of supportOps) {
    const rel = op.path.slice(`skills/${id}/`.length)
    assertSupportWriteContent(v, op, id, rel, currentContent(v.reader, op.path))
  }
  requireSkillChanged(v, id, ['updated'], { path: skillPath(id), hash: skillOp.content.hash })
}

/* ------------------------------------------------------------------ */
/* memory.write (the memory service builds plans; the same rules apply) */
/* ------------------------------------------------------------------ */

function memoryError(code: string, params: Record<string, unknown>): EvolutionError {
  const known = (ERROR_CODES as readonly string[]).includes(code) ? (code as ErrorCode) : 'PLAN_INVALID'
  return new EvolutionError(known, params)
}

function validateMemoryWrite(v: WriteValidation): void {
  const meta = v.plan.meta
  const target = meta?.target
  if (target !== 'memory' && target !== 'user') throw planInvalid('memory-target')
  const operations = meta?.operations
  if (!Array.isArray(operations) || operations.length === 0 || operations.length > 64) throw planInvalid('memory-operations')
  const file = memoryFileFor(target)
  const path = memoryLogicalPath(target)
  if (v.plan.ops.length !== 1) throw planInvalid('memory-ops', { count: v.plan.ops.length })
  const op = v.plan.ops[0]!
  if (op.op !== 'write' || op.path !== path || op.pathKind !== 'memory') throw planInvalid('memory-path', { path: op.path })
  if (op.content.kind !== 'memory') throw planInvalid('memory-content-kind', { kind: op.content.kind })
  if (typeof op.content.text !== 'string') throw planInvalid('memory-content-binary')
  const current = currentContent(v.reader, path)
  const needsEvidence = operations.some((entry) => isPlainObject(entry) && entry.action !== 'add')
  if (needsEvidence) evidenceCheck(v, memoryResource(file), current.hash, op.expectedBefore, 'memory.write')
  verifyInputs(v, [{ resource: memoryResource(file), hash: current.hash, paths: [path] }])
  if (op.expectedBefore !== current.hash) throw staleError('write-baseline', { path, expected: op.expectedBefore, actual: current.hash })
  const batch = applyMemoryBatch({
    raw: current.text,
    operations: operations as MemoryOperation[],
    opts: { target, ...readMemoryLimits(v.config), date: new Date(v.now).toISOString().slice(0, 10) },
    size: current.hash === null ? null : contentFor(v.reader, current.hash).size,
  })
  if (!batch.ok) throw memoryError(batch.code ?? 'PLAN_INVALID', { ...(batch.position === undefined ? {} : { position: batch.position }), limit: batch.limit })
  const expectedText = batch.nextContent ?? ''
  if (op.content.text !== expectedText || op.content.hash !== sha256Hex(expectedText)) throw planInvalid('memory-content-mismatch', { path })
  scanThreat(v, expectedText, path)
  requireMemoryChanged(v, path)
}

/* ------------------------------------------------------------------ */
/* Dispatch + registration                                             */
/* ------------------------------------------------------------------ */

type Validator = (v: WriteValidation) => void

const VALIDATORS: Readonly<Record<string, Validator>> = {
  'skill.create': validateCreate,
  'skill.update': (v) => validateSkillBodyWrite(v, 'update'),
  'skill.patch': validatePatch,
  'skill.writeFile': validateWriteFile,
  'skill.removeFile': validateRemoveFile,
  'skill.pin': (v) => validatePinLike(v, true),
  'skill.unpin': (v) => validatePinLike(v, false),
  'skill.archive': validateArchivePlan,
  'skill.restoreFromArchive': validateRestorePlan,
  'skill.restructure': validateRestructure,
  'skill.extract': validateExtractPlan,
  'skill.consolidate': validateConsolidatePlan,
  'memory.write': validateMemoryWrite,
}

/**
 * Run the unified write skeleton for one kind (28 §5.2): origin/actor class,
 * pendingOnly/approval shape, summary budget, then the kind rule.
 * @param kind - plan kind.
 * @param plan - structurally validated plan.
 * @param ctx - kernel validation context (transaction reader + evidence view).
 * @param phase - `plan` for apply/propose, `apply` for decide.
 * @param env - live config + diagnostics ports.
 */
export function validateWritePlan(kind: string, plan: TxPlan, ctx: ValidationContext, phase: PlanPhase, env: WritePolicyEnv = {}): void {
  const validator = VALIDATORS[kind]
  if (validator === undefined) throw new EvolutionError('PLAN_INVALID', { reason: 'kind-not-writable', kind })
  const origin = assertWriteOrigin(plan.actor, plan.meta?.origin)
  if (kind === 'skill.extract') {
    if (plan.policy.pendingOnly !== true) throw planInvalid('extract-pending-only-required')
    if (!Array.isArray(plan.policy.reasons) || !plan.policy.reasons.includes('extract-two-step')) throw planInvalid('extract-policy-reasons')
  } else if (plan.policy.pendingOnly === true) {
    throw planInvalid('pending-only-not-allowed', { kind })
  }
  if (NO_APPROVAL_KINDS.has(kind) && plan.policy.requiresApproval === true) throw planInvalid('approval-not-allowed', { kind })
  const v: WriteValidation = {
    plan,
    phase,
    actor: plan.actor,
    origin,
    reader: ctx.reader,
    evidence: ctx.evidence,
    config: env.config,
    diagnostics: env.diagnostics,
    now: ctx.now,
  }
  validateSummary(v, kind)
  validator(v)
}

const REGISTERED = new WeakSet<object>()

/**
 * Register every G1b write kind on one kernel instance (call once after `home.open`).
 * A second call for the same home is refused instead of silently overwriting.
 * @param home - kernel (or any object exposing `registerPlanHandler`).
 * @param env - live config + diagnostics ports (handlers read config per call).
 */
export function registerWriteHandlers(home: Pick<HomeKernel, 'registerPlanHandler'>, env: WritePolicyEnv = {}): void {
  if (home === null || typeof home !== 'object' || typeof home.registerPlanHandler !== 'function') throw planInvalid('write-handler-home')
  const key = home as object
  if (REGISTERED.has(key)) throw planInvalid('write-handlers-already-registered')
  for (const kind of WRITE_PLAN_KINDS) {
    const handler: PlanHandler = { kind, validate: (plan, ctx, phase) => validateWritePlan(kind, plan, ctx, phase, env) }
    home.registerPlanHandler(handler)
  }
  REGISTERED.add(key)
}

/* ------------------------------------------------------------------ */
/* Write-observed self evidence (28 §5.1-4)                            */
/* ------------------------------------------------------------------ */

/** Record write-observed evidence for a model actor from an apply receipt's file changes. */
export function observeWriteOutcome(home: Pick<HomeKernel, 'evidence'>, actor: Actor, files: readonly FileChange[], at: number): void {
  const writes: ObservedWrite[] = []
  for (const f of files) if (f.op === 'write' && f.afterHash !== null) writes.push({ path: f.path, hash: f.afterHash })
  observeWrites(home.evidence, actor, writes, at)
}

/** Record write-observed evidence for a model actor from a committed tx's write ops (decide replay). */
export function observeTxWrites(home: Pick<HomeKernel, 'evidence' | 'read'>, actor: Actor, txId: string, at: number): void {
  const ops = home.read((reader) => reader.listTxOps(txId))
  const writes: ObservedWrite[] = []
  for (const op of ops) if (op.op === 'write' && op.afterHash !== null) writes.push({ path: op.path, hash: op.afterHash })
  observeWrites(home.evidence, actor, writes, at)
}

export { readSkillLimits, readMaxSkillFileBytes, readSummaryLimit, readSupportFileCharPolicy, readMemoryLimits, skillIdOfPath }
