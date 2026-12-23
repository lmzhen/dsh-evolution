/**
 * Tool-event evidence + usage recording (28 §5.1; 10 §6.4), split from `tool-events.ts`
 * (event normalization lives there). Platform imports no domain: DB reads, the evidence
 * ledger, the usage service and the review/session probes arrive as narrow injected ports
 * assembled by the rows.
 *
 * Rules:
 * - `skill` tool result / `/name` invocation → `skill:<id>` evidence only when the
 *   `<skill_instructions>` body exactly equals the current DB published body via `readSkill`;
 *   there is one comparison path, no provider-body cache. Evidence records the
 *   SKILL.md content hash. Failed/truncated/frameless/mismatched results never record.
 * - any successful file-like tool result → paths come from arguments/meta/banners and a read
 *   is recorded only when the result reconstructs the complete current DB support text
 *   (official envelope/meta, raw content, or a complete line-numbered view). Tool names never
 *   gate evidence; failures, truncation, ambiguity and mismatches never record.
 * - usage view/support bumps go through the injected `usage` port (`UsageService` →
 *   `home.state` B tx, the only write path); the review channel is never user demand;
 *   `sessionAudited` gates scoped sessions. No DB handle, no write lock, no persistence
 *   here; every path is failure-contained (diagnostics/logger only, never throws).
 */
import { mapSupportPath, observeSupportRead, supportReadCandidates } from '../shared/support-read.ts'
import {
  SKILL_TOOL_NAME,
  ToolDispatchNormalizer,
  skillEnvelopeOf,
  skillNameOf,
  type SessionLike,
  type ToolActor,
  type ToolEventLike,
} from './tool-events.ts'

export { mapSupportPath, supportReadCandidates }
export type { SupportTarget } from '../shared/support-read.ts'

/** Narrow injected ports the recorder reads (assembled by rows over domain services). */
export interface ToolEventsDeps {
  /** skills root used to map a file read path to `skills/<id>/<rel>`. */
  readonly skillsRoot: string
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

/* ---------------- recorder ---------------- */

interface Ops {
  readonly deps: ToolEventsDeps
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
  return { deps, record, warn, isReview }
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
    let matched: { readonly skillId: string; readonly hash: string } | null = null
    {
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
    const observed = observeSupportRead({
      arguments: input.arguments,
      meta: input.meta,
      resultText: input.resultText,
      skillsRoot: deps.skillsRoot,
      readSupport: (skillId, rel) => {
        try {
          return deps.readSupport?.(skillId, rel) ?? null
        } catch (error) {
          record({ code: 'tool-events.read-failed', detail: `support:${skillId}:${rel}: ${errorDetail(error)}` })
          return null
        }
      },
    })
    if (observed.ambiguous.length > 0) record({ code: 'tool-events.support-read-ambiguous', detail: observed.ambiguous.join(', ') })
    if (observed.matches.length === 0) return false
    for (const match of observed.matches) {
      try {
        deps.recordEvidence?.(input.actor, `support:${match.target.skillId}:${match.target.rel}`, match.hash, [`skills/${match.target.skillId}/${match.target.rel}`], 'tool.file')
      } catch (error) {
        record({ code: 'tool-events.evidence-failed', detail: `support:${match.target.skillId}:${match.target.rel}: ${errorDetail(error)}` })
      }
      observeUsage(ops, 'support', match.target.skillId, match.target.rel, input.sessionId, input.actor)
    }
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
    if (typeof settled.text === 'string' && settled.text !== '') {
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
