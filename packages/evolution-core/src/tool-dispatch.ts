/**
 * The family's ONE reader of platform tool-dispatch events.
 *
 * The platform records a finished tool call under two different event
 * vocabularies and only one of them is written per dispatch, chosen by the
 * mounted tool runtime's mode:
 *
 * - native mode: \`tool/call\` (with \`callId\`) settled by \`tool/result\`, the
 *   write sites being packages/core/tools/src/batch.ts:247 and :256.
 * - PTC mode: \`tool/ptc-dispatch-start\` and \`tool/ptc-dispatch\` (with
 *   \`subCallId\`), the write sites being packages/core/tool-registry-ptc/src/ptc.ts:610 and :637.
 *
 * A consumer that matches a vocabulary directly therefore goes blind in the
 * other mode while still appearing to work — the defect this module exists to
 * make impossible. Every family consumer reads dispatches through
 * \`ToolDispatchNormalizer\` (or the pure helpers below) and matches on
 * \`ToolDispatchSignal\` fields only; \`verify-arch-guards\` rule N11 rejects a
 * dispatch event-type comparison anywhere else.
 *
 * ## The one-dispatch invariant
 *
 * One dispatch produces exactly one \`ToolDispatchSignal\`, no matter how many
 * events carry it: a start/settle pair for a PTC sub-dispatch, a call/result
 * pair for a native call, or both vocabularies for the same call. Deduplication
 * and outcome folding are keyed by the platform's own per-vocabulary call
 * identity, which is stable across the pair (the platform's event JSDoc:
 * "the pairing ids (matching the \`tool/ptc-dispatch-start\` with the same
 * \`subCallId\`)").
 *
 * ## Layer
 *
 * Cross-cutting normalization: the reader half of the dispatch vocabulary,
 * next to \`signals.ts\` (which folds the signals this module emits). Both are
 * consumers; neither subscribes to the platform bus itself.
 * @module
 */

import { CITATION_SUPPORT_DIRS } from './citations.ts'

/** How the platform delivered one dispatch. */
export type ToolDispatchKind =
  /** A model-authored call, logged as \`tool/call\` and settled by \`tool/result\`. */
  | 'native'
  /** A sub-dispatch of a code program, logged as the PTC dispatch pair. */
  | 'program'
// S1-E6 (0.3.80): the former third value 'program-root' (the run_code call
// itself) was UNREACHABLE — the platform appends the root's `tool/call` BEFORE
// any PTC sub-dispatch pair exists, so the root's signal always emitted as
// 'native'. Dead vocabulary removed rather than kept as a trap.

/** The platform event type carrying a PTC sub-dispatch start. */
export const PTC_DISPATCH_START_EVENT = 'tool/ptc-dispatch-start'
/** The platform event type carrying a PTC sub-dispatch settle. */
export const PTC_DISPATCH_EVENT = 'tool/ptc-dispatch'
/** The platform event type carrying a native tool call. */
export const NATIVE_CALL_EVENT = 'tool/call'
/** The platform event type carrying a native tool result. */
export const NATIVE_RESULT_EVENT = 'tool/result'

/**
 * The dispatch vocabulary this module owns. A consumer must never compare
 * against these literals itself (rule N11); it compares \`kind\` instead.
 */
export const DISPATCH_EVENT_TYPES: readonly string[] = [
  NATIVE_CALL_EVENT,
  NATIVE_RESULT_EVENT,
  PTC_DISPATCH_START_EVENT,
  PTC_DISPATCH_EVENT,
]

/**
 * Model-visible session frames: the message types plus the ONE dispatch vocabulary above.
 * Consumers classify through this list instead of naming event literals (rule N11).
 */
export const MODEL_SESSION_EVENT_TYPES: readonly string[] = ['user/message', 'assistant/message', ...DISPATCH_EVENT_TYPES]

/**
 * One normalized tool dispatch.
 *
 * Every field is derived from a platform event payload; the record is mutable
 * and is updated in place when a later event of the same dispatch settles it,
 * so a consumer that reacted at start already holds the outcome.
 */
