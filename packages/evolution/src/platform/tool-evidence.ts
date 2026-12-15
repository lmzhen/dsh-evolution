/**
 * Tool-event evidence + usage recording (28 §5.1; 10 §6.4), split from `tool-events.ts`
 * (event normalization lives there). Platform imports no domain: DB reads, the evidence
 * ledger, the usage service and the review/session probes arrive as narrow injected ports
 * assembled by the rows.
 *
 * Rules:
 * - `skill` tool result / `/name` invocation → `skill:<id>` evidence only when the
 *   `<skill_instructions>` body hash-equals the provider body (the short `SkillBodyMap`
 *   first, then the current DB published body via `readSkill`); evidence records the
 *   SKILL.md content hash. Failed/truncated/frameless/mismatched results never record.
 * - configured file tools (`skills.supportReadToolNames`, default `['read']`) → a path
 *   under the skills root maps to `skills/<id>/<rel>`; a complete platform `read`
 *   envelope/meta is reconstructed and must hash-equal the current DB support content;
 *   generic file tools whose result text is the raw content compare directly. Failures,
 *   binary, truncation and mismatches never record.
 * - usage view/support bumps go through the injected `usage` port (`UsageService` →
 *   `home.state` B tx, the only write path); the review channel is never user demand;
 *   `sessionAudited` gates scoped sessions. No DB handle, no write lock, no persistence
 *   here; every path is failure-contained (diagnostics/logger only, never throws).
 */
import { sha256Hex } from '../shared/content.ts'
import {
  DEFAULT_SUPPORT_READ_TOOL_NAMES,
  SKILL_TOOL_NAME,
  ToolDispatchNormalizer,
  isRecord,
  pathArgumentOf,
  skillEnvelopeOf,
  skillNameOf,
  type SessionLike,
  type SkillBodyMap,
  type ToolActor,
  type ToolEventLike,
} from './tool-events.ts'

/** Narrow injected ports the recorder reads (assembled by rows over domain services). */
export interface ToolEventsDeps {
  /** skills root used to map a file read path to `skills/<id>/<rel>`. */
  readonly skillsRoot: string
  /** File-tool names that read one support file (`skills.usage.supportReadToolNames`). */
  readonly supportReadToolNames?: readonly string[]
  /** Resolve a skill's current SKILL.md hash + provider body (DB read only). */
  readonly readSkill?: (name: string) => { readonly hash: string; readonly body: string } | null
  /** Resolve a support file's current hash + text (DB read only); null when absent/binary. */
  readonly readSupport?: (skillId: string, rel: string) => { readonly hash: string; readonly text: string } | null
  /** Record one ledger entry (`home.evidence.record`). */
  readonly recordEvidence?: (actor: ToolActor, resource: string, hash: string, paths: string[], source: string) => void
  /** Usage telemetry (`UsageService.bumpView` / `bumpSupportRead`; B tx through `home.state`). */
  readonly usage?: {
    bumpView(skillId: string, options: { sessionId?: string; actor?: ToolActor; create?: boolean }): unknown
    bumpSupportRead(skillId: string, rel: string, options: { sessionId?: string; actor?: ToolActor; create?: boolean }): unknown
  }
  /** Provider body → SKILL.md hash short map (optional; DB comparison is the fallback). */
  readonly bodyMap?: SkillBodyMap
  /** Review channel predicate: reads during a review are not user demand (usage skipped). */
  readonly isReviewSession?: (sessionId: string) => boolean
  /** `sessionScoped` audit probe; usage is skipped when it answers false. */
  readonly sessionAudited?: (sessionId: string) => boolean
  /** Diagnostics sink subset (failure isolation). */
  readonly diagnostics?: { record(area: string, event: { code: string; detail?: string }): void }
  /** Logger subset for read/usage failures. */
  readonly logger?: { warn(message: string): void }
}

