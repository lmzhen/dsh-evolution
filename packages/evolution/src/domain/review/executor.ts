/**
 * In-process aux review executor (old `review-executor.ts` loop, 10 §6.5/§6.6; DCR-G3-CUR-2).
 *
 * `reviewMode: 'aux'` reuses the completed turn's frozen parent prefix INSIDE the plugin's own
 * tool loop: it creates no child session and appends nothing to the parent conversation. The loop
 * is transport-agnostic — the platform adapter supplies the frozen boundary, a model port (native
 * stream or the sanctioned PTC review view) and a tool port (the parent's tool catalog); this file
 * owns the protocol: round/tool-call budgets, per-round deadline, the allowlist enforced at
 * EXECUTION time (never only by the channel, RT-13), `review_done` as the only completion signal
 * (`review_done` must be the ONLY call in its batch, so a later failure can never leave a
 * "completed" review — RT-09), and structured report validation (no output-text regex, RT-21).
 *
 * No model/tool port means the platform cannot run an aux review here: the caller gets the typed
 * `unavailable`/`NEEDS_LIVE_SESSION` result instead of a fabricated completion.
 */
import { AUX_COMPLETION_INSTRUCTION } from '../../shared/review-prompts.ts'
import { currentEditRound } from '../skills/edit-round.ts'

export const REVIEW_DONE_TOOL_NAME = 'review_done'
export const REVIEW_WAIT_TOOL_NAME = 'review_wait'
export const REVIEW_TRACE_LIMIT = 64

/** The parent prefix frozen at one completed-turn boundary (messages are adapter-owned and opaque here). */
export interface ReviewBoundary {
  sessionId: string
  boundarySeq: number
  turn: number
  /** Frozen parent messages (the adapter's shape; the executor never re-reads the live session). */
  messages: readonly unknown[]
  /** Opaque adapter-owned frozen parent prefix (header, messages, tool history) captured at this boundary. */
  prefix?: unknown
  /** Parent tool allowlist; the executor refuses any other tool name before execution. */
  toolAllow: readonly string[]
}

export interface ReviewUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export interface ReviewModelToolCall {
  id: string
  name: string
  arguments: string
}

/** One assistant turn returned by the model port. */
export interface ReviewModelTurn {
  text?: string
  toolCalls: readonly ReviewModelToolCall[]
  usage?: ReviewUsage
  stopReason?: string
  /** Adapter-owned assistant message replayed verbatim in later rounds (reasoning + replay state). */
  assistant?: unknown
}

/** Tool schema handed to the model (adapter-owned shape). */
export interface ReviewToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** One accumulated review turn (assistant calls + their tool results). */
export interface ReviewTurn {
  text: string
  calls: readonly ReviewModelToolCall[]
  results: ReadonlyArray<{ callId: string; isError: boolean; text: string }>
  assistant?: unknown
}

export interface ReviewConversation {
  instruction: string
  turns: readonly ReviewTurn[]
}

/** Model port: one request over the frozen prefix + the accumulated review turns. */
export interface ReviewModelPort {
  next(input: {
    boundary: ReviewBoundary
    conversation: ReviewConversation
    tools: readonly ReviewToolSpec[]
    round: number
    signal: AbortSignal
    deadlineAt: number
  }): Promise<ReviewModelTurn>
}

/** One tool result (adapter maps the platform result; `code` is the structured error code when any). */
export interface ReviewToolResult {
  callId: string
  isError: boolean
  text: string
  code?: string
}

/** Tool execution port: runs the REAL parent tools (platform ToolsService / sanctioned PTC view). */
export interface ReviewToolPort {
  execute(input: { calls: readonly ReviewModelToolCall[]; signal: AbortSignal; boundary: ReviewBoundary }): Promise<{ results: readonly ReviewToolResult[] }>
}

export interface ReviewReport {
  summary: string
  memoryChanged: boolean
  skillsChanged: readonly string[]
  unresolved: readonly string[]
}

export interface ReviewAction {
  type: 'tool' | 'skill' | 'memory'
  action: string
  target: string
  status: 'ok' | 'error'
  errorKind?: 'stale' | 'busy' | 'unobserved' | 'ambiguous' | 'not-found' | 'not-allowed'
}

