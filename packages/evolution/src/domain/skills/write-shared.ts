/**
 * Shared machinery for the G1b write policy and its plan builders (28 §5.2):
 * live config readers (never cached), the approval/confirm truth tables, the
 * evidence/inputs/CAS/protection/threat/budget checks every write kind runs, and
 * the derived-op comparison used by archive / restore / extract.
 *
 * `write-policy.ts` owns the registered PlanHandlers; this module only
 * provides the reusable checks they (and the service gates) call.
 */
import { EvolutionError } from '../../shared/errors.ts'
import type { Actor, ContentOp, InputRef, TxPlan } from '../../kernel/plan.ts'
import type { ContentRecord, HomeReader } from '../../kernel/read.ts'
import type { ReadEvidenceView } from '../../kernel/home.ts'
import type { ConfigPort, DiagnosticsSink } from '../policy/ports.ts'
import type { ConfirmSettings } from '../policy/confirm.ts'
import { normalizeConfirmMode, normalizeTimeoutSeconds } from '../policy/confirm.ts'
import { isModelActor, requireEvidence, supportResource, memoryResource, skillResource, skillPath, supportPath } from '../policy/read-ledger.ts'
import { protectionDecision, readProtection, type ProtectionAction, type ProtectionContext } from '../policy/protection.ts'
import { evaluateThreat, scanContentThreats } from '../policy/threat.ts'
import { renderSkillDoc, skillMdOnDisk, validateSkillFrontmatter, exceedsContentLimit, shrinksOverLimit, type SkillLimits } from './skill-doc.ts'
import { validateSupportPath } from './skill-identity.ts'
import { isForegroundOrigin, isBackgroundReviewOrigin, type WriteOrigin } from './plan-common.ts'
import { graphemeCount, measureUnit } from '../text-metrics.ts'
import type { MemoryLimits } from '../memory/memory-model.ts'

/* ------------------------------------------------------------------ */
/* Live config readers (typed fallbacks; never cached across calls)    */
/* ------------------------------------------------------------------ */

function cfgRaw(config: ConfigPort | undefined, key: string): unknown {
  if (config === undefined) return undefined
  try {
    return config.get<unknown>(key)
  } catch {
    return undefined
  }
}

function cfgNumber(config: ConfigPort | undefined, key: string, fallback: number): number {
  const raw = cfgRaw(config, key)
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback
}

function cfgBool(config: ConfigPort | undefined, key: string, fallback: boolean): boolean {
  const raw = cfgRaw(config, key)
  return typeof raw === 'boolean' ? raw : fallback
}

function cfgString<T extends string>(config: ConfigPort | undefined, key: string, fallback: T, allowed: readonly T[]): T {
  const raw = cfgRaw(config, key)
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback
}

function cfgStrings(config: ConfigPort | undefined, key: string): string[] | null {
  const raw = cfgRaw(config, key)
  if (!Array.isArray(raw)) return null
  return raw.filter((v): v is string => typeof v === 'string')
}

export const WRITE_CONFIG_DEFAULTS = {
  'skill-authoring.skillContentChars': 100_000,
  'skill-authoring.maxSkillFileBytes': 1_048_576,
  'skill-authoring.maxSkillNameLength': 64,
  'skill-authoring.maxDescriptionLength': 1024,
  'skill-authoring.descriptionStrict': false,
  'skill-authoring.supportFileCharPolicy': 'report',
  'skill-authoring.skillWriteSummaryChars': 50,
  'skill-authoring.skillWriteConfirm': 'auto',
  'skill-authoring.skillWriteConfirmTimeoutSeconds': 120,
  'curator.protectedSkillNames': [] as string[],
  'approval.enabled': false,
  'approval.stageForeground': true,
  'review.analyzers.threat.enabled': true,
  'review.analyzers.threat.maxScanChars': 65_536,
  'review.analyzers.threat.threatExemptLabels': [] as string[],
  'review.analyzers.feedback.enabled': true,
  'memory.memoryChars': 2200,
  'memory.userChars': 1375,
  'memory.addDatePrefix': false,
} as const

