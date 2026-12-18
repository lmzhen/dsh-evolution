/**
 * Platform tool-event core (28 §5.1; 10 §6.4): the ONE normalizer for the native
 * (`tool/call` + `tool/result.message.content`) and PTC (`tool/ptc-dispatch-start` +
 * `tool/ptc-dispatch.content`) dispatch vocabularies, plus the `/name` explicit-load
 * gesture (a `user/message` with `source.kind === 'skill-invocation'` whose text is the
 * rendered `<skill_content>` envelope). One dispatch yields exactly one settled signal;
 * start/settle pairs and replayed settles never double-count.
 *
 * This file holds the pure event/text helpers, the normalizer, the `sessionScoped`
 * audit probe and the `session/event` listener attachment. Evidence/usage recording
 * lives in `tool-evidence.ts` (injected ports only — platform imports no domain).
 */
import { sha256Hex } from '../shared/content.ts'

/** Native call event name. */
export const NATIVE_CALL_EVENT = 'tool/call'
/** Native result event name. */
export const NATIVE_RESULT_EVENT = 'tool/result'
/** PTC sub-dispatch start event name. */
export const PTC_DISPATCH_START_EVENT = 'tool/ptc-dispatch-start'
/** PTC sub-dispatch settle event name. */
export const PTC_DISPATCH_EVENT = 'tool/ptc-dispatch'
/** Session user-message event name (carries the `/name` skill-invocation injection). */
export const USER_MESSAGE_EVENT = 'user/message'
/** Platform skill loader tool name. */
export const SKILL_TOOL_NAME = 'skill'
/** Default file-tool names that read one support file (old `DEFAULT_SUPPORT_READ_TOOL_NAMES`). */
export const DEFAULT_SUPPORT_READ_TOOL_NAMES: readonly string[] = ['read']
/** Family model-visible tool names probed by the `sessionScoped` session-audit probe. */
export const FAMILY_MODEL_TOOL_NAMES: readonly string[] = ['memory', 'skill_manage', 'skill_search', 'skill']

/** Minimal session shape carried by `session/event`. */
export interface SessionLike {
  readonly id?: unknown
}
/** Minimal session-event shape carried by `session/event`. */
export interface ToolEventLike {
  readonly type?: unknown
  readonly data?: unknown
  readonly seq?: unknown
  readonly time?: unknown
}
/** Actor recorded in the read ledger (matches `kernel/plan.ts` `Actor`). */
export interface ToolActor {
  readonly type: 'session' | 'agent' | 'user' | 'system'
  readonly id?: string
}

/** Plain-object check used for every defensive payload read. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Extract model-facing text from a platform content array (or a string).
 * @param content - `ContentBlock[]` or a string.
 * @returns joined text, or undefined when the content carries no text.
 */
export function extractText(content: unknown): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return undefined
  const parts: string[] = []
  for (const block of content) {
    if (typeof block === 'string') parts.push(block)
    else if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.length === 0 ? undefined : parts.join('\n')
}

/** Parsed `<skill_content>` envelope: label name (if framed) and the instructions body. */
export interface SkillEnvelope {
  readonly name: string | null
  readonly body: string
}

/**
 * Extract the `<skill_instructions>` body from a rendered `renderSkillContent` envelope
 * (the `skill` tool result and the `/name` injected user message share the renderer).
 * Framing must be exact; a missing/partial envelope is not a read of anything.
 * @param text - model-facing result text.
 * @returns envelope parts, or null when the text is not a skill content envelope.
 */
export function skillEnvelopeOf(text: string): SkillEnvelope | null {
  const open = '<skill_instructions>\n'
  const close = '\n</skill_instructions>'
  const start = text.indexOf(open)
  const end = text.lastIndexOf(close)
  if (start === -1 || end === -1 || end <= start + open.length - 1) return null
  const name = /<skill_content name="([^"]*)">/.exec(text.slice(0, start))?.[1] ?? null
  return { name, body: text.slice(start + open.length, end) }
}

/** Parse tool arguments: native logs a JSON string, PTC logs the normalized object. */
export function parseArgs(raw: unknown): Record<string, unknown> | null {
  let parsed: unknown = raw
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed) as unknown
    } catch {
      return null
    }
  }
  return isRecord(parsed) ? parsed : null
}