/** Input for one explicit skill-read observation. */
export interface SkillReadInput {
  readonly actor: ToolActor
  readonly sessionId?: string | undefined
  /** Skill name from the tool arguments / invocation source (envelope name must agree). */
  readonly name: string
  /** Model-facing result/injection text carrying the `<skill_content>` envelope. */
  readonly resultText: string
}

/** Input for one explicit support-read observation. */
export interface SupportReadInput {
  readonly actor: ToolActor
  readonly sessionId?: string | undefined
  readonly toolName: string
  /** Raw tool arguments (native JSON string or PTC object). */
  readonly arguments: unknown
  /** Model-facing result text. */
  readonly resultText: string
  /** Persisted tool-result meta (platform `read` window), when present. */
  readonly meta?: unknown
}

/** Public recorder surface: event ingestion plus the narrow manual record APIs. */
export interface ToolEventsRecorder {
  /** Ingest one `session/event`; total (never throws). */
  handleEvent(session: SessionLike | undefined, event: ToolEventLike, context?: { readonly actor?: ToolActor }): void
  /** Record one successful skill-body read (evidence + usage view); true on a hash match. */
  recordSkillRead(input: SkillReadInput): boolean
  /** Record one successful support-file read (evidence + usage support); true on a hash match. */
  recordSupportRead(input: SupportReadInput): boolean
  /** Usage-only view observation (no evidence); review channel and missing session are skipped. */
  recordView(skillId: string, sessionId: string | undefined, actor?: ToolActor): void
  /** Usage-only support observation (no evidence); review channel and missing session are skipped. */
  recordSupportView(skillId: string, rel: string, sessionId: string | undefined, actor?: ToolActor): void
}

/* ---------------- support-read path / text reconstruction ---------------- */

/** Logical support target mapped from one host/read path. */
export interface SupportTarget {
  readonly skillId: string
  readonly rel: string
}

/**
 * Map a read path to `skills/<id>/<rel>`: a path under the configured skills root, an
 * absolute path carrying a `/skills/` marker, or a logical `skills/...` path. `..`
 * segments, empty paths and `SKILL.md` (the body, not a support file) are refused.
 * @param rawPath - path from the read meta/envelope/arguments.
 * @param skillsRoot - absolute skills root of the home.
 * @returns target, or null when the path is not a support file of this root.
 */
export function mapSupportPath(rawPath: string, skillsRoot: string): SupportTarget | null {
  const normalized = rawPath.replace(/\\/g, '/').trim()
  if (normalized === '' || normalized.includes('\u0000')) return null
  if (normalized.split('/').some((part) => part === '..')) return null
  const root = skillsRoot.replace(/\\/g, '/').replace(/\/+$/, '')
  let relative: string | null = null
  if (root !== '' && normalized.toLowerCase().startsWith(root.toLowerCase() + '/')) relative = normalized.slice(root.length + 1)
  else if (normalized.toLowerCase().startsWith('skills/')) relative = normalized.slice('skills/'.length)
  else {
    const at = normalized.toLowerCase().lastIndexOf('/skills/')
    if (at !== -1) relative = normalized.slice(at + '/skills/'.length)
  }
  if (relative === null) return null
  const parts = relative.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length < 3) return null
  const [skillId, ...rest] = parts
  if (skillId === undefined || skillId === '') return null
  if (rest.length === 1 && rest[0] === 'SKILL.md') return null
  return { skillId, rel: rest.join('/') }
}

/** The platform `read` tool's persisted `meta` window subset (`FsReadMeta`). */
export interface ReadWindowMeta {
  readonly path: string
  readonly offset: number
  readonly totalLines: number
  readonly lines: ReadonlyArray<{ readonly number: number; readonly text: string }>
}

function readWindowMetaOf(meta: unknown): ReadWindowMeta | null {
  if (!isRecord(meta)) return null
  const { path, offset, totalLines, lines } = meta
  if (typeof path !== 'string' || path === '' || typeof offset !== 'number' || typeof totalLines !== 'number' || !Array.isArray(lines)) return null
  const out: Array<{ number: number; text: string }> = []
  for (const line of lines) {
    if (!isRecord(line) || typeof line.number !== 'number' || typeof line.text !== 'string') return null
    out.push({ number: line.number, text: line.text })
  }
  return { path, offset, totalLines, lines: out }
}

