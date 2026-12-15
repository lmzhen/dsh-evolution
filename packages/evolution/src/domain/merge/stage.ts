/**
 * In-memory merge authoring stage + child-scoped registry (10 §6.5-6.6, DCR-G3-2).
 *
 * 1.0 keeps no persistent staging tree or pair ledger: the stage is an in-memory workspace
 * populated from read-only DB snapshots (A, B and the existing target's body/support), writable
 * only under `merged/<target>/` by the bound authoring child in the `author` phase. Once the
 * authoring result is turned into a `TxPlan` the stage is discarded; a crash loses only the
 * in-flight authoring, which can be re-run. `merge_stage` keeps the old list/read/write/copy
 * contract and error vocabulary.
 */
import { pairKey, rowIdOf } from './identity.ts'
import type { MergeAuthoringInputs } from './authoring.ts'

export type StageArea = 'sources' | 'merged'
export type StagePhase = 'decide' | 'author'

export interface MergeStageContext {
  readonly runId: string
  readonly childId: string
  readonly phase: StagePhase
}

export interface MergeStageData {
  readonly runId: string
  readonly pairKey: string
  readonly rowId: string
  readonly pair: { a: string; b: string }
  readonly target: string
  readonly mode: 'merge-into-existing' | 'create-umbrella'
  readonly targetExisted: boolean
  /** Read-only source names readable through `area=sources`: pair + existing target. */
  readonly sourceNames: string[]
  /** name -> (skill-relative path -> text); always includes SKILL.md. */
  readonly readOnly: Map<string, Map<string, string>>
  /** merged path (relative to merged/<target>) -> text. */
  readonly merged: Map<string, string>
}

export type StageToolOp =
  | { readonly op: 'list'; readonly area: StageArea; readonly path?: string; readonly source?: string }
  | { readonly op: 'read'; readonly area: StageArea; readonly path: string; readonly source?: string }
  | { readonly op: 'write'; readonly path: string; readonly content: string }
  | { readonly op: 'copy'; readonly source: string; readonly from: string; readonly to: string }

export type StageToolErrorCode = 'not-merge-child' | 'phase' | 'not-found' | 'io' | 'bad-path'

export interface StageToolFailure {
  readonly ok: false
  readonly code: StageToolErrorCode
  readonly message: string
  readonly diagnostic?: unknown
}

export interface StageToolSuccess {
  readonly ok: true
  readonly value?: unknown
}

export type StageToolResult = StageToolSuccess | StageToolFailure

/** Build the in-memory stage from collected authoring inputs (read-only snapshots). */
export function createMergeStage(inputs: MergeAuthoringInputs, runId: string): MergeStageData {
  const readOnly = new Map<string, Map<string, string>>()
  const addSnapshot = (name: string, snapshot: { content: string; support: ReadonlyArray<{ path: string; content: string }> }): void => {
    const files = new Map<string, string>()
    files.set('SKILL.md', snapshot.content)
    for (const file of snapshot.support) files.set(file.path, file.content)
    readOnly.set(name, files)
  }
  addSnapshot(inputs.pair.a, inputs.readOnly.a)
  addSnapshot(inputs.pair.b, inputs.readOnly.b)
  if (inputs.readOnly.target !== null) addSnapshot(inputs.target.name, inputs.readOnly.target)
  const key = pairKey(inputs.pair.a, inputs.pair.b)
  return {
    runId,
    pairKey: key,
    rowId: rowIdOf(key),
    pair: { a: inputs.pair.a, b: inputs.pair.b },
    target: inputs.target.name,
    mode: inputs.target.mode,
    targetExisted: inputs.target.exists,
    sourceNames: [...inputs.sourceNames],
    readOnly,
    merged: new Map<string, string>(),
  }
}

/** Safe single path component (no separators, dot segments, control characters or drive colons). */
export function isSafePathComponent(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 128
    && value !== '.'
    && value !== '..'
    && !value.includes('/')
    && !value.includes('\\')
    && !value.includes(':')
    && !/[\u0000-\u001f\u007f]/.test(value)
}

/** Safe skill-relative path for staged files (non-empty, no absolute/backslash/dot/drive segments). */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 240) return false
  if (value.startsWith('/') || value.includes('\\') || value.includes('\u0000')) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..' && !segment.includes(':') && !/[\u0000-\u001f\u007f]/.test(segment))
}

function listEntries(files: ReadonlyMap<string, string>, rel: string): string[] | null {
  if (rel === '') {
    const names = new Set<string>()
    for (const key of files.keys()) names.add(key.split('/')[0] as string)
    return [...names].sort()
  }
  if (files.has(rel)) return null
  const prefix = `${rel}/`
  const names = new Set<string>()
  for (const key of files.keys()) {
    if (!key.startsWith(prefix)) continue
    const segment = key.slice(prefix.length).split('/')[0]
    if (segment !== undefined && segment !== '') names.add(segment)
  }
  return names.size === 0 ? null : [...names].sort()
}