export interface ToolDispatchSignal {
  /** \`native\` | \`program\` (a code-program sub-dispatch); the \`run_code\` root itself reads as \`native\`. */
  readonly kind: ToolDispatchKind
  /** \`callId\` for a native call, \`subCallId\` for a PTC sub-dispatch — the platform's own identity. */
  readonly callId: string
  /** The outer call: \`parentCallId\` for a PTC sub-dispatch, the call's own id for a native call. */
  readonly rootCallId: string
  /** Dispatched tool name, always a non-empty string. */
  readonly name: string
  /** Arguments as dispatched: a JSON string in native mode, the normalized object in PTC mode. */
  readonly arguments: unknown
  /** Settled outcome: \`true\` succeeded, \`false\` failed, \`undefined\` still in flight. */
  ok: boolean | undefined
}

/**
 * \`TypeError\` thrown when a payload that claims to be a dispatch event
 * violates the platform's event declaration. Named so a deployment can tell this
 * refusal apart from a generic failure in a log line.
 */
export class ToolDispatchPayloadError extends TypeError {
  override name = 'ToolDispatchPayloadError'
}

/** The dispatch event types this module recognizes, as a set. */
const DISPATCH_EVENT_TYPE_SET = new Set(DISPATCH_EVENT_TYPES)
/** \`name\`-less payloads: an external emitter or a corrupt log can produce these. */
const MALFORMED = 'malformed'

/** One payload read out of a session event, with its own vocabulary already applied. */
interface DispatchRecord {
  kind: ToolDispatchKind
  callId: string
  rootCallId: string
  name: string
  arguments: unknown
  /** Present only when the event settles a dispatch. */
  outcome?: { ok: boolean }
}

/** One tool-result block of a native result payload, or \`null\` when the payload carries none. */
function firstResultBlock(data: { message?: { content?: unknown } }): { isError?: unknown; toolCallId?: unknown } | null {
  const content = data.message?.content
  if (!Array.isArray(content)) return null
  for (const entry of content) {
    if (entry === null || typeof entry !== 'object') continue
    const block = entry as { type?: unknown; isError?: unknown; toolCallId?: unknown }
    if (block.type === 'tool-result') return block
  }
  return null
}

/** Deterministic identity for a dispatch payload that carries no call id. */
function payloadIdentity(data: unknown): string {
  if (data === undefined) return ''
  try {
    return JSON.stringify(data)
  } catch {
    // A cyclic payload cannot be identified by value; the event TYPE is then the
    // whole identity, so two undecidable frames collapse into one rather than
    // inflating the count. The refusal is loud at the live boundary
    // (`assertDispatchPayload`), which is where a producer bug is actionable.
    return ''
  }
}

/** Read the payload of a recognized dispatch event, or \`null\` for any other event. */
function readDispatchRecord(event: { type: string; data?: unknown }): DispatchRecord | null {
  if (!DISPATCH_EVENT_TYPE_SET.has(event.type)) return null
  const data = (event.data ?? {}) as {
    callId?: unknown
    subCallId?: unknown
    parentCallId?: unknown
    rootCallId?: unknown
    name?: unknown
    arguments?: unknown
    isError?: unknown
    error?: unknown
    message?: { source?: { callId?: unknown }; content?: unknown; isError?: unknown }
  }
  if (event.type === NATIVE_RESULT_EVENT) {
    // The call identity lives INSIDE the message (`message.source.callId`, the
    // shape `createToolResultMessage` produces — llm/src/message.ts:258); the
    // event payload has no top-level `callId`. A `toolCallId` on a result block
    // is accepted as the same identity for a hand-built or legacy frame.
    const owner = data.message?.source?.callId
    const block = firstResultBlock(data)
    const callId = typeof owner === 'string' && owner !== ''
      ? owner
      : typeof block?.toolCallId === 'string' && block.toolCallId !== '' ? block.toolCallId : undefined
    if (callId === undefined) return null
    return {
      kind: 'native',
      callId,
      rootCallId: callId,
      name: '',
      arguments: undefined,
      // A failure is marked by the platform's `message.isError` (the live
      // `createToolResultMessage` shape), by the payload-level `error` (HarnessError
      // info), or by a result block's own `isError` (legacy/pre-rc.2 logs). The
      // live result payload has no top-level `isError`; reading only that field
      // counted a failed skill read as success and bypassed READ_BEFORE_WRITE.
      outcome: { ok: data.isError !== true && data.message?.isError !== true && data.error === undefined && block?.isError !== true },
    }
  }
  const isPtc = event.type === PTC_DISPATCH_START_EVENT || event.type === PTC_DISPATCH_EVENT
  const identity = isPtc ? data.subCallId : data.callId
  // An id-less payload is still evidence of a call the model made: a real log
  // always carries the id, but a replayed pre-upgrade frame or an external
  // emitter may not, and dropping those would silently under-count. The
  // payload itself becomes the identity, so the same broken frame delivered
  // twice is still ONE dispatch.
  const callId = typeof identity === 'string' && identity !== '' ? identity : `${event.type}:${payloadIdentity(event.data)}`
  const parent = isPtc && typeof data.parentCallId === 'string' && data.parentCallId !== '' ? data.parentCallId : undefined
  const name = typeof data.name === 'string' && data.name !== '' ? data.name : MALFORMED
  return {
    kind: isPtc ? 'program' : 'native',
    callId,
    rootCallId: typeof data.rootCallId === 'string' && data.rootCallId !== '' ? data.rootCallId : (parent ?? callId),
    name,
    arguments: data.arguments,
    ...isPtc && event.type === PTC_DISPATCH_EVENT ? { outcome: { ok: data.isError !== true } } : {},
  }
}