export type ReviewOutcomeStatus = 'completed' | 'partial' | 'timeout' | 'aborted' | 'failed'

export interface ReviewRoundTrace {
  round: number
  durationMs: number
  toolWaitMs: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outcome: 'ok' | 'timeout' | 'aborted' | 'error'
  error?: string
}

export interface ReviewExecutionResult {
  status: ReviewOutcomeStatus
  finalText: string
  actions: readonly ReviewAction[]
  usage?: ReviewUsage
  requests: number
  toolCalls: number
  waitCount: number
  done: boolean
  hitRoundLimit: boolean
  report?: ReviewReport
  partialReason?: string
  error?: string
  trace: readonly ReviewRoundTrace[]
}

/** Typed unavailable: no model/tool port in this deployment → the platform must run it via a live session. */
export interface ReviewUnavailable {
  status: 'unavailable'
  code: 'NEEDS_LIVE_SESSION'
  detail: string
}

export type ReviewExecutionOutcome = ReviewExecutionResult | ReviewUnavailable

export function isReviewUnavailable(value: ReviewExecutionOutcome): value is ReviewUnavailable {
  return value.status === 'unavailable'
}

export interface ReviewPorts {
  model: ReviewModelPort
  tools: ReviewToolPort
  /** Optional parent tool catalog to offer the model (full parent catalog; the allowlist is enforced at execution). */
  toolsCatalog?: readonly ReviewToolSpec[]
  /** Wait implementation for `review_wait` (default: abortable timer). */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
}

export interface RunReviewInput {
  boundary: ReviewBoundary
  ports: ReviewPorts | undefined
  /** Review kind prompt text; the aux completion instruction is appended here. */
  instruction: string
  signal?: AbortSignal
  /** Absolute epoch-ms deadline for the whole review; each round gets min(remaining, 60s). */
  deadlineAt?: number
  timeoutMs?: number
  maxRounds?: number
  maxToolCalls?: number
  now?: () => number
}

const REVIEW_DONE_TOOL: ReviewToolSpec = {
  name: REVIEW_DONE_TOOL_NAME,
  description: 'Signal that this review is complete. Call it alone, only after all memory/skill edits for this review are finished.',
  parameters: {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      memoryChanged: { type: 'boolean' },
      skillsChanged: { type: 'array', items: { type: 'string' } },
      unresolved: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary', 'memoryChanged', 'skillsChanged', 'unresolved'],
  },
}

const REVIEW_WAIT_TOOL: ReviewToolSpec = {
  name: REVIEW_WAIT_TOOL_NAME,
  description: 'Wait for a resource lock to clear. Call only after a write reports a lock/resource conflict; re-read after it returns.',
  parameters: {
    type: 'object',
    properties: { resource: { type: 'string' }, timeoutMs: { type: 'number' } },
    required: ['resource', 'timeoutMs'],
  },
}

/** Tools appended to the parent catalog for the review loop (added through the tool-history developer event). */
export const REVIEW_ADDITION_TOOLS: readonly ReviewToolSpec[] = [REVIEW_WAIT_TOOL, REVIEW_DONE_TOOL]

/** Validate the structured `review_done` arguments (JSON only; no regex extraction). */
export function parseReviewReport(raw: string): ReviewReport | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const value = parsed as Record<string, unknown>
  if (typeof value.summary !== 'string') return undefined
  if (typeof value.memoryChanged !== 'boolean') return undefined
  if (!Array.isArray(value.skillsChanged) || !value.skillsChanged.every((item) => typeof item === 'string')) return undefined
  if (!Array.isArray(value.unresolved) || !value.unresolved.every((item) => typeof item === 'string')) return undefined
  return {
    summary: value.summary,
    memoryChanged: value.memoryChanged,
    skillsChanged: [...(value.skillsChanged as string[])],
    unresolved: [...(value.unresolved as string[])],
  }
}