/** Skill name named by one dispatch's arguments (`name` or legacy `skill`). */
export function skillNameOf(rawArgs: unknown): string | undefined {
  const args = parseArgs(rawArgs)
  if (args === null) return undefined
  for (const key of ['name', 'skill']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

/** Path-shaped argument of a file tool (`file_path`/`path`/`file`/`target`). */
export function pathArgumentOf(rawArgs: unknown): string | null {
  const args = parseArgs(rawArgs)
  if (args === null) return null
  for (const key of ['file_path', 'path', 'file', 'target']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return null
}

/** Bound LRU+TTL `sha256(provider body)` → SKILL.md hash map (provider-get short window). */
export class SkillBodyMap {
  readonly #entries = new Map<string, { skillId: string; hash: string; at: number }>()
  readonly #maxEntries: number
  readonly #ttlMs: number
  readonly #now: () => number

  constructor(options: { maxEntries?: number; ttlMs?: number; now?: () => number } = {}) {
    this.#maxEntries = typeof options.maxEntries === 'number' && options.maxEntries > 0 ? Math.floor(options.maxEntries) : 256
    this.#ttlMs = typeof options.ttlMs === 'number' && options.ttlMs > 0 ? Math.floor(options.ttlMs) : 5 * 60_000
    this.#now = options.now ?? (() => Date.now())
  }

  /** Record one provider-served body and the SKILL.md hash it came from (LRU, bounded). */
  record(name: string, body: string, skillMdHash: string): void {
    this.recordHash(name, sha256Hex(body), skillMdHash)
  }

  /** Record by precomputed body hash (replay/tests). */
  recordHash(name: string, bodyHash: string, skillMdHash: string): void {
    const key = `${name}\u0000${bodyHash}`
    this.#entries.delete(key)
    this.#entries.set(key, { skillId: name, hash: skillMdHash, at: this.#now() })
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next().value
      if (oldest === undefined) break
      this.#entries.delete(oldest)
    }
  }

  /** Resolve a body hash for one skill while the entry is within TTL; else null. */
  resolve(name: string, bodyHash: string): { readonly skillId: string; readonly hash: string } | null {
    const key = `${name}\u0000${bodyHash}`
    const entry = this.#entries.get(key)
    if (entry === undefined) return null
    if (this.#now() - entry.at > this.#ttlMs) {
      this.#entries.delete(key)
      return null
    }
    return { skillId: entry.skillId, hash: entry.hash }
  }

  get size(): number {
    return this.#entries.size
  }
}

/* ---------------- normalizer ---------------- */

/** How the platform delivered one dispatch. */
export type ToolDispatchKind = 'native' | 'program' | 'invocation'

/** One normalized dispatch; updated in place when the settle event arrives. */
export interface ToolDispatchSignal {
  readonly kind: ToolDispatchKind
  readonly callId: string
  readonly rootCallId: string
  /** Dispatched tool name, or the invoked skill name for `/name`. */
  readonly name: string
  /** Raw arguments as logged (JSON string natively, object in PTC mode; `{name}` for invocation). */
  readonly arguments: unknown
  /** Settled outcome: true succeeded, false failed, undefined still in flight. */
  ok: boolean | undefined
  /** Model-facing result text (`message.content` / PTC `content` / invocation message). */
  text: string | undefined
  /** Persisted result presentation payload (`tool/result.meta`, PTC `meta`). */
  meta: unknown
  /** `user/message` source for an invocation signal. */
  source: unknown
}

const TERMINAL_TYPES: ReadonlySet<string> = new Set([NATIVE_RESULT_EVENT, PTC_DISPATCH_EVENT, USER_MESSAGE_EVENT])

function scopeKey(scope: string, callId: string): string {
  return scope === '' ? callId : `${scope}\u0000${callId}`
}

function nativeResultCallId(data: Record<string, unknown>): string {
  const message = isRecord(data.message) ? data.message : {}
  const source = isRecord(message.source) ? message.source : {}
  if (typeof source.callId === 'string' && source.callId !== '') return source.callId
  return typeof message.toolCallId === 'string' ? message.toolCallId : ''
}

function invocationCallId(data: Record<string, unknown>, event: ToolEventLike): { callId: string; name: string } | null {
  const source = isRecord(data.source) ? data.source : {}
  if (source.kind !== 'skill-invocation') return null
  const name = typeof source.name === 'string' ? source.name.trim() : ''
  const identity = typeof data.id === 'string' && data.id !== '' ? data.id : typeof event?.seq === 'number' ? `seq${event.seq}` : ''
  if (name === '' || identity === '') return null
  return { callId: `invoke:${identity}:${name}`, name }
}

/**
 * Single tool-dispatch ledger: absorbs platform events in log order and emits one
 * `ToolDispatchSignal` per dispatch; later events of the same dispatch update it.
 * Keys are scope-qualified (one process-wide instance serves every session); bounded
 * oldest-first eviction keeps the live listener from growing with the process.
 */
export class ToolDispatchNormalizer {
  readonly #records = new Map<string, ToolDispatchSignal>()
  readonly #settled = new Set<string>()
  readonly #maxTracked: number

  constructor(options: { maxTracked?: number } = {}) {
    this.#maxTracked = typeof options.maxTracked === 'number' && Number.isFinite(options.maxTracked) ? Math.max(1, Math.floor(options.maxTracked)) : 4096
  }

  /**
   * Absorb one event. Returns the signal when this event FIRST reveals a dispatch
   * (native/PTC start, an unpaired PTC settle, or an invocation message); else null.
   * @param event - one `session/event` payload (non-dispatch events are ignored).
   * @param scope - owning session id.
   */
  advance(event: ToolEventLike, scope = ''): ToolDispatchSignal | null {
    try {
      const type = typeof event?.type === 'string' ? event.type : ''
      const data = isRecord(event?.data) ? event.data : {}
      if (type === NATIVE_CALL_EVENT) {
        const callId = typeof data.callId === 'string' ? data.callId : ''
        const name = typeof data.name === 'string' ? data.name : ''
        if (callId === '' || name === '') return null
        const key = scopeKey(scope, callId)
        if (this.#records.has(key)) return null
        return this.#reveal(key, { kind: 'native', callId, rootCallId: callId, name, arguments: data.arguments, ok: undefined, text: undefined, meta: undefined, source: undefined })
      }
      if (type === NATIVE_RESULT_EVENT) {
        const callId = nativeResultCallId(data)
        if (callId === '') return null
        const record = this.#records.get(scopeKey(scope, callId))
        if (record === undefined) return null
        const message = isRecord(data.message) ? data.message : {}
        record.ok = data.isError !== true && message.isError !== true && data.error === undefined
        record.text = extractText(message.content)
        record.meta = data.meta
        return null
      }
      if (type === PTC_DISPATCH_START_EVENT || type === PTC_DISPATCH_EVENT) {
        const callId = typeof data.subCallId === 'string' ? data.subCallId : ''
        if (callId === '') return null
        const key = scopeKey(scope, callId)
        const existing = this.#records.get(key)
        if (existing !== undefined) {
          if (type === PTC_DISPATCH_EVENT) {
            existing.ok = data.isError !== true
            existing.text = extractText(data.content)
            existing.meta = data.meta
          }
          return null
        }
        const name = typeof data.name === 'string' ? data.name : ''
        if (name === '') return null
        const root = typeof data.rootCallId === 'string' && data.rootCallId !== ''
          ? data.rootCallId
          : typeof data.parentCallId === 'string' && data.parentCallId !== '' ? data.parentCallId : callId
        const settled = type === PTC_DISPATCH_EVENT
        return this.#reveal(key, {
          kind: 'program', callId, rootCallId: root, name, arguments: data.arguments,
          ok: settled ? data.isError !== true : undefined,
          text: settled ? extractText(data.content) : undefined,
          meta: settled ? data.meta : undefined,
          source: undefined,
        })
      }
      if (type === USER_MESSAGE_EVENT) {
        const invocation = invocationCallId(data, event)
        if (invocation === null) return null
        const key = scopeKey(scope, invocation.callId)
        if (this.#records.has(key)) return null
        const source = isRecord(data.source) ? data.source : {}
        return this.#reveal(key, {
          kind: 'invocation', callId: invocation.callId, rootCallId: invocation.callId,
          name: invocation.name, arguments: { name: invocation.name },
          ok: true, text: extractText(data.content), meta: undefined, source,
        })
      }
      return null
    } catch {
      return null
    }
  }

  /**
   * Return the dispatch this event SETTLED exactly once (native result, PTC settle,
   * invocation message); null for start-only events and replayed settles.
   * @param event - the event already absorbed by {@link advance}.
   * @param scope - the same owning session id.
   */
  settledSignalOf(event: ToolEventLike, scope = ''): ToolDispatchSignal | null {
    try {
      const type = typeof event?.type === 'string' ? event.type : ''
      if (!TERMINAL_TYPES.has(type)) return null
      const data = isRecord(event?.data) ? event.data : {}
      let callId = ''
      if (type === NATIVE_RESULT_EVENT) callId = nativeResultCallId(data)
      else if (type === PTC_DISPATCH_EVENT) callId = typeof data.subCallId === 'string' ? data.subCallId : ''
      else callId = invocationCallId(data, event)?.callId ?? ''
      if (callId === '') return null
      const key = scopeKey(scope, callId)
      const record = this.#records.get(key)
      if (record === undefined || this.#settled.has(key)) return null
      this.#settled.add(key)
      this.#evict()
      return record
    } catch {
      return null
    }
  }

  #reveal(key: string, record: ToolDispatchSignal): ToolDispatchSignal {
    this.#records.set(key, record)
    this.#evict()
    return record
  }

  #evict(): void {
    while (this.#records.size > this.#maxTracked) {
      const oldest = this.#records.keys().next().value
      if (oldest === undefined) break
      this.#records.delete(oldest)
      this.#settled.delete(oldest)
    }
    while (this.#settled.size > this.#maxTracked) {
      const oldest = this.#settled.values().next().value
      if (oldest === undefined) break
      this.#settled.delete(oldest)
    }
  }
}