/**
 * The ledger key of one dispatch: a scope-qualified call id.
 *
 * v43 audit (FLOW4-4): a normalizer shared by every session (skill-usage's live listener holds ONE
 * process-wide instance) used the bare call id, so two sessions that produced the same id — PTC
 * sub-call ids are short, and an id-less payload falls back to a type+payload key that is not
 * unique by construction — collided: the second session's read was absorbed as "already seen" and
 * never counted, and a settle in one session flipped the other's `ok`. Callers that span sessions
 * pass the session id as `scope`.
 * @param callId - the dispatch's call id (or its payload-derived fallback).
 * @param scope - the owning session id, or '' for a fold that never leaves one session.
 * @returns the key both the ledger and every projection fold dedupe on.
 */
export function dispatchKeyOf(callId: string, scope = ''): string {
  return scope === '' ? callId : `${scope}:${callId}`
}

/**
 * The pure half of the ledger: what one event says about one dispatch.
 *
 * The DECISION (which dispatch, and whether this event is the one that opens it) lives here and
 * only here; carriers differ in what they keep — the class below keeps consumer-visible mutable
 * signals, the family's `evolutionReads`/`evolutionSignals` projection units keep plain-JSON
 * ledgers. `name` is empty on an event that only settles an already-opened dispatch (a native
 * `tool/result`), and `outcome` is present exactly when the event carried one.
 * @param event - one session event; any non-dispatch event answers `null`.
 * @param scope - the owning session id, or '' for a single-session fold.
 * @returns the step, or `null` when the event is not a dispatch.
 */
export function dispatchStepOf(event: { type: string; data?: unknown }, scope = ''): DispatchStep | null {
  const record = readDispatchRecord(event)
  if (record === null) return null
  return {
    key: dispatchKeyOf(record.callId, scope),
    kind: record.kind,
    callId: record.callId,
    rootCallId: record.rootCallId,
    name: record.name,
    arguments: record.arguments,
    ...record.outcome === undefined ? {} : { outcome: record.outcome },
  }
}

/** One ledger step: what one event tells a fold about one dispatch. */
export interface DispatchStep {
  /** The scoped ledger key ({@link dispatchKeyOf}). */
  readonly key: string
  /** How the platform logged this dispatch (native call or PTC program). */
  readonly kind: ToolDispatchKind
  /** The dispatch's call id, unscoped. */
  readonly callId: string
  /** The program root this dispatch belongs to (its own id for a native call). */
  readonly rootCallId: string
  /** The dispatched tool name; empty when the event only settles a dispatch. */
  readonly name: string
  /** Raw arguments as logged (a JSON string natively, an object in PTC mode). */
  readonly arguments: unknown
  /** Present exactly when the event carried an outcome. */
  readonly outcome?: { readonly ok: boolean }
}

/**
 * The family's single dispatch ledger: absorbs platform events in log order,
 * emits one \`ToolDispatchSignal\` per dispatch, and folds later events of the
 * same dispatch into the record it already emitted.
 *
 * Consumers keep the \`ToolDispatchSignal\` object they received and re-read it
 * later; no consumer needs to correlate events itself.
 */