function errorKindOf(code: string | undefined): ReviewAction['errorKind'] {
  if (code === undefined) return undefined
  if (code === 'STALE' || code === 'PROPOSAL_STALE' || code === 'SUPPORT_CHANGED' || code === 'SKILL_STALE_VERSION' || code === 'PLAN_NOT_APPLICABLE') return 'stale'
  if (code === 'HOME_BUSY' || code === 'RUN_ACTIVE') return 'busy'
  if (code === 'READ_REQUIRED') return 'unobserved'
  if (code === 'SKILL_AMBIGUOUS_EDIT') return 'ambiguous'
  if (code === 'SKILL_NOT_FOUND' || code === 'ARCHIVE_MISSING' || code === 'EXTRACT_TARGET_MISSING') return 'not-found'
  return undefined
}

function toolCallOf(raw: unknown, index: number): ReviewModelToolCall | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (typeof value.name !== 'string' || value.name.length === 0) return null
  const ambient = currentEditRound()
  const fallback = ambient?.kind === 'run' && ambient.runId !== undefined ? `review:${ambient.runId}:call-${index}` : `call-${index}`
  const id = typeof value.id === 'string' && value.id.length > 0 ? value.id : fallback
  const args = typeof value.arguments === 'string' ? value.arguments : JSON.stringify(value.arguments ?? {})
  return { id, name: value.name, arguments: args }
}

function actionOf(call: ReviewModelToolCall, result: ReviewToolResult): ReviewAction {
  let args: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(call.arguments)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) args = parsed as Record<string, unknown>
  } catch {
    // non-JSON args: the action keeps the tool name as target, the result carries the error
  }
  const type: ReviewAction['type'] = call.name === 'skill_manage' ? 'skill' : call.name === 'memory' ? 'memory' : 'tool'
  const action = typeof args.action === 'string' ? args.action : call.name
  const target = typeof args.name === 'string' ? args.name : (typeof args.target === 'string' ? args.target : call.name)
  const kind = errorKindOf(result.code)
  return {
    type,
    action,
    target,
    status: result.isError ? 'error' : 'ok',
    ...(kind === undefined ? {} : { errorKind: kind }),
  }
}

function addUsage(total: ReviewUsage, next: ReviewUsage | undefined): ReviewUsage {
  if (next === undefined) return total
  return {
    inputTokens: (total.inputTokens ?? 0) + (next.inputTokens ?? 0),
    outputTokens: (total.outputTokens ?? 0) + (next.outputTokens ?? 0),
    cacheReadTokens: (total.cacheReadTokens ?? 0) + (next.cacheReadTokens ?? 0),
    cacheWriteTokens: (total.cacheWriteTokens ?? 0) + (next.cacheWriteTokens ?? 0),
  }
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) {
      resolve()
      return
    }
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

interface LoopState {
  turns: ReviewTurn[]
  actions: ReviewAction[]
  trace: ReviewRoundTrace[]
  usage: ReviewUsage | undefined
  requests: number
  toolCalls: number
  waitCount: number
  finalText: string
  report: ReviewReport | undefined
  done: boolean
  hitRoundLimit: boolean
  partialReason: string | undefined
  error: string | undefined
  status: ReviewOutcomeStatus | undefined
}

interface RoundEnv {
  boundary: ReviewBoundary
  ports: ReviewPorts
  offered: readonly ReviewToolSpec[]
  allow: ReadonlySet<string>
  instruction: string
  deadlineAt: number
  maxToolCalls: number
  controller: AbortController
  now: () => number
  timedOut: () => boolean
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => {})
    return Promise.reject(new Error('review aborted'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new Error(signal.reason instanceof Error ? signal.reason.message : 'review aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then((value) => { signal.removeEventListener('abort', onAbort); resolve(value) }, (error: unknown) => { signal.removeEventListener('abort', onAbort); reject(error) })
  })
}

interface RoundOutcome {
  kind: 'continue' | 'stop'
  status?: ReviewOutcomeStatus
  partialReason?: string
  error?: string
}

function pushTrace(state: LoopState, trace: ReviewRoundTrace): void {
  state.trace.push(trace)
  if (state.trace.length > REVIEW_TRACE_LIMIT) state.trace.splice(0, state.trace.length - REVIEW_TRACE_LIMIT)
}