const TRUNCATED_LINE_RE = /\.\.\. \(line truncated to \d+ chars\)$/

/** Candidate raw texts reconstructed from one complete numbered read window. */
function readWindowCandidates(window: ReadWindowMeta): string[] | null {
  if (window.offset !== 1 || window.lines.length !== window.totalLines) return null
  for (let index = 0; index < window.lines.length; index += 1) {
    const line = window.lines[index]!
    if (line.number !== index + 1) return null
    if (TRUNCATED_LINE_RE.test(line.text)) return null
  }
  const texts = window.lines.map((line) => line.text)
  const lf = texts.join('\n')
  const candidates = [lf, lf + '\n']
  if (texts.length > 0) {
    const crlf = texts.join('\r\n')
    candidates.push(crlf, crlf + '\r\n')
  }
  return candidates
}

/** Parse a platform `read` envelope (`<path>…</path><type>file</type><content>…</content>`). */
function parseReadEnvelope(resultText: string): { path: string; body: string } | null {
  const match = /^<path>([^\n]*)<\/path>\n<type>file<\/type>\n<content>\n([\s\S]*)\n<\/content>\s*$/.exec(resultText)
  if (match === null) return null
  return { path: match[1] ?? '', body: match[2] ?? '' }
}

/**
 * Extract candidate raw file texts from one successful file-tool result.
 * A platform `read` result is accepted only when the read covered the whole file: the
 * `meta` window (when present) must be offset 1, contiguous, complete and untruncated,
 * and the result text must end with the end-of-file footer (`End of file - total N lines`).
 * A generic file tool whose result text is the raw content yields one candidate.
 * @param resultText - model-facing result text.
 * @param meta - persisted `tool/result` meta (platform `read` window) when present.
 * @returns resolved path (when framed) and candidate raw texts; empty candidates = not usable.
 */
export function supportReadCandidates(resultText: string, meta: unknown): { readonly path: string | null; readonly candidates: string[] } {
  const window = readWindowMetaOf(meta)
  const envelope = parseReadEnvelope(resultText)
  if (window !== null) {
    const footer = `\n\n(End of file - total ${window.totalLines} lines)\n</content>`
    if (!resultText.replace(/\s+$/, '').endsWith(footer)) return { path: window.path, candidates: [] }
    const candidates = readWindowCandidates(window)
    if (candidates === null || (envelope !== null && envelope.path !== '' && envelope.path !== window.path)) return { path: window.path, candidates: [] }
    return { path: window.path, candidates }
  }
  if (envelope !== null) {
    const footer = /(?:^|\n\n)\(End of file - total (\d+) lines\)$/.exec(envelope.body)
    if (footer === null) return { path: envelope.path, candidates: [] }
    const total = Number(footer[1])
    const lineBlock = envelope.body.slice(0, envelope.body.length - footer[0].length).replace(/^\n+/, '')
    if (lineBlock === '') return { path: envelope.path, candidates: total === 0 ? ['', '\n'] : [] }
    const lines: Array<{ number: number; text: string }> = []
    for (const raw of lineBlock.split('\n')) {
      const match = /^(\d+): (.*)$/.exec(raw)
      if (match === null) return { path: envelope.path, candidates: [] }
      lines.push({ number: Number(match[1]), text: match[2] ?? '' })
    }
    return { path: envelope.path, candidates: readWindowCandidates({ path: envelope.path, offset: 1, totalLines: total, lines }) ?? [] }
  }
  return { path: null, candidates: resultText === '' ? [] : [resultText] }
}

/* ---------------- recorder ---------------- */