export function readSkillLimits(config: ConfigPort | undefined): SkillLimits {
  return {
    maxNameLength: cfgNumber(config, 'skill-authoring.maxSkillNameLength', WRITE_CONFIG_DEFAULTS['skill-authoring.maxSkillNameLength']),
    maxDescriptionLength: cfgNumber(config, 'skill-authoring.maxDescriptionLength', WRITE_CONFIG_DEFAULTS['skill-authoring.maxDescriptionLength']),
    maxSkillContentChars: cfgNumber(config, 'skill-authoring.skillContentChars', WRITE_CONFIG_DEFAULTS['skill-authoring.skillContentChars']),
    descriptionStrict: cfgBool(config, 'skill-authoring.descriptionStrict', WRITE_CONFIG_DEFAULTS['skill-authoring.descriptionStrict']),
  }
}

export function readMaxSkillFileBytes(config: ConfigPort | undefined): number {
  return Math.max(1, cfgNumber(config, 'skill-authoring.maxSkillFileBytes', WRITE_CONFIG_DEFAULTS['skill-authoring.maxSkillFileBytes']))
}

export function readSummaryLimit(config: ConfigPort | undefined): number {
  return Math.max(1, cfgNumber(config, 'skill-authoring.skillWriteSummaryChars', WRITE_CONFIG_DEFAULTS['skill-authoring.skillWriteSummaryChars']))
}

export function readSupportFileCharPolicy(config: ConfigPort | undefined): 'report' | 'enforce' {
  return cfgString(config, 'skill-authoring.supportFileCharPolicy', 'report', ['report', 'enforce'] as const)
}

export function readCitationPolicy(config: ConfigPort | undefined): 'verify' | 'refuse' {
  return cfgString(config, 'skill-authoring.citationPolicy', 'verify', ['verify', 'refuse'] as const)
}

export interface ThreatSettings {
  enabled: boolean
  maxScanChars: number
  exemptLabels: string[]
}

export function readThreatSettings(config: ConfigPort | undefined): ThreatSettings {
  return {
    enabled: cfgBool(config, 'review.analyzers.threat.enabled', WRITE_CONFIG_DEFAULTS['review.analyzers.threat.enabled']),
    maxScanChars: cfgNumber(config, 'review.analyzers.threat.maxScanChars', WRITE_CONFIG_DEFAULTS['review.analyzers.threat.maxScanChars']),
    exemptLabels: cfgStrings(config, 'review.analyzers.threat.threatExemptLabels') ?? cfgStrings(config, 'review.threat.threatExemptLabels') ?? [],
  }
}

/** `curator.protectedSkillNames` is the single effective source (DCR 未决-2); `skills.*` is a migration alias. */
export function readProtectedSkillNames(config: ConfigPort | undefined): string[] {
  return cfgStrings(config, 'curator.protectedSkillNames') ?? cfgStrings(config, 'skills.protectedSkillNames') ?? []
}

export function readFeedbackEnabled(config: ConfigPort | undefined): boolean {
  return cfgBool(config, 'review.analyzers.feedback.enabled', WRITE_CONFIG_DEFAULTS['review.analyzers.feedback.enabled'])
}

/** Memory budgets (28 §6.5): token limits only apply when configured; chars remain the fallback. */
export function readMemoryLimits(config: ConfigPort | undefined): MemoryLimits {
  const token = (key: string): number | undefined => {
    const raw = cfgRaw(config, key)
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
  }
  const memoryTokenLimit = token('memory.memoryTokens')
  const userTokenLimit = token('memory.userTokens')
  return {
    memoryCharLimit: cfgNumber(config, 'memory.memoryChars', WRITE_CONFIG_DEFAULTS['memory.memoryChars']),
    userCharLimit: cfgNumber(config, 'memory.userChars', WRITE_CONFIG_DEFAULTS['memory.userChars']),
    ...(memoryTokenLimit === undefined ? {} : { memoryTokenLimit }),
    ...(userTokenLimit === undefined ? {} : { userTokenLimit }),
    addDatePrefix: cfgBool(config, 'memory.addDatePrefix', WRITE_CONFIG_DEFAULTS['memory.addDatePrefix']),
  }
}

export interface ApprovalSettings {
  enabled: boolean
  stageForeground: boolean
}

export function readApprovalSettings(config: ConfigPort | undefined): ApprovalSettings {
  return {
    enabled: cfgBool(config, 'approval.enabled', WRITE_CONFIG_DEFAULTS['approval.enabled']),
    stageForeground: cfgBool(config, 'approval.stageForeground', WRITE_CONFIG_DEFAULTS['approval.stageForeground']),
  }
}

/**
 * ApprovalGate truth table (28 §5.5): `!enabled` → auto; session policy `never` → auto;
 * `background_review` or `approval.stageForeground` → stage (propose); otherwise auto.
 * @param config - live config port.
 * @param input - request origin and optional session policy.
 * @returns true when the plan must be staged with `home.propose`.
 */
