import { isEventType, type EventType } from '../shared/events.ts'
import { prepareContent, isValidHash, type ContentKind } from '../shared/content.ts'
import { EvolutionError } from '../shared/errors.ts'
import { LIMITS } from '../shared/limits.ts'
import { assertSkillId, parseLogicalPath, type PathKind } from '../shared/paths.ts'

export type ActorType = 'session' | 'agent' | 'user' | 'system' | 'migration' | 'external'

export interface Actor {
  type: ActorType
  id?: string
}

export interface InputRef {
  /** Evidence resource key, e.g. skill:<id>, support:<id>:<path>, memory:<path>. */
  resource: string
  /** Version hash observed/read; null only for derived-from markers (handler defines). */
  hash: string | null
  /** Logical paths backing the resource; must be non-empty (S8/E1). */
  paths: string[]
}

export interface ContentPayload {
  hash: string
  kind: ContentKind | string
  text?: string
  bytesBase64?: string
  mode?: number
}

export interface WriteOp {
  op: 'write'
  path: string
  pathKind: PathKind
  skillId?: string
  content: ContentPayload
  expectedBefore: string | null
  mode?: number
}

export interface DeleteOp {
  op: 'delete'
  path: string
  pathKind: PathKind
  skillId?: string
  expectedBefore: string
  mode?: number
}

export type ContentOp = WriteOp | DeleteOp

export interface FileDiff {
  path: string
  kind: 'added' | 'modified' | 'deleted' | 'renamed' | 'unchanged'
  beforeHash?: string
  afterHash?: string
  beforeText?: string
  afterText?: string
  binary?: boolean
  summary?: string
}

export interface EventDraft {
  type: EventType
  payload: Record<string, unknown>
}

export interface PlanPolicy {
  requiresApproval: boolean
  pendingOnly?: boolean
  reasons?: string[]
  [key: string]: unknown
}

export interface TxPlan {
  kind: string
  actor: Actor
  title: string
  rationale: string
  baseRevision: number
  inputs: InputRef[]
  ops: ContentOp[]
  events: EventDraft[]
  preview: { files: FileDiff[]; state?: unknown[] }
  policy: PlanPolicy
  meta?: Record<string, unknown>
  summary?: string
}

export interface FileChange {
  path: string
  op: 'write' | 'delete'
  pathKind: PathKind
  skillId?: string
  beforeHash: string | null
  afterHash: string | null
  mode: number
}

export interface TxReceipt {
  txId: string
  /** Final revision after materialize finalize (current DB rev). */
  rev: number
  /** Revision of the content A transaction itself (history version for its ops). */
  contentRev?: number
  baseRevision: number
  class: 'A' | 'B'
  kind: string
  files: FileChange[]
  events: EventDraft[]
  warnings: import('../shared/errors.ts').Warning[]
  materialized: 'done' | 'partial'
  finalizeTxId?: string
}

export type ProposalStatus = 'pending' | 'applied' | 'stale' | 'rejected' | 'cancelled'
export type RunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted'

export interface ProposalView {
  proposalId: string
  kind: string
  status: ProposalStatus
  applicable: boolean
  plan: TxPlan | null
  baseRevision: number
  reportArtifactId: string | null
  runId: string | null
  createdBy: Actor
  createdAt: number
  decidedBy: Actor | null
  decidedAt: number | null
  appliedTx: string | null
  reason: string | null
}

export interface ValidationIssue {
  code: string
  params?: Record<string, unknown>
  message?: string
}

export interface ValidationReport {
  ok: boolean
  issues: ValidationIssue[]
}

export interface VersionEntry {
  version: number
  txId: string
  unit: string
  runId: string | null
  skillId?: string
  at: number
  action: 'create' | 'update' | 'delete' | 'archive' | 'restore' | 'undo' | 'external' | 'migration' | 'other'
  path: string
  hash: string | null
  chars: number
  summary?: string
  undoable: boolean
  reason?: string
}

export interface HistoryPage {
  items: VersionEntry[]
  nextCursor: string | null
}