function traceOf(round: number, durationMs: number, toolWaitMs: number, outcome: ReviewRoundTrace['outcome'], turn: ReviewModelTurn, error?: string): ReviewRoundTrace {
  return {
    round,
    durationMs,
    toolWaitMs,
    inputTokens: turn.usage?.inputTokens ?? 0,
    outputTokens: turn.usage?.outputTokens ?? 0,
    cacheReadTokens: turn.usage?.cacheReadTokens ?? 0,
    cacheWriteTokens: turn.usage?.cacheWriteTokens ?? 0,
    outcome,
    ...(error === undefined ? {} : { error }),
  }
}

function callsOf(turn: ReviewModelTurn): ReviewModelToolCall[] {
  const out: ReviewModelToolCall[] = []
  const raw = Array.isArray(turn.toolCalls) ? turn.toolCalls : []
  for (const [index, item] of raw.entries()) {
    const call = toolCallOf(item, index)
    if (call !== null) out.push(call)
  }
  return out
}

/** Run the allowed tool calls of one batch; returns the tool-wait time and whether review_done was accepted. */
async function executeCalls(env: RoundEnv, state: LoopState, calls: readonly ReviewModelToolCall[], results: ReviewToolResult[]): Promise<{ toolWaitMs: number; accepted: boolean }> {
  let toolWaitMs = 0
  const allowed: ReviewModelToolCall[] = []
  for (const call of calls) {
    if (call.name === REVIEW_DONE_TOOL_NAME) {
      results.push({ callId: call.id, isError: true, text: 'review_done must be the only tool call in its batch', code: 'PLAN_INVALID' })
      state.actions.push({ type: 'tool', action: REVIEW_DONE_TOOL_NAME, target: REVIEW_DONE_TOOL_NAME, status: 'error', errorKind: 'not-allowed' })
      continue
    }
    if (call.name === REVIEW_WAIT_TOOL_NAME) {
      state.waitCount += 1
      let ms = 1_000
      try {
        const parsed: unknown = JSON.parse(call.arguments)
        if (typeof parsed === 'object' && parsed !== null) {
          const raw = (parsed as { timeoutMs?: unknown }).timeoutMs
          if (typeof raw === 'number' && Number.isFinite(raw)) ms = Math.max(0, Math.min(raw, Math.max(0, env.deadlineAt - env.now())))
        }
      } catch {
        // wait args are advisory; fall back to the default slice
      }
      const waitStart = env.now()
      await (env.ports.wait ?? abortableSleep)(ms, env.controller.signal)
      toolWaitMs += env.now() - waitStart
      results.push({ callId: call.id, isError: false, text: 'waited' })
      continue
    }
    if (!env.allow.has(call.name)) {
      // Execution-time allowlist (RT-13): a name outside the parent tool face never runs.
      results.push({ callId: call.id, isError: true, text: `tool "${call.name}" is not allowed in this review`, code: 'UNKNOWN_ACTION' })
      state.actions.push({ ...actionOf(call, { callId: call.id, isError: true, text: 'not allowed', code: 'UNKNOWN_ACTION' }), errorKind: 'not-allowed' })
      continue
    }
    allowed.push(call)
  }
  if (allowed.length === 0) return { toolWaitMs, accepted: false }
  const remainingCalls = Math.max(0, env.maxToolCalls - state.toolCalls)
  const batch = allowed.slice(0, remainingCalls)
  for (const call of allowed.slice(remainingCalls)) {
    results.push({ callId: call.id, isError: true, text: 'review tool-call budget exhausted', code: 'BUDGET_EXCEEDED' })
    state.actions.push(actionOf(call, { callId: call.id, isError: true, text: 'budget', code: 'BUDGET_EXCEEDED' }))
  }
  if (batch.length === 0) return { toolWaitMs, accepted: false }
  state.toolCalls += batch.length
  try {
    const executed = await withAbort(Promise.resolve(env.ports.tools.execute({ calls: batch, signal: env.controller.signal, boundary: env.boundary })), env.controller.signal)
    const byCall = new Map(executed.results.map((item) => [item.callId, item]))
    for (const call of batch) {
      const item = byCall.get(call.id) ?? { callId: call.id, isError: true, text: 'tool returned no result' }
      results.push(item)
      state.actions.push(actionOf(call, item))
    }
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : String(caught)
    for (const call of batch) {
      const item: ReviewToolResult = { callId: call.id, isError: true, text: `tool execution failed: ${message}` }
      results.push(item)
      state.actions.push(actionOf(call, item))
    }
  }
  return { toolWaitMs, accepted: false }
}