/* ---------------- session audit probe (sessionScoped) ---------------- */

export interface SessionAuditOptions {
  readonly sessionScoped: boolean
  /** Called once when a scoped session proves not to carry any family model tool (diagnostic). */
  readonly onScopedMiss?: () => void
  readonly probeTools?: readonly string[]
}

/**
 * Build the `sessionAudited` probe for `skills.usage.sessionScoped`: scoping off → every
 * session is audited; scoping on → audited only while the PUBLIC `ctx.tools.get(name,
 * agent)` view for the live agent from `ctx.agents` exposes a family model tool. No
 * platform private field is read; if the services are absent the answer is false and the
 * scoped session is simply not counted (documented degradation, 10 §6.4).
 * @param get - optional-service accessor (`ctx.get`-like).
 * @param options - scoping switch and the tool names to probe.
 * @returns predicate `(sessionId) => boolean`.
 */
export function createSessionAuditedProbe(get: (name: string) => unknown, options: SessionAuditOptions): (sessionId: string) => boolean {
  if (options.sessionScoped !== true) return () => true
  const names = options.probeTools ?? FAMILY_MODEL_TOOL_NAMES
  let missReported = false
  return (sessionId: string): boolean => {
    try {
      const agents = get('agents') as { get?: (id: string) => unknown } | undefined
      const agent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
      if (agent === undefined || agent === null) return false
      const tools = get('tools') as { get?: (name: string, scope?: unknown) => unknown } | undefined
      if (typeof tools?.get !== 'function') return false
      for (const name of names) {
        try {
          if (tools.get(name, agent) !== undefined) return true
        } catch {
          // One unreadable entry must not hide the others.
        }
      }
      if (!missReported) {
        missReported = true
        try {
          options.onScopedMiss?.()
        } catch {
          // Diagnostic callback is advisory.
        }
      }
      return false
    } catch {
      return false
    }
  }
}