export interface UndoBuild {
  kind: 'noop' | 'plan'
  reason?: string
  plan?: TxPlan
}

const RESERVED_PREFIXES = ['proposal.', 'external.', 'conflict', 'materialize.', 'migration', 'run.', 'tx.']
const BUILTIN_EDIT_KINDS = new Set(['undo', 'restore'])

export function isReservedPlanKind(kind: string): boolean {
  if (BUILTIN_EDIT_KINDS.has(kind)) return false
  return RESERVED_PREFIXES.some((p) => kind === p || kind.startsWith(p))
}

export function isBuiltinEditKind(kind: string): boolean {
  return BUILTIN_EDIT_KINDS.has(kind)
}

function invalid(reason: string, detail: Record<string, unknown> = {}): EvolutionError {
  return new EvolutionError('PLAN_INVALID', { reason, ...detail })
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function validateActor(actor: unknown, where: string): Actor {
  if (!isPlainObject(actor)) throw invalid('actor', { where })
  const type = actor.type
  if (type !== 'session' && type !== 'agent' && type !== 'user' && type !== 'system' && type !== 'migration' && type !== 'external') {
    throw invalid('actor-type', { where, type })
  }
  if (actor.id !== undefined && typeof actor.id !== 'string') throw invalid('actor-id', { where })
  return { type, ...(typeof actor.id === 'string' ? { id: actor.id } : {}) }
}

function validateInputs(inputs: unknown): InputRef[] {
  if (!Array.isArray(inputs)) throw invalid('inputs')
  return inputs.map((raw, i) => {
    if (!isPlainObject(raw)) throw invalid('input', { index: i })
    if (typeof raw.resource !== 'string' || raw.resource.length === 0 || raw.resource.length > 256) {
      throw invalid('input-resource', { index: i })
    }
    if (raw.hash !== null && !isValidHash(raw.hash)) throw invalid('input-hash', { index: i })
    if (!Array.isArray(raw.paths) || raw.paths.length === 0) {
      throw new EvolutionError('PLAN_INVALID', { reason: 'input-paths-required', index: i, resource: raw.resource })
    }
    const paths: string[] = []
    for (const p of raw.paths) {
      if (typeof p !== 'string') throw invalid('input-path', { index: i })
      const parsed = parseLogicalPath(p)
      if (!paths.includes(parsed.path)) paths.push(parsed.path)
    }
    return { resource: raw.resource, hash: raw.hash as string | null, paths }
  })
}

function validateMode(value: unknown, where: string): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 0o777) {
    throw invalid('mode', { where })
  }
  return value
}