export class ToolDispatchNormalizer {
  private readonly records = new Map<string, ToolDispatchSignal>()
  /** S2-P2-14: cap for the LEDGER (and the settle markers) — opt-in, meant for
   * the long-lived live listener (skill-usage) whose ledger is pure dedup
   * state and would otherwise grow with the process lifetime. `Infinity` (the
   * default, used by whole-log folding) keeps every dispatch. Eviction is
   * oldest-first: a call/result pair spans one tool call, so an evicted
   * dispatch can never be re-paired within any realistic window. */
  private readonly maxTracked: number
  /** S2-P2-12: call ids whose outcome has already been reported to the settle
   * channel — a replayed result event must not settle the same dispatch twice. */
  private readonly settledIds = new Set<string>()

  constructor(options: { maxTracked?: number } = {}) {
    this.maxTracked = options.maxTracked ?? Number.POSITIVE_INFINITY
  }


  /**
   * Absorb one session event.
   * @param event - the event to absorb; any non-dispatch event is ignored.
   * @returns the dispatch's signal when this event FIRST reveals the dispatch,
   * otherwise \`null\` (the paired event of an already-emitted dispatch, or a
   * non-dispatch event). A \`null\` return is never a dispatch to count again.
   */
  advance(event: { type: string; data?: unknown }, scope = ''): ToolDispatchSignal | null {
    const step = dispatchStepOf(event, scope)
    if (step === null) return null
    const existing = this.records.get(step.key)
    if (existing !== undefined) {
      if (step.outcome !== undefined) existing.ok = step.outcome.ok
      return null
    }
    // An event that only settles a dispatch this ledger never saw open carries no name:
    // there is no signal to emit (the same answer the pre-refactor branch gave).
    if (step.name === '') return null
    const signal: ToolDispatchSignal = {
      kind: step.kind,
      callId: step.callId,
      rootCallId: step.rootCallId,
      name: step.name,
      arguments: step.arguments,
      // Explicitly `undefined` when the event carried no outcome: the signal type requires the key
      // (`exactOptionalPropertyTypes`), and consumers read it as "pending" in exactly that case.
      ok: step.outcome?.ok,
    }
    this.records.set(step.key, signal)
    this.evict()
    // S1-E6: a former 'program-root' upgrade lived here (a PTC sub-dispatch
    // proving its parent was a run_code root) — but the platform appends the
    // root's `tool/call` BEFORE any PTC pair, so the root's signal had already
    // emitted as 'native' and the branch never ran. The root counting once as
    // 'native' and its sub-dispatches as 'program' is the observable contract.
    return signal
  }

  /**
   * S2-P2-12: the SETTLE channel. \`advance\` answers \`null\` for the paired
   * event that settles an already-emitted dispatch, so a consumer that must act
   * on the OUTCOME (e.g. count successful skill reads only) cannot tell which
   * dispatch a \`null\` belonged to. Call this with the same event AFTER
   * \`advance\`: it answers the settled dispatch exactly once (replayed settle
   * events answer \`null\`).
   * @param event - the event already absorbed by \`advance\`.
   * @returns the dispatch this event settled, or \`null\`.
   */
  settledSignalOf(event: { type: string; data?: unknown }, scope = ''): ToolDispatchSignal | null {
    const step = dispatchStepOf(event, scope)
    if (step?.outcome === undefined) return null
    if (this.settledIds.has(step.key)) return null
    const signal = this.records.get(step.key)
    if (signal === undefined) return null
    this.settledIds.add(step.key)
    this.evict()
    return signal
  }

  /** Oldest-first eviction once the ledger (or the settle markers) overflows. */
  private evict(): void {
    while (this.records.size > this.maxTracked) {
      const oldest = this.records.keys().next().value
      if (oldest === undefined) break
      this.records.delete(oldest)
      this.settledIds.delete(oldest)
    }
    while (this.settledIds.size > this.maxTracked) {
      const oldest = this.settledIds.values().next().value
      if (oldest === undefined) break
      this.settledIds.delete(oldest)
    }
  }

  /** Every emitted dispatch, in first-seen order. */
  get signals(): readonly ToolDispatchSignal[] {
    return [...this.records.values()]
  }