interface Ops {
  readonly deps: ToolEventsDeps
  readonly supportTools: readonly string[]
  readonly record: (event: { code: string; detail?: string }) => void
  readonly warn: (message: string) => void
  readonly isReview: (sessionId: string) => boolean
}

function errorDetail(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 160)
}

function createOps(deps: ToolEventsDeps): Ops {
  const record = (event: { code: string; detail?: string }): void => {
    try {
      deps.diagnostics?.record('tools', event)
    } catch {
      // Diagnostics are advisory.
    }
  }
  const warn = (message: string): void => {
    try {
      deps.logger?.warn(message)
    } catch {
      // Logger failures never affect observation.
    }
  }
  const isReview = (sessionId: string): boolean => {
    try {
      return deps.isReviewSession?.(sessionId) === true
    } catch {
      return false
    }
  }
  return { deps, supportTools: deps.supportReadToolNames ?? DEFAULT_SUPPORT_READ_TOOL_NAMES, record, warn, isReview }
}

function observeUsage(ops: Ops, kind: 'view' | 'support', skillId: string, rel: string | null, sessionId: string | undefined, actor: ToolActor): void {
  const { deps, record, warn, isReview } = ops
  try {
    if (sessionId === undefined || sessionId === '') return
    if (isReview(sessionId)) return
    if (deps.sessionAudited !== undefined && !deps.sessionAudited(sessionId)) return
    // Creation-free observation (old observeRead/recordSupportRead): records are authored by
    // write telemetry / legacy import, never minted by a read.
    const options = { sessionId, actor, create: false }
    const pending = kind === 'view'
      ? deps.usage?.bumpView(skillId, options)
      : rel === null ? undefined : deps.usage?.bumpSupportRead(skillId, rel, options)
    void Promise.resolve(pending).catch((error: unknown) => {
      record({ code: 'tool-events.usage-failed', detail: `${skillId}: ${errorDetail(error)}` })
      warn(`evolution: usage telemetry write failed for "${skillId}": ${errorDetail(error)}`)
    })
  } catch (error) {
    record({ code: 'tool-events.usage-failed', detail: `${skillId}: ${errorDetail(error)}` })
  }
}

function recordSkillReadImpl(ops: Ops, input: SkillReadInput): boolean {
  const { deps, record } = ops
  try {
    const envelope = skillEnvelopeOf(input.resultText)
    if (envelope === null) return false
    if (envelope.name !== null && envelope.name !== input.name) return false
    let matched = deps.bodyMap?.resolve(input.name, sha256Hex(envelope.body)) ?? null
    if (matched === null) {
      let current: { readonly hash: string; readonly body: string } | null = null
      try {
        current = deps.readSkill?.(input.name) ?? null
      } catch (error) {
        record({ code: 'tool-events.read-failed', detail: `skill:${input.name}: ${errorDetail(error)}` })
      }
      if (current !== null && current.body === envelope.body) matched = { skillId: input.name, hash: current.hash }
    }
    if (matched === null) return false
    try {
      deps.recordEvidence?.(input.actor, `skill:${matched.skillId}`, matched.hash, [`skills/${matched.skillId}/SKILL.md`], 'tool.skill')
    } catch (error) {
      record({ code: 'tool-events.evidence-failed', detail: `skill:${matched.skillId}: ${errorDetail(error)}` })
    }
    observeUsage(ops, 'view', matched.skillId, null, input.sessionId, input.actor)
    return true
  } catch (error) {
    record({ code: 'tool-events.read-failed', detail: `skill:${input.name}: ${errorDetail(error)}` })
    return false
  }
}