/* ---------------- listener attachment ---------------- */

/** Structural Cordis-context subset used to subscribe to `session/event`. */
export interface ToolEventContextLike {
  on?(name: 'session/event', listener: (session: unknown, event: unknown) => void): unknown
  effect?(execute: () => (() => void) | void): unknown
}

/**
 * Subscribe a recorder to the platform `session/event` feed, owned by the calling row's
 * effect scope; listener failures are contained. Idempotent manual disposer returned.
 * @param ctx - row context exposing `on`/`effect` (structural; no Cordis import).
 * @param recorder - object with a total `handleEvent(session, event)`.
 * @returns disposer.
 */
export function attachToolEvents(ctx: ToolEventContextLike, recorder: { handleEvent(session: SessionLike, event: ToolEventLike): void }): () => void {
  if (typeof ctx?.on !== 'function') return () => {}
  let disposed = false
  let release: (() => void) | undefined
  const listener = (session: unknown, event: unknown): void => {
    if (disposed) return
    try {
      recorder.handleEvent(session as SessionLike, event as ToolEventLike)
    } catch {
      // handleEvent is total; last line of defence for the event feed.
    }
  }
  const register = (): (() => void) => {
    const dispose = ctx.on!.call(ctx, 'session/event', listener)
    const off = (): void => {
      if (disposed) return
      disposed = true
      if (typeof dispose === 'function') {
        try {
          dispose()
        } catch {
          // Disposal must not throw into row teardown.
        }
      }
    }
    release = off
    return off
  }
  if (typeof ctx.effect === 'function') {
    try {
      ctx.effect.call(ctx, register)
      if (release !== undefined) {
        const off = release
        return () => { off() }
      }
    } catch {
      // Fall through to an unmanaged registration.
    }
  }
  return register()
}

/** Normalize the raw session-feed vocabulary into row-safe names (single raw-event owner). */
export type SessionFeedKind = 'turn-start' | 'user-message' | 'assistant-message' | 'tool-call' | 'turn-end'
export function normalizeSessionFeedEvent(event: unknown): { readonly kind: SessionFeedKind; readonly data: Record<string, unknown> } | null {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return null
  const record = event as Record<string, unknown>
  const map: Record<string, SessionFeedKind> = {
    'turn/start': 'turn-start',
    'user/message': 'user-message',
    'assistant/message': 'assistant-message',
    'tool/call': 'tool-call',
    'turn/end': 'turn-end',
  }
  const kind = typeof record.type === 'string' ? map[record.type] : undefined
  if (kind === undefined) return null
  const data = typeof record.data === 'object' && record.data !== null && !Array.isArray(record.data) ? record.data as Record<string, unknown> : {}
  return { kind, data }
}