type AreaResolution = { ok: true; files: ReadonlyMap<string, string> } | { ok: false; message: string }

function areaFiles(stage: MergeStageData, area: StageArea, source?: string): AreaResolution {
  if (area === 'merged') return { ok: true, files: stage.merged }
  if (typeof source !== 'string' || !stage.sourceNames.includes(source)) {
    return { ok: false, message: `source is not in the staging manifest: ${String(source)}` }
  }
  const files = stage.readOnly.get(source)
  if (files === undefined) return { ok: false, message: `source is not in the staging manifest: ${String(source)}` }
  return { ok: true, files }
}

function ioError(message: string): StageToolFailure {
  return { ok: false, code: 'io', message }
}

/**
 * Apply one `merge_stage` operation against a bound stage (pure; no IO).
 * write/copy are refused outside the author phase; list/read only see the bound stage.
 */
export function applyStageOp(stage: MergeStageData, ctx: MergeStageContext, op: StageToolOp): StageToolResult {
  if (op.op === 'write' || op.op === 'copy') {
    if (ctx.phase !== 'author') return { ok: false, code: 'phase', message: 'merge_stage write/copy is only allowed in the author phase' }
  }
  if (op.op === 'list') {
    const path = op.path ?? ''
    if (path !== '' && !isSafeRelativePath(path)) return ioError(`list: unsafe staged path: ${path}`)
    const area = areaFiles(stage, op.area, op.source)
    if (!area.ok) return ioError(`list: ${area.message}`)
    const entries = listEntries(area.files, path)
    if (entries === null) return { ok: false, code: 'not-found', message: 'list: not found' }
    return { ok: true, value: entries }
  }
  if (op.op === 'read') {
    if (!isSafeRelativePath(op.path)) return ioError(`read: unsafe staged path: ${op.path}`)
    const area = areaFiles(stage, op.area, op.source)
    if (!area.ok) return ioError(`read: ${area.message}`)
    const value = area.files.get(op.path)
    if (value === undefined) return { ok: false, code: 'not-found', message: 'read: not found' }
    return { ok: true, value }
  }
  if (op.op === 'write') {
    if (!isSafeRelativePath(op.path)) return ioError(`unsafe staged path: ${op.path}`)
    stage.merged.set(op.path, op.content)
    return { ok: true, value: { path: op.path } }
  }
  if (!isSafeRelativePath(op.from) || !isSafeRelativePath(op.to)) return ioError('unsafe staged copy path')
  const area = areaFiles(stage, 'sources', op.source)
  if (!area.ok) return ioError(`source file is not readable: ${op.from}`)
  const sourceValue = area.files.get(op.from)
  if (sourceValue === undefined) return ioError(`source file is not readable: ${op.from}`)
  stage.merged.set(op.to, sourceValue)
  return { ok: true, value: { path: op.to } }
}

/** Resolve the calling child id from the platform tool execution context (rc.2 shape). */
export function childIdOf(exec: unknown): string | undefined {
  if (typeof exec !== 'object' || exec === null) return undefined
  const agent = (exec as { agent?: unknown }).agent
  if (typeof agent !== 'object' || agent === null) return undefined
  const session = (agent as { session?: unknown }).session
  if (typeof session === 'object' && session !== null) {
    const id = (session as { id?: unknown }).id
    if (typeof id === 'string') return id
  }
  const sessionId = (agent as { sessionId?: unknown }).sessionId
  return typeof sessionId === 'string' ? sessionId : undefined
}

interface StageBinding {
  stage: MergeStageData
  ctx: MergeStageContext
}

/** Child-scoped stage bindings: only the bound authoring child may use merge_stage on its stage. */
export class MergeStageRegistry {
  readonly #bindings = new Map<string, StageBinding>()

  bind(childId: string, ctx: Omit<MergeStageContext, 'childId'>, stage: MergeStageData): void {
    if (typeof childId !== 'string' || childId.length === 0) throw new Error('merge_stage: childId is required')
    this.#bindings.set(childId, { stage, ctx: { ...ctx, childId } })
  }

  unbind(childId: string): void {
    this.#bindings.delete(childId)
  }

  clear(): void {
    this.#bindings.clear()
  }

  resolve(exec: unknown): StageBinding | undefined {
    const childId = childIdOf(exec)
    return childId === undefined ? undefined : this.#bindings.get(childId)
  }

  /** Diagnostic view for a refused tool call; names only, no content. */
  snapshot(exec: unknown): { childId?: string; bound: number; authors: number } {
    const childId = childIdOf(exec)
    const bindings = [...this.#bindings.values()]
    return {
      ...(childId === undefined ? {} : { childId }),
      bound: bindings.length,
      authors: bindings.filter((binding) => binding.ctx.phase === 'author').length,
    }
  }
}