  /**
   * Fold every event of a session log, in order.
   * @param events - the log, oldest first.
   * @returns one signal per dispatch, in first-seen order.
   */
  foldAll(events: Iterable<{ type: string; data?: unknown }>): ToolDispatchSignal[] {
    const emitted: ToolDispatchSignal[] = []
    for (const event of events) {
      const signal = this.advance(event)
      if (signal !== null) emitted.push(signal)
    }
    return emitted
  }
}

/**
 * Read one event into a dispatch record without a ledger (the pure half of the
 * fold). Unlike the ledger it does NOT dedupe: a caller that walks a log and
 * emits its own lines needs the call line on the event that opens the result.
 * @param event - one session event; an absent event (an over-advanced index)
 * answers \`null\` rather than throwing.
 * @returns the dispatch this event opens, or \`null\` for any other event.
 */
export function readDispatchSignal(event: {
  type?: string
  data?: unknown
} | undefined): { kind: ToolDispatchKind; callId: string; rootCallId: string; name: string; arguments: unknown } | null {
  if (event?.type === undefined) return null
  const record = readDispatchRecord({ type: event.type, ...event.data === undefined ? {} : { data: event.data } })
  if (record === null || record.name === '') return null
  return {
    kind: record.kind,
    callId: record.callId,
    rootCallId: record.rootCallId,
    name: record.name,
    arguments: record.arguments,
  }
}

/** One settled PTC sub-dispatch, normalized for ledger consumers. */
export interface PtcNestedDispatch {
  readonly subCallId: string
  readonly name: string
  readonly arguments: unknown
  readonly isError: boolean
}

/**
 * Read one SETTLED PTC nested dispatch. This is the one place allowed to
 * compare the PTC event type; consumers receive normalized fields.
 */
export function readPtcNestedDispatch(event: { type?: string; data?: unknown } | undefined): PtcNestedDispatch | null {
  if (event?.type !== PTC_DISPATCH_EVENT) return null
  const signal = readDispatchSignal(event)
  if (signal === null) return null
  const data = event.data as { isError?: unknown } | null | undefined
  return { subCallId: signal.callId, name: signal.name, arguments: signal.arguments, isError: data?.isError === true }
}

/** Tool names that READ one skill. The single authority for skill-read detection. */
const SKILL_READ_TOOL_NAMES = new Set(['skill'])

/**
 * Is this dispatched tool name a single-skill read?
 * @param name - the dispatched tool name.
 * @returns \`true\` only for the read tool whose arguments name one skill.
 */
export function isSkillReadToolName(name: string): boolean {
  return SKILL_READ_TOOL_NAMES.has(name)
}

/** Tool names whose dispatch opens a code program, i.e. whose sub-dispatches are \`program\`. */

/**
 * Does this signal read one skill, and did it not fail?
 * @param signal - a normalized dispatch.
 * @returns the skill name the dispatch read, or \`undefined\` when the dispatch
 * is not a skill read or has failed. A dispatch whose outcome is still pending
 * counts as a read: the platform settles every started sub-dispatch, so pending
 * is a live-window state, not a failure.
 */
/** Tool names whose dispatch reads one FILE — the deployment's file tool
 * (default `read`). A differently named tool is configured, not guessed. */
export const DEFAULT_SUPPORT_READ_TOOL_NAMES: readonly string[] = ['read']

/** One support-file read attributed to a skill (design §5.5). */
export interface SupportReadHit {
  skill: string
  /** Skill-root-relative path, e.g. `references/design-x.md`. */
  rel: string
}

/** Dispatch arguments: a JSON string in native mode and an already-parsed
 * object in PTC mode (packages/core/tool-registry-ptc/src/types.ts:11-23) — parsed defensively so no
 * consumer has to trust one modality's encoding. */
function parsedArguments(signal: ToolDispatchSignal): Record<string, unknown> | null {
  let parsed: unknown = signal.arguments
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed) as unknown
    } catch {
      return null
    }
  }
  if (parsed === null || typeof parsed !== 'object') return null
  return parsed as Record<string, unknown>
}