export function evaluateApprovalGate(config: ConfigPort | undefined, input: { origin: WriteOrigin; sessionPolicy?: 'never' | 'ask' | undefined }): boolean {
  const settings = readApprovalSettings(config)
  if (!settings.enabled) return false
  if (input.sessionPolicy === 'never') return false
  return input.origin === 'background_review' || settings.stageForeground
}

/**
 * Extract is two-step: when approval is on, the stored plan must be approved by the
 * operator (DCR-G1b-04: resume never auto-approves a plan that requires approval).
 */
export function requiresApprovalForExtract(config: ConfigPort | undefined, input: { sessionPolicy?: 'never' | 'ask' | undefined }): boolean {
  const settings = readApprovalSettings(config)
  if (!settings.enabled) return false
  return input.sessionPolicy !== 'never'
}

/** Confirm settings for the tool entry (`skillWriteConfirm`; 16b DCR-007 preserved). */
export function readConfirmSettings(config: ConfigPort | undefined, origin: WriteOrigin, sessionPolicy?: 'never' | 'ask' | undefined): ConfirmSettings {
  const mode = cfgString(config, 'skill-authoring.skillWriteConfirm', 'auto', ['auto', 'ask', 'timeout'] as const)
  const timeoutSeconds = normalizeTimeoutSeconds(cfgNumber(config, 'skill-authoring.skillWriteConfirmTimeoutSeconds', WRITE_CONFIG_DEFAULTS['skill-authoring.skillWriteConfirmTimeoutSeconds']))
  return {
    mode: normalizeConfirmMode(mode),
    timeoutSeconds,
    origin,
    ...(sessionPolicy === undefined ? {} : { sessionPolicy }),
  }
}

/* ------------------------------------------------------------------ */
/* Errors and reader helpers                                           */
/* ------------------------------------------------------------------ */

export function planInvalid(reason: string, extra: Record<string, unknown> = {}): EvolutionError {
  return new EvolutionError('PLAN_INVALID', { reason, ...extra })
}

export function staleError(reason: string, extra: Record<string, unknown> = {}): EvolutionError {
  return new EvolutionError('STALE', { reason, ...extra })
}

export function currentHash(reader: HomeReader, path: string): string | null {
  const row = reader.getPath(path)
  return row !== null && !row.deleted ? row.contentHash : null
}

export interface CurrentContent {
  hash: string | null
  text: string | null
  mode: number | null
}

/** Live content of one logical path; `hash: null` means absent, `text: null` with a hash means binary. */
export function currentContent(reader: HomeReader, path: string): CurrentContent {
  const row = reader.getPath(path)
  if (row === null || row.deleted || row.contentHash === null) return { hash: null, text: null, mode: null }
  const content = reader.getContent(row.contentHash)
  return { hash: row.contentHash, text: content?.text ?? null, mode: row.mode }
}

export function contentFor(reader: HomeReader, hash: string): ContentRecord {
  const content = reader.getContent(hash)
  if (content === null) throw new EvolutionError('CONTENT_MISSING', { hash })
  return content
}

/** Live SKILL.md text + hash of one skill (null when the skill path or its content is unreadable). */
export function readSkillText(reader: HomeReader, skillId: string): { hash: string; text: string } | null {
  const row = reader.getPath(skillPath(skillId))
  if (row === null || row.deleted || row.contentHash === null) return null
  const content = reader.getContent(row.contentHash)
  if (content === null || content.text === null) return null
  return { hash: row.contentHash, text: content.text }
}

/** The `skillId` segment of a `skills/<id>/...` path (null for other namespaces). */
export function skillIdOfPath(path: string): string | null {
  const parts = path.split('/')
  if (parts[0] !== 'skills' || parts.length < 3) return null
  return parts[1] ?? null
}

/* ------------------------------------------------------------------ */
/* The validation context every rule receives                          */
/* ------------------------------------------------------------------ */

export interface WriteValidation {
  plan: TxPlan
  phase: 'plan' | 'apply'
  actor: TxPlan['actor']
  origin: WriteOrigin
  reader: HomeReader
  evidence: ReadEvidenceView
  config: ConfigPort | undefined
  diagnostics: DiagnosticsSink | undefined
  /** Handler clock (`ctx.now`), used by memory date prefixes. */
  now: number
}

/* ------------------------------------------------------------------ */
/* Evidence / inputs / protection / threat                             */
/* ------------------------------------------------------------------ */