/** One model round: budget checks, model call, tool batch; mutates `state`. */
async function runRound(env: RoundEnv, state: LoopState, round: number): Promise<RoundOutcome> {
  const roundStart = env.now()
  if (env.controller.signal.aborted) return { kind: 'stop', status: env.timedOut() ? 'timeout' : 'aborted', ...(env.timedOut() ? { partialReason: 'timeout' } : {}) }
  if (env.deadlineAt - roundStart <= 0) return { kind: 'stop', status: 'timeout', partialReason: 'timeout' }
  if (state.toolCalls >= env.maxToolCalls) return { kind: 'stop', partialReason: 'max-tool-calls' }
  state.requests += 1
  let turn: ReviewModelTurn
  try {
    turn = await withAbort(Promise.resolve(env.ports.model.next({
      boundary: env.boundary,
      conversation: { instruction: env.instruction, turns: state.turns },
      tools: env.offered,
      round,
      signal: env.controller.signal,
      deadlineAt: env.deadlineAt,
    })), env.controller.signal)
  } catch (caught) {
    const error = caught instanceof Error ? caught.message : String(caught)
    const aborted = env.controller.signal.aborted
    pushTrace(state, traceOf(round, env.now() - roundStart, 0, aborted ? 'aborted' : 'error', { toolCalls: [] }, error))
    return { kind: 'stop', status: aborted ? (env.timedOut() ? 'timeout' : 'aborted') : 'failed', error, ...(aborted && env.timedOut() ? { partialReason: 'timeout' } : {}) }
  }
  if (env.controller.signal.aborted) {
    pushTrace(state, traceOf(round, env.now() - roundStart, 0, 'aborted', turn))
    return { kind: 'stop', status: env.timedOut() ? 'timeout' : 'aborted', ...(env.timedOut() ? { partialReason: 'timeout' } : {}) }
  }
  state.usage = addUsage(state.usage ?? {}, turn.usage)
  if (typeof turn.text === 'string' && turn.text !== '') state.finalText = turn.text
  const calls = callsOf(turn)
  if (calls.length === 0) {
    pushTrace(state, traceOf(round, env.now() - roundStart, 0, 'ok', turn))
    return { kind: 'stop', partialReason: 'no-review-done' }
  }
  const results: ReviewToolResult[] = []
  const doneCalls = calls.filter((call) => call.name === REVIEW_DONE_TOOL_NAME)
  let accepted = false
  // review_done is accepted ONLY as the sole call of the batch and only when its report parses.
  if (doneCalls.length === 1 && calls.length === 1) {
    state.toolCalls += 1
    const parsed = parseReviewReport(doneCalls[0]!.arguments)
    results.push(parsed === undefined
      ? { callId: doneCalls[0]!.id, isError: true, text: 'invalid review_done arguments: expected JSON {summary, memoryChanged, skillsChanged, unresolved}', code: 'PLAN_INVALID' }
      : { callId: doneCalls[0]!.id, isError: false, text: JSON.stringify(parsed) })
    if (parsed !== undefined) {
      state.report = parsed
      state.done = true
      accepted = true
    }
  }
  let toolWaitMs = 0
  if (!accepted) {
    const executed = await executeCalls(env, state, calls, results)
    toolWaitMs = executed.toolWaitMs
  }
  state.turns.push({ text: turn.text ?? '', calls, results, ...(turn.assistant === undefined ? {} : { assistant: turn.assistant }) })
  const roundAborted = env.controller.signal.aborted
  pushTrace(state, traceOf(round, env.now() - roundStart, toolWaitMs, roundAborted ? 'aborted' : 'ok', turn))
  if (state.done) return { kind: 'stop', status: 'completed' }
  if (roundAborted) return { kind: 'stop', status: env.timedOut() ? 'timeout' : 'aborted', ...(env.timedOut() ? { partialReason: 'timeout' } : {}) }
  return { kind: 'continue' }
}