/** The path-shaped argument of one already-parsed call, when it carries one. */
function readPathFromRecord(record: Record<string, unknown> | null): string | null {
  if (record === null) return null
  for (const key of ['file_path', 'path', 'file', 'target']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return null
}

/** The path-shaped argument of a file tool, when it carries one. */
function readPathArgument(signal: ToolDispatchSignal): string | null {
  return readPathFromRecord(parsedArguments(signal))
}

/** The path one dispatch names, for the read-evidence projection. */
export function dispatchPathOf(step: { arguments: unknown }): string | null {
  let parsed: unknown = step.arguments
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) as unknown } catch { return null }
  }
  return parsed !== null && typeof parsed === 'object' ? readPathFromRecord(parsed as Record<string, unknown>) : null
}

/**
 * Read one dispatch as a SUPPORT-FILE read attributed to a skill: a read of
 * `<root>/<skill>/<support dir>/…` is demand evidence for that one file, the
 * way `skillReadNameOf` is demand evidence for a whole body.
 * @param signal - a settled dispatch.
 * @param options - the deployment's file-tool names and its skills root; an
 *   empty root falls back to the `/skills/` marker in the path.
 * @returns the skill name and the skill-root-relative path, or `null` when the
 *   dispatch is not a support-file read. Pure: no IO, no service lookup.
 */
/** Attribute one raw path string to a skill support file (pure; no IO). */
export function supportFileReadFromPath(raw: string, options: { root: string }): SupportReadHit | null {
  const normalized = raw.replace(/\\/g, '/').trim()
  if (normalized === '' || normalized.split('/').includes('..')) return null
  const root = options.root.replace(/\\/g, '/').replace(/\/+$/, '')
  let relative: string | null = null
  if (root !== '') {
    const lower = normalized.toLowerCase()
    const lowerRoot = root.toLowerCase()
    if (lower.startsWith(lowerRoot + '/')) relative = normalized.slice(root.length + 1)
  }
  if (relative === null) {
    const marker = '/skills/'
    const at = normalized.toLowerCase().lastIndexOf(marker)
    if (at === -1) return null
    relative = normalized.slice(at + marker.length)
  }
  const parts = relative.split('/').filter(part => part !== '')
  const skill = parts[0]
  const dir = parts[1]
  if (skill === undefined || dir === undefined || parts.length < 3) return null
  if (!CITATION_SUPPORT_DIRS.includes(dir)) return null
  return { skill: skill.trim(), rel: parts.slice(1).join('/') }
}

export function supportFileReadOf(
  signal: ToolDispatchSignal,
  options: { toolNames: readonly string[]; root: string },
): SupportReadHit | null {
  if (!options.toolNames.includes(signal.name)) return null
  if (signal.ok === false) return null
  const raw = readPathArgument(signal)
  return raw === null ? null : supportFileReadFromPath(raw, options)
}

export function skillReadNameOf(signal: ToolDispatchSignal): string | undefined {
  if (!SKILL_READ_TOOL_NAMES.has(signal.name)) return undefined
  if (signal.ok === false) return undefined
  // One defensive re-parse for both readers (parsedArguments): the encoding
  // differs by runtime mode, so neither may trust the other's.
  const candidate = parsedArguments(signal)
  if (candidate === null) return undefined
  const name = typeof candidate.name === 'string' ? candidate.name : typeof candidate.skill === 'string' ? candidate.skill : ''
  return name === '' ? undefined : name
}

/**
 * Fold one session log into its deduplicated dispatches.
 * @param events - the log, oldest first. Pass an array, not a live snapshot
 * iterator, when the log can grow while folding.
 * @returns one signal per dispatch, in first-seen order.
 */
export function foldToolDispatches(events: Iterable<{ type: string; data?: unknown }>): ToolDispatchSignal[] {
  return new ToolDispatchNormalizer().foldAll(events)
}

/**
 * Every skill name this log read through a dispatch, deduplicated by dispatch.
 * @param events - the log, oldest first.
 * @returns the names read by at least one non-failed skill dispatch.
 */
export function collectReadSkillNames(events: Iterable<{ type: string; data?: unknown }>): Set<string> {
  const names = new Set<string>()
  for (const signal of foldToolDispatches(events)) {
    const name = skillReadNameOf(signal)
    if (name !== undefined) names.add(name)
  }
  return names
}

/** One already-normalized read entry: a projected read row or a dispatch mapped to the same shape. */
export interface SupportReadEntry {
  readonly tool?: string | undefined
  readonly file?: unknown
  readonly failed?: boolean | undefined
}