function validateOp(raw: unknown, index: number): ContentOp {
  if (!isPlainObject(raw)) throw invalid('op', { index })
  if (raw.op !== 'write' && raw.op !== 'delete') throw invalid('op-kind', { index })
  if (typeof raw.path !== 'string') throw invalid('op-path', { index })
  const parsed = parseLogicalPath(raw.path)
  const pathKind = raw.pathKind
  if (pathKind !== parsed.kind) throw invalid('path-kind', { index, path: parsed.path, expected: parsed.kind, got: pathKind })

  let skillId: string | undefined
  if (parsed.kind === 'archive') {
    if (typeof raw.skillId !== 'string') throw invalid('archive-skill-id', { index, path: parsed.path })
    skillId = assertSkillId(raw.skillId)
  } else if (parsed.kind === 'memory') {
    if (raw.skillId !== undefined && raw.skillId !== null) throw invalid('memory-skill-id', { index })
  } else {
    skillId = parsed.skillId
    if (raw.skillId !== undefined && raw.skillId !== skillId) throw invalid('skill-id-mismatch', { index })
  }

  if (raw.op === 'write') {
    if (!isPlainObject(raw.content)) throw invalid('content', { index })
    const c = raw.content
    if (typeof c.kind !== 'string' || c.kind.length === 0) throw invalid('content-kind', { index })
    if (typeof c.hash !== 'string' || !isValidHash(c.hash)) throw invalid('content-hash', { index })
    if (c.mode !== undefined) validateMode(c.mode, `ops[${index}].content.mode`)
    const prepared = prepareContent({
      kind: c.kind,
      ...(typeof c.text === 'string' ? { text: c.text } : {}),
      ...(typeof c.bytesBase64 === 'string' ? { bytesBase64: c.bytesBase64 } : {}),
      hash: c.hash,
    })
    if (raw.expectedBefore !== null && !isValidHash(raw.expectedBefore)) throw invalid('expected-before', { index })
    const expectedBefore = raw.expectedBefore as string | null
    if (expectedBefore === prepared.hash) throw invalid('no-op-write', { index, path: parsed.path })
    const mode = validateMode(raw.mode, `ops[${index}].mode`) ?? validateMode(c.mode, `ops[${index}].content.mode`)
    void mode
    return {
      op: 'write',
      path: parsed.path,
      pathKind: parsed.kind,
      ...(skillId ? { skillId } : {}),
      content: {
        hash: prepared.hash,
        kind: prepared.kind,
        ...(prepared.text !== null ? { text: prepared.text } : { bytesBase64: Buffer.from(prepared.bytes!).toString('base64') }),
        ...(c.mode !== undefined ? { mode: c.mode as number } : {}),
      },
      expectedBefore,
      ...(raw.mode !== undefined ? { mode: raw.mode as number } : {}),
    } satisfies WriteOp
  }

  // delete
  if (typeof raw.expectedBefore !== 'string' || !isValidHash(raw.expectedBefore)) throw invalid('expected-before', { index })
  const mode = validateMode(raw.mode, `ops[${index}].mode`)
  return {
    op: 'delete',
    path: parsed.path,
    pathKind: parsed.kind,
    ...(skillId ? { skillId } : {}),
    expectedBefore: raw.expectedBefore,
    ...(mode !== undefined ? { mode } : {}),
  } satisfies DeleteOp
}

export function validateEventDrafts(raw: unknown): EventDraft[] {
  if (!Array.isArray(raw)) throw invalid('events')
  if (raw.length > LIMITS.maxEventsPerTx) throw new EvolutionError('PLAN_TOO_LARGE', { field: 'events', count: raw.length, max: LIMITS.maxEventsPerTx })
  return raw.map((e, i) => {
    if (!isPlainObject(e)) throw new EvolutionError('EVENT_INVALID', { index: i, reason: 'shape' })
    if (!isEventType(e.type)) throw new EvolutionError('EVENT_INVALID', { index: i, type: e.type })
    if (!isPlainObject(e.payload)) throw new EvolutionError('EVENT_INVALID', { index: i, type: e.type, reason: 'payload' })
    let json: string
    try {
      json = JSON.stringify(e.payload)
    } catch {
      throw new EvolutionError('EVENT_INVALID', { index: i, type: e.type, reason: 'not-serializable' })
    }
    if (Buffer.byteLength(json, 'utf8') > LIMITS.maxEventPayloadBytes) {
      throw new EvolutionError('EVENT_INVALID', { index: i, type: e.type, reason: 'payload-too-large' })
    }
    return { type: e.type, payload: e.payload }
  })
}

function validatePreview(raw: unknown): { files: FileDiff[]; state?: unknown[] } {
  if (!isPlainObject(raw)) throw invalid('preview')
  if (!Array.isArray(raw.files)) throw invalid('preview-files')
  if (raw.files.length > 512) throw invalid('preview-files-too-many')
  for (const [i, f] of raw.files.entries()) {
    if (!isPlainObject(f)) throw invalid('preview-file', { index: i })
    if (typeof f.path !== 'string' || typeof f.kind !== 'string') throw invalid('preview-file-shape', { index: i })
    parseLogicalPath(f.path)
  }
  if (raw.state !== undefined && !Array.isArray(raw.state)) throw invalid('preview-state')
  return { files: raw.files as FileDiff[], ...(raw.state !== undefined ? { state: raw.state as unknown[] } : {}) }
}

/**
 * Structural validation only (no DB, no policy, no handler). Throws EvolutionError on the first issue.
 * Returns a normalized, safe copy; content hashes/base64 are canonicalized.
 */