/** Model actor evidence gate (plan phase only; apply re-validates inputs/CAS without a ledger). */
export function evidenceCheck(v: WriteValidation, resource: string, currentHash: string | null, planHash: string | null, action: string): void {
  if (v.phase !== 'plan' || !isModelActor(v.actor)) return
  requireEvidence({ resource, currentHash, planHash, action, actor: v.actor, view: v.evidence })
}

export function protectionContext(v: WriteValidation, allowBundled = false): ProtectionContext {
  return {
    foreground: isForegroundOrigin(v.origin),
    backgroundReview: isBackgroundReviewOrigin(v.origin),
    actorType: v.actor.type,
    protectedSkillNames: readProtectedSkillNames(v.config),
    ...(allowBundled ? { allowBundled: true } : {}),
  }
}

/** Protection matrix check against the CURRENT markers (never a plan snapshot; fail-closed on unknown). */
export function verifyProtection(v: WriteValidation, skillId: string, action: ProtectionAction, allowBundled = false): void {
  const state = readProtection(v.reader, skillId)
  const reason = protectionDecision(state, action, protectionContext(v, allowBundled), skillId)
  if (reason !== null) throw new EvolutionError('PROTECTED', { skillId, reason, action })
}

/**
 * Pin/unpin protection check usable by builders before their noop branch: a
 * background-review pin request must be refused even when the skill is already
 * pinned / not pinned (old `setPinnedCore` checked the origin before the noop).
 */
export function checkPinProtection(reader: HomeReader, config: ConfigPort | undefined, actor: Actor, origin: WriteOrigin, skillId: string, action: 'pin' | 'unpin'): void {
  const state = readProtection(reader, skillId)
  const ctx: ProtectionContext = {
    foreground: isForegroundOrigin(origin),
    backgroundReview: isBackgroundReviewOrigin(origin),
    actorType: actor.type,
    protectedSkillNames: readProtectedSkillNames(config),
  }
  const reason = protectionDecision(state, action, ctx, skillId)
  if (reason !== null) throw new EvolutionError('PROTECTED', { skillId, reason, action })
}

/** Strict threat scan over the final bytes of one write; block → THREAT_BLOCKED, report → diagnostics. */
export function scanThreat(v: WriteValidation, text: string, where: string): void {
  const settings = readThreatSettings(v.config)
  if (!settings.enabled) return
  const options = { excludeLabels: settings.exemptLabels }
  const verdict = evaluateThreat(text, 'strict', settings.maxScanChars, options)
  if (!verdict.blocked) {
    const report = verdict.findings.filter((f) => f.severity === 'report')
    if (report.length > 0) v.diagnostics?.record('threat', { code: 'threat.report', detail: `${where}: ${report.map((f) => f.label).join(',')}` })
    return
  }
  const labels = verdict.findings.filter((f) => f.severity !== 'report').map((f) => f.label)
  const message = scanContentThreats(text, settings.maxScanChars, options) ?? undefined
  throw new EvolutionError('THREAT_BLOCKED', { labels, where, ...(message === undefined ? {} : { message }) }, message)
}

export interface ExpectedInput {
  resource: string
  hash: string | null
  paths: string[]
}

/**
 * Compare `plan.inputs` with the inputs the plan must carry for the CURRENT state
 * (28 §5.2-4): a hash difference is a state change (`STALE`); a missing/extra input
 * or path drift is a malformed plan (`PLAN_INVALID`). Null hashes occur only for an
 * absent memory baseline or derived `tx:`/`history:` refs.
 */
export function verifyInputs(v: WriteValidation, expected: readonly ExpectedInput[]): void {
  const got = new Map<string, InputRef>()
  for (const ref of v.plan.inputs) {
    if (got.has(ref.resource)) throw planInvalid('input-duplicate', { resource: ref.resource })
    got.set(ref.resource, ref)
  }
  if (got.size !== expected.length) {
    throw planInvalid('input-set', { expected: expected.map((e) => e.resource), actual: [...got.keys()] })
  }
  for (const exp of expected) {
    const ref = got.get(exp.resource)
    if (ref === undefined) throw planInvalid('input-missing', { resource: exp.resource })
    if (ref.paths.length !== exp.paths.length || ref.paths.some((p, i) => p !== exp.paths[i])) {
      throw planInvalid('input-paths', { resource: exp.resource })
    }
    if (ref.hash !== exp.hash) throw staleError('input-changed', { resource: exp.resource, expected: ref.hash, actual: exp.hash })
  }
}