function recordSupportReadImpl(ops: Ops, input: SupportReadInput): boolean {
  const { deps, record } = ops
  try {
    if (!ops.supportTools.includes(input.toolName)) return false
    const extracted = supportReadCandidates(input.resultText, input.meta)
    if (extracted.candidates.length === 0) return false
    const rawPath = extracted.path ?? pathArgumentOf(input.arguments)
    if (rawPath === null || rawPath === '') return false
    const target = mapSupportPath(rawPath, deps.skillsRoot)
    if (target === null) return false
    let current: { readonly hash: string; readonly text: string } | null = null
    try {
      current = deps.readSupport?.(target.skillId, target.rel) ?? null
    } catch (error) {
      record({ code: 'tool-events.read-failed', detail: `support:${target.skillId}:${target.rel}: ${errorDetail(error)}` })
    }
    if (current === null || current.text === null) return false
    let matched = false
    for (const candidate of extracted.candidates) {
      if (sha256Hex(candidate) === current.hash && candidate === current.text) {
        matched = true
        break
      }
    }
    if (!matched) return false
    try {
      deps.recordEvidence?.(input.actor, `support:${target.skillId}:${target.rel}`, current.hash, [`skills/${target.skillId}/${target.rel}`], 'tool.file')
    } catch (error) {
      record({ code: 'tool-events.evidence-failed', detail: `support:${target.skillId}:${target.rel}: ${errorDetail(error)}` })
    }
    observeUsage(ops, 'support', target.skillId, target.rel, input.sessionId, input.actor)
    return true
  } catch (error) {
    record({ code: 'tool-events.read-failed', detail: `support: ${errorDetail(error)}` })
    return false
  }
}

function handleToolEvent(
  normalizer: ToolDispatchNormalizer,
  ops: Ops,
  session: SessionLike | undefined,
  event: ToolEventLike,
  context?: { readonly actor?: ToolActor },
): void {
  try {
    const sessionId = typeof session?.id === 'string' ? session.id : ''
    if (sessionId === '') return
    normalizer.advance(event, sessionId)
    const settled = normalizer.settledSignalOf(event, sessionId)
    if (settled === null || settled.ok !== true) return
    const actor: ToolActor = context?.actor ?? { type: 'session', id: sessionId }
    if (settled.kind === 'invocation') {
      if (typeof settled.text === 'string' && settled.text !== '') {
        recordSkillReadImpl(ops, { actor, sessionId, name: settled.name, resultText: settled.text })
      }
      return
    }
    if (settled.name === SKILL_TOOL_NAME) {
      const name = skillNameOf(settled.arguments) ?? skillEnvelopeOf(settled.text ?? '')?.name ?? undefined
      if (name !== undefined && typeof settled.text === 'string' && settled.text !== '') {
        recordSkillReadImpl(ops, { actor, sessionId, name, resultText: settled.text })
      }
      return
    }
    if (ops.supportTools.includes(settled.name) && typeof settled.text === 'string') {
      recordSupportReadImpl(ops, { actor, sessionId, toolName: settled.name, arguments: settled.arguments, resultText: settled.text, meta: settled.meta })
    }
  } catch (error) {
    ops.record({ code: 'tool-events.handle-failed', detail: errorDetail(error) })
  }
}

/**
 * Create the tool-event recorder over the injected ports.
 * @param deps - DB reads, evidence ledger, usage service and session probes.
 * @returns the recorder; all failures are contained through diagnostics/logger.
 */
export function createToolEvents(deps: ToolEventsDeps): ToolEventsRecorder {
  const normalizer = new ToolDispatchNormalizer()
  const ops = createOps(deps)
  const actorOf = (sessionId: string | undefined, actor: ToolActor | undefined): ToolActor => actor ?? { type: 'session', ...(sessionId === undefined ? {} : { id: sessionId }) }
  return {
    handleEvent: (session, event, context) => { handleToolEvent(normalizer, ops, session, event, context) },
    recordSkillRead: (input) => recordSkillReadImpl(ops, input),
    recordSupportRead: (input) => recordSupportReadImpl(ops, input),
    recordView: (skillId, sessionId, actor) => { observeUsage(ops, 'view', skillId, null, sessionId, actorOf(sessionId, actor)) },
    recordSupportView: (skillId, rel, sessionId, actor) => { observeUsage(ops, 'support', skillId, rel, sessionId, actorOf(sessionId, actor)) },
  }
}