export function validatePlanShape(input: unknown): TxPlan {
  if (!isPlainObject(input)) throw invalid('plan')
  const kind = input.kind
  if (typeof kind !== 'string' || kind.length === 0 || kind.length > 80) throw invalid('kind')
  if (kind.trim() !== kind || /[\s]/.test(kind)) throw invalid('kind-shape', { kind })
  if (isReservedPlanKind(kind)) throw invalid('reserved-kind', { kind })
  const actor = validateActor(input.actor, 'plan.actor')
  const title = input.title
  const rationale = input.rationale
  if (typeof title !== 'string' || title.length === 0 || title.length > 200) throw invalid('title')
  if (typeof rationale !== 'string' || rationale.length > 4000) throw invalid('rationale')
  if (typeof input.baseRevision !== 'number' || !Number.isInteger(input.baseRevision) || input.baseRevision < 0) {
    throw invalid('base-revision')
  }
  const inputs = validateInputs(input.inputs)
  if (!Array.isArray(input.ops) || input.ops.length === 0) throw invalid('ops')
  if (input.ops.length > 256) throw new EvolutionError('PLAN_TOO_LARGE', { field: 'ops', count: input.ops.length })
  const ops = input.ops.map((op, i) => validateOp(op, i))
  const seen = new Set<string>()
  for (const op of ops) {
    if (seen.has(op.path)) throw invalid('duplicate-path', { path: op.path })
    seen.add(op.path)
  }
  const events = validateEventDrafts(input.events ?? [])
  const preview = validatePreview(input.preview)
  if (!isPlainObject(input.policy)) throw invalid('policy')
  if (typeof input.policy.requiresApproval !== 'boolean') throw invalid('policy-requires-approval')
  const pendingOnly = input.policy.pendingOnly
  if (pendingOnly !== undefined && typeof pendingOnly !== 'boolean') throw invalid('policy-pending-only')
  if (input.policy.reasons !== undefined && !Array.isArray(input.policy.reasons)) throw invalid('policy-reasons')
  const meta = input.meta === undefined ? undefined : input.meta
  if (meta !== undefined && !isPlainObject(meta)) throw invalid('meta')
  if (input.summary !== undefined && typeof input.summary !== 'string') throw invalid('summary')

  const plan: TxPlan = {
    kind,
    actor,
    title,
    rationale,
    baseRevision: input.baseRevision,
    inputs,
    ops,
    events,
    preview,
    policy: {
      ...input.policy,
      requiresApproval: input.policy.requiresApproval,
      ...(pendingOnly !== undefined ? { pendingOnly } : {}),
    },
    ...(meta !== undefined ? { meta: meta as Record<string, unknown> } : {}),
    ...(input.summary !== undefined ? { summary: input.summary as string } : {}),
  }
  assertPlanSize(plan)
  return plan
}

export function assertPlanSize(plan: TxPlan): void {
  let json: string
  try {
    json = JSON.stringify(plan)
  } catch {
    throw invalid('not-serializable')
  }
  const bytes = Buffer.byteLength(json, 'utf8')
  if (bytes > LIMITS.maxPlanBytes) {
    throw new EvolutionError('PLAN_TOO_LARGE', { field: 'plan', bytes, max: LIMITS.maxPlanBytes })
  }
}

export function serializePlan(plan: TxPlan): string {
  assertPlanSize(plan)
  return JSON.stringify(plan)
}

export function deserializePlan(json: string): TxPlan {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch (e) {
    throw invalid('plan-json', { cause: e instanceof Error ? e.message : String(e) })
  }
  return validatePlanShape(raw)
}

export function buildPlanSize(plan: TxPlan): number {
  return Buffer.byteLength(JSON.stringify(plan), 'utf8')
}

export function validateInputPathsPresent(rawInputs: unknown): void {
  if (!Array.isArray(rawInputs)) return
  for (const raw of rawInputs) {
    if (isPlainObject(raw) && (!Array.isArray(raw.paths) || raw.paths.length === 0)) {
      throw new EvolutionError('PLAN_INVALID', { reason: 'input-paths-required', resource: raw.resource })
    }
  }
}