/** Inputs for one skill + its live support files (archive/restore/extract helpers). */
export function supportInputFor(reader: HomeReader, skillId: string, rel: string): ExpectedInput {
  const path = supportPath(skillId, rel)
  return { resource: supportResource(skillId, rel), hash: currentHash(reader, path), paths: [path] }
}

export function skillInputFor(reader: HomeReader, skillId: string): ExpectedInput {
  const path = skillPath(skillId)
  return { resource: skillResource(skillId), hash: currentHash(reader, path), paths: [path] }
}

/* ------------------------------------------------------------------ */
/* Content checks (skill/support write bytes, budget, threat)          */
/* ------------------------------------------------------------------ */

/** Validate one SKILL.md write op against the codec, the budget and the threat scan. */
export function assertSkillWriteContent(
  v: WriteValidation,
  op: ContentOp,
  skillId: string,
  current: CurrentContent,
): { final: string; hash: string } {
  if (op.op !== 'write' || op.path !== skillPath(skillId) || op.pathKind !== 'skill') throw planInvalid('skill-path', { path: op.path, skillId })
  if (op.expectedBefore !== current.hash) throw staleError('write-baseline', { path: op.path, expected: op.expectedBefore, actual: current.hash })
  const text = op.content.text
  if (typeof text !== 'string') throw planInvalid('skill-content-binary', { path: op.path })
  const result = validateSkillFrontmatter(text, skillId, readSkillLimits(v.config), current.text)
  if (!result.ok) throw new EvolutionError(result.code, result.params, result.message)
  const final = skillMdOnDisk(renderSkillDoc(result.doc))
  if (text !== final) throw planInvalid('skill-content-not-normalized', { path: op.path })
  scanThreat(v, text, op.path)
  return { final, hash: op.content.hash }
}

/** Validate the support path shape (throws `SKILL_INVALID` with the codec's diagnostic). */
export function requireSupportRel(rel: string): void {
  const issue = validateSupportPath(rel)
  if (issue !== null) throw new EvolutionError('SKILL_INVALID', { reason: 'support-path', path: rel, message: issue })
}

/** Validate one support write op: path rules, byte/char budget, threat scan; stores text as-is. */
export function assertSupportWriteContent(v: WriteValidation, op: ContentOp, skillId: string, rel: string, current: CurrentContent): string {
  if (op.op !== 'write' || op.path !== supportPath(skillId, rel) || op.pathKind !== 'support') throw planInvalid('support-path', { path: op.path, skillId })
  requireSupportRel(rel)
  if (op.expectedBefore !== current.hash) throw staleError('write-baseline', { path: op.path, expected: op.expectedBefore, actual: current.hash })
  const text = op.content.text
  if (typeof text !== 'string') throw new EvolutionError('SKILL_INVALID', { reason: 'support-binary', path: op.path })
  const bytes = Buffer.byteLength(text, 'utf8')
  const maxBytes = readMaxSkillFileBytes(v.config)
  if (bytes > maxBytes) throw new EvolutionError('BUDGET_EXCEEDED', { field: 'file', path: op.path, limit: maxBytes, value: bytes, unit: 'bytes' })
  const limit = readSkillLimits(v.config).maxSkillContentChars
  if (exceedsContentLimit(text, limit) && !shrinksOverLimit(text, current.text, limit)) {
    if (readSupportFileCharPolicy(v.config) === 'enforce') {
      throw new EvolutionError('BUDGET_EXCEEDED', { field: 'support-content', path: op.path, limit, value: measureUnit(text, 'codePoints'), unit: 'codePoints' })
    }
    v.diagnostics?.record('policy', { code: 'support.content-over-cap', detail: op.path })
  }
  scanThreat(v, text, op.path)
  return text
}

/* ------------------------------------------------------------------ */
/* Derived ops comparison (archive / restore / extract)                */
/* ------------------------------------------------------------------ */

export interface ExpectedOp {
  op: 'write' | 'delete'
  path: string
  content?: { kind: string; text?: string; bytesBase64?: string }
  skillId?: string
  mode?: number
}

/**
 * Compare a plan's ops with the ops its meta implies for the CURRENT state.
 * Baselines must equal the current hash (`STALE` when they differ); content/set
 * drift is `PLAN_INVALID` in the plan phase and `STALE` when replaying a stored
 * proposal. `skillId`/`mode` are checked when the expected op declares them.
 */