/**
 * The ONE fold from read evidence rows to skill -> support paths. The projection
 * path and the raw-log path used to carry two copies with different filters; both
 * now shape their rows into {@link SupportReadEntry} and come through here.
 * @param entries - read rows, oldest first (order does not matter: output is a set).
 * @param options - configured file-tool names and the skills root.
 * @returns skill -> set of skill-root-relative support paths.
 */
export function foldSupportReadEntries(
  entries: Iterable<SupportReadEntry>,
  options: { toolNames: readonly string[]; root: string },
): Map<string, Set<string>> {
  const reads = new Map<string, Set<string>>()
  for (const entry of entries) {
    if (entry.failed === true || typeof entry.file !== 'string') continue
    if (entry.tool !== undefined && !options.toolNames.includes(entry.tool)) continue
    const hit = supportFileReadFromPath(entry.file, { root: options.root })
    if (hit === null) continue
    const set = reads.get(hit.skill) ?? new Set<string>()
    set.add(hit.rel)
    reads.set(hit.skill, set)
  }
  return reads
}

/**
 * Every skill support file this log read through a non-failed configured file tool.
 * @param events - the session log.
 * @param options - configured file-tool names and the skills root.
 * @returns skill -> set of support paths.
 */
export function collectReadSupportFiles(
  events: Iterable<{ type: string; data?: unknown }>,
  options: { toolNames: readonly string[]; root: string },
): Map<string, Set<string>> {
  const entries: SupportReadEntry[] = []
  for (const signal of foldToolDispatches(events)) {
    const file = readPathArgument(signal)
    entries.push({ tool: signal.name, ...(file === null ? {} : { file }), failed: signal.ok === false })
  }
  return foldSupportReadEntries(entries, options)
}

/** Tool names that touch the skill library at all — the review's skill-signal set. */
const SKILL_TOOL_NAMES = new Set([...SKILL_READ_TOOL_NAMES, 'skill_manage'])

/**
 * Does this dispatched tool name touch the skill library (read or mutate)?
 * @param name - the dispatched tool name.
 * @returns \`true\` for any skill-library tool. This is the review cadence's
 * skill signal, which has always covered reads and writes alike.
 */
export function isSkillToolName(name: string): boolean {
  return SKILL_TOOL_NAMES.has(name)
}

/**
 * Assert that a payload really is the dispatch event it claims to be.
 *
 * The normalizer is deliberately lenient (it also folds persisted logs, where a
 * payload may predate the current declaration). S1-E7 (honesty fix): this
 * function is an OPT-IN gate — NO production consumer calls it; the shipped
 * listeners fold tolerant (`'malformed'` synthesis) precisely because a
 * throwing gate wired into every session event would brick the family on any
 * upstream payload drift. Deployments that want fail-loud behavior call this
 * from their own `session/event` listener. It never silently downgrades: an
 * unrecognized event type or a payload missing a declared field throws a named
 * \`ToolDispatchPayloadError\`.
 * @param event - the session event to check.
 * @returns nothing; throws when the payload violates the platform declaration.
 */
export function assertDispatchPayload(event: { type: string; data?: unknown }): void {
  const data = (event.data ?? {}) as Record<string, unknown>
  if (event.type === NATIVE_CALL_EVENT) {
    if (typeof data.name !== 'string' || data.name === '' || typeof data.callId !== 'string' || data.callId === '') {
      throw new ToolDispatchPayloadError('tool/call carries no name/callId: the agent-loop write site is broken')
    }
    return
  }
  if (event.type === PTC_DISPATCH_START_EVENT || event.type === PTC_DISPATCH_EVENT) {
    if (typeof data.subCallId !== 'string' || data.subCallId === '' || typeof data.name !== 'string' || data.name === '') {
      throw new ToolDispatchPayloadError(`${event.type} carries no name/subCallId: the PTC bridge write site is broken`)
    }
    if (event.type === PTC_DISPATCH_EVENT && typeof data.isError !== 'boolean') {
      throw new ToolDispatchPayloadError('tool/ptc-dispatch carries no boolean isError: the settle outcome is unusable')
    }
    return
  }
  if (event.type === NATIVE_RESULT_EVENT) return
  throw new ToolDispatchPayloadError(`${event.type} is not a platform dispatch event; compare signal.kind instead of event types`)
}