/**
 * Run one in-process aux review over the frozen parent prefix.
 * @param input - boundary, ports, instruction, budgets and deadline.
 * @returns the explicit run outcome, or typed `unavailable`/`NEEDS_LIVE_SESSION` when no ports exist.
 */
export async function runReview(input: RunReviewInput): Promise<ReviewExecutionOutcome> {
  if (input.ports === undefined) {
    return {
      status: 'unavailable',
      code: 'NEEDS_LIVE_SESSION',
      detail: 'aux review needs a live session model/tool port (platform native stream or sanctioned PTC review view); none is attached to this runtime, so no review was started',
    }
  }
  const now = input.now ?? (() => Date.now())
  const maxRounds = Math.max(1, input.maxRounds ?? 12)
  const maxToolCalls = Math.max(1, input.maxToolCalls ?? 50)
  const startedAt = now()
  const deadlineAt = input.deadlineAt ?? startedAt + (input.timeoutMs ?? 300_000)
  const controller = new AbortController()
  const external = input.signal
  let timedOut = false
  const onAbort = (): void => controller.abort()
  if (external !== undefined) {
    if (external.aborted) controller.abort()
    else external.addEventListener('abort', onAbort, { once: true })
  }
  const deadlineTimer = setTimeout(() => {
    if (controller.signal.aborted) return
    timedOut = true
    controller.abort()
  }, Math.max(0, deadlineAt - now()))
  deadlineTimer.unref?.()
  const allow = new Set(input.boundary.toolAllow)
  const env: RoundEnv = {
    boundary: input.boundary,
    ports: input.ports,
    offered: [...(input.ports.toolsCatalog ?? []), ...REVIEW_ADDITION_TOOLS],
    allow,
    instruction: `${input.instruction}\n\n${AUX_COMPLETION_INSTRUCTION}`,
    deadlineAt,
    maxToolCalls,
    controller,
    now,
    timedOut: () => timedOut,
  }
  const state: LoopState = {
    turns: [], actions: [], trace: [], usage: undefined, requests: 0, toolCalls: 0, waitCount: 0, finalText: '',
    report: undefined, done: false, hitRoundLimit: false, partialReason: undefined, error: undefined, status: undefined,
  }
  try {
    for (let round = 1; round <= maxRounds; round += 1) {
      const outcome = await runRound(env, state, round)
      if (outcome.kind === 'stop') {
        if (outcome.status !== undefined) state.status = outcome.status
        if (outcome.partialReason !== undefined && state.partialReason === undefined) state.partialReason = outcome.partialReason
        if (outcome.error !== undefined) state.error = outcome.error
        break
      }
      if (round === maxRounds) state.hitRoundLimit = true
    }
  } finally {
    clearTimeout(deadlineTimer)
    if (external !== undefined) external.removeEventListener('abort', onAbort)
  }
  if (timedOut) {
    state.status = 'timeout'
    state.done = false
    state.hitRoundLimit = false
    state.partialReason = 'timeout'
    state.error = undefined
  }
  if (state.status === undefined) {
    if (state.done) state.status = 'completed'
    else if (controller.signal.aborted) state.status = 'aborted'
    else if (now() >= deadlineAt) state.status = 'timeout'
    else state.status = 'partial'
  }
  if (!state.done && state.partialReason === undefined) {
    if (state.hitRoundLimit) state.partialReason = 'max-rounds'
    else if (state.toolCalls >= maxToolCalls) state.partialReason = 'max-tool-calls'
    else if (state.status === 'partial') state.partialReason = 'no-review-done'
  }
  return {
    status: state.status,
    finalText: state.finalText,
    actions: state.actions,
    ...(state.usage === undefined ? {} : { usage: state.usage }),
    requests: state.requests,
    toolCalls: state.toolCalls,
    waitCount: state.waitCount,
    done: state.done,
    hitRoundLimit: state.hitRoundLimit,
    ...(state.report === undefined ? {} : { report: state.report }),
    ...(state.partialReason === undefined ? {} : { partialReason: state.partialReason }),
    ...(state.error === undefined ? {} : { error: state.error }),
    trace: state.trace,
  }
}