export function compareDerivedOps(v: WriteValidation, expected: readonly ExpectedOp[], reason: string): void {
  const byPath = new Map(v.plan.ops.map((op) => [op.path, op]))
  if (byPath.size !== v.plan.ops.length) throw planInvalid('duplicate-path')
  const drift = (detail: Record<string, unknown>): never => {
    if (v.phase === 'apply') throw staleError(reason, detail)
    throw planInvalid('ops-mismatch', detail)
  }
  if (v.plan.ops.length !== expected.length) drift({ expected: expected.length, actual: v.plan.ops.length })
  for (const exp of expected) {
    const op = byPath.get(exp.path)
    if (op === undefined) drift({ path: exp.path, missing: true })
    if (op === undefined || op.op !== exp.op) drift({ path: exp.path, op: op?.op })
    if (op === undefined) continue
    const cur = currentHash(v.reader, exp.path)
    if (op.expectedBefore !== cur) throw staleError('op-baseline', { path: exp.path, expected: op.expectedBefore, actual: cur })
    if (op.op !== 'write' || exp.content === undefined) continue
    if (exp.content.text !== undefined) {
      if (op.content.text !== exp.content.text) drift({ path: exp.path, reason: 'content' })
    } else if (exp.content.bytesBase64 !== undefined) {
      if (op.content.bytesBase64 !== exp.content.bytesBase64) drift({ path: exp.path, reason: 'content' })
    }
    if (exp.skillId !== undefined && op.skillId !== exp.skillId) drift({ path: exp.path, reason: 'skill-id' })
    if (exp.mode !== undefined && op.mode !== exp.mode) drift({ path: exp.path, reason: 'mode' })
  }
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

export function requireSkillChanged(v: WriteValidation, skillId: string, actions: readonly string[], opts: { path?: string | undefined; hash?: string | undefined } = {}): void {
  const ok = v.plan.events.some((e) => e.type === 'skill.changed'
    && e.payload.skillId === skillId
    && typeof e.payload.action === 'string' && actions.includes(e.payload.action)
    && (opts.path === undefined || e.payload.path === opts.path)
    && (opts.hash === undefined || e.payload.hash === opts.hash))
  if (!ok) throw planInvalid('skill-event-required', { skillId, actions, ...(opts.path === undefined ? {} : { path: opts.path }) })
}

export function requireMemoryChanged(v: WriteValidation, path: string): void {
  const ok = v.plan.events.some((e) => e.type === 'memory.changed' && e.payload.path === path)
  if (!ok) throw planInvalid('memory-event-required', { path })
}

/* ------------------------------------------------------------------ */
/* Write-observed self evidence (model actors only; 28 §5.1-4)         */
/* ------------------------------------------------------------------ */

export interface ObservedWrite {
  path: string
  hash: string
}

function resourceForObserved(path: string, hash: string): { resource: string; hash: string; paths: string[] } | null {
  if (path.startsWith('skills/')) {
    const parts = path.split('/')
    const id = parts[1] ?? ''
    const rest = parts.slice(2).join('/')
    if (id === '' || rest === '') return null
    if (rest === 'SKILL.md' && parts.length === 3) return { resource: skillResource(id), hash, paths: [path] }
    return { resource: supportResource(id, rest), hash, paths: [path] }
  }
  if (path.startsWith('memory/')) {
    const rel = path.slice('memory/'.length)
    return rel === '' ? null : { resource: memoryResource(rel), hash, paths: [path] }
  }
  return null
}

/**
 * Map committed write ops to read-ledger evidence for a model actor. Archive and
 * marker paths do not mint evidence (the skill is gone or the marker is empty).
 */
export function observeWrites(
  ledger: { record: (actor: TxPlan['actor'], resource: string, hash: string, paths: string[], source: string, at?: number) => void },
  actor: TxPlan['actor'],
  writes: readonly ObservedWrite[],
  at: number,
): void {
  if (!isModelActor(actor)) return
  for (const w of writes) {
    const ref = resourceForObserved(w.path, w.hash)
    if (ref === null) continue
    ledger.record(actor, ref.resource, ref.hash, ref.paths, 'write.observed', at)
  }
}

/** Summary grapheme budget check (28 §5.2-7). */
export function assertGraphemeBudget(value: string, limit: number, field: string): void {
  const chars = graphemeCount(value.trim())
  if (chars > limit) throw new EvolutionError('BUDGET_EXCEEDED', { field, limit, value: chars, unit: 'graphemes' })
}
