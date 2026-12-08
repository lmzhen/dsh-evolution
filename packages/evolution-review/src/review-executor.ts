/**
 * Plugin-side review execution over one immutable parent boundary prefix.
 *
 * The orchestrator captures a {@link ReviewBoundary} inside the completed-turn
 * state transaction; this module never re-reads the live Session. It runs a
 * bounded tool loop over that frozen prefix and returns every outcome — normal,
 * partial, timeout, aborted, failed — as one {@link ReviewExecutionResult}, so
 * the caller records the accumulated usage/action/trace ledger on every exit.
 *
 * @module @deepseek-ai/dsh-evolution-review/review-executor
 */
import { BlockAssembler, createDeveloperMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-evolution-platform/values'
import { recordReviewRead } from '@deepseek-ai/dsh-evolution-core'
import type { ContentBlock, ContextFormed, GenerateOptions, Message, RequestMessage, StreamChunk, ToolCallBlock, ToolCallId, ToolHistory, ToolSchema } from '@deepseek-ai/dsh-evolution-platform/contract'
import type { EpochHeader, SessionId } from '@deepseek-ai/dsh-evolution-platform/contract'
import type { ReviewToolChannel } from './review-tool-channel.ts'
import type { ReviewWriteLocks } from './review-write-locks.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'evolution-review': { kind: 'evolution-review' } & ContextFormed
  }
}

/**
 * The parent request prefix frozen at one completed-turn boundary.
 *
 * `boundarySeq` is the Session seq (the NEXT event's number) at the boundary:
 * the review may start only while the live Session is still exactly there, so a
 * half-started next turn can never become the reviewed prefix.
 */
export interface ReviewBoundary {
  readonly sessionId: SessionId
  readonly boundarySeq: number
  /** Completed turn this boundary belongs to (carried into the review audit). */
  readonly turn: number
  readonly header: EpochHeader
  readonly messages: readonly Message[]
  readonly toolHistory: ToolHistory
}

/** Minimal Session surface the boundary capture reads; a live Session is structurally compatible. */
export interface ReviewBoundarySource {
  readonly session: {
    readonly id: SessionId
    readonly seq: number
    requestHeader(): EpochHeader | undefined
    deriveMessages(): readonly Message[]
    toolHistory?(): ToolHistory | undefined
  }
}

/**
 * Freeze the parent prefix for the completed turn `turn`.
 *
 * Synchronous by contract: the caller runs it inside the review-state
 * transaction, and the returned boundary is valid only while the Session has
 * not advanced past `seq`.
 * @param source - the live parent (agent or Session view) at the boundary.
 * @param turn - the completed turn number.
 * @param seq - the Session seq (next-event number) that identifies the boundary.
 * @returns the frozen boundary, or undefined when the Session already advanced
 *   or carries no request header yet.
 */
export function captureReviewBoundary(source: ReviewBoundarySource, turn: number, seq: number): ReviewBoundary | undefined {
  const session = source.session
  if (session.seq !== seq) return undefined
  const header = session.requestHeader()
  if (header === undefined) return undefined
  return Object.freeze({
    sessionId: session.id,
    boundarySeq: seq,
    turn,
    header,
    messages: session.deriveMessages(),
    toolHistory: session.toolHistory?.() ?? Object.freeze({ tools: header.tools ?? [], updates: [] }),
  })
}

/** Minimal execution agent view: tools run with the REAL parent Agent for scope/approval. */
export interface ReviewParent {
  readonly id: SessionId
  readonly session: { readonly id: SessionId }
}

/** Outcome of one tool call, shaped by the platform ToolBatchResult. */
export interface ReviewToolOutcome {
  readonly callId: ToolCallId
  readonly result: { readonly content: ContentBlock[]; readonly isError: boolean }
}

/** Tool execution port; the platform ToolsService.execute is structurally compatible. */
export interface ReviewToolPort {
  execute(input: {
    readonly calls: readonly ToolCallBlock[]
    readonly signal: AbortSignal
    readonly agent?: ReviewParent
  }): Promise<{ readonly results: readonly ReviewToolOutcome[] }>
}

/** LLM stream port; ctx.llm.stream can be adapted without changing its contract. */
export interface ReviewLlmPort {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** Structured completion report required by the aux review protocol. */
export interface ReviewReport {
  readonly summary: string
  readonly memoryChanged: boolean
  readonly skillsChanged: readonly string[]
  readonly unresolved: readonly string[]
}

/** The only terminal tool call in an aux review. */
export const REVIEW_DONE_TOOL_NAME = 'review_done'

/** Tool that lets the model wait for a resource lock before re-reading. */
export const REVIEW_WAIT_TOOL_NAME = 'review_wait'

/** Extra instruction appended to aux prompts only; foreground prompts stay unchanged. */
export const AUX_COMPLETION_INSTRUCTION = 'When all durable changes for this review are complete, call review_done as the only tool call in your final batch. Do not call it while more edits remain. A precise no-op is still a completed review: always finish with review_done and an unchanged report instead of stopping without it. If a write is locked, call review_wait once, then re-read the target and retry; never reapply a stale patch.'

/** Upper bound of one model round; the total review deadline may be shorter. */
export const REVIEW_ROUND_DEADLINE_MS = 60_000
/** Do not open another model round with less budget than this left. */
export const REVIEW_MIN_ROUND_BUDGET_MS = 1_000
/** Rounds kept in the per-review trace (the default round budget is 12). */
export const REVIEW_TRACE_LIMIT = 64

const REVIEW_WAIT_TOOL: ToolSchema = {
  name: REVIEW_WAIT_TOOL_NAME,
  description: 'Wait for a resource lock to clear. Call only after a write reports a lock/resource conflict; re-read after it returns.',
  parameters: {
    type: 'object',
    properties: {
      resource: { type: 'string' },
      timeoutMs: { type: 'number' },
    },
    required: ['resource', 'timeoutMs'],
  } as ToolSchema['parameters'],
}

const REVIEW_DONE_TOOL: ToolSchema = {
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
  } as ToolSchema['parameters'],
}

/** The review tools appended after the parent tool catalog. */
const REVIEW_ADDITION_TOOLS: readonly ToolSchema[] = [REVIEW_WAIT_TOOL, REVIEW_DONE_TOOL]

export function parseReviewReport(raw: string): ReviewReport | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return undefined
    const value = parsed as Record<string, unknown>
    if (typeof value.summary !== 'string' || typeof value.memoryChanged !== 'boolean') return undefined
    if (!Array.isArray(value.skillsChanged) || !value.skillsChanged.every(item => typeof item === 'string')) return undefined
    if (!Array.isArray(value.unresolved) || !value.unresolved.every(item => typeof item === 'string')) return undefined
    return { summary: value.summary, memoryChanged: value.memoryChanged, skillsChanged: value.skillsChanged, unresolved: value.unresolved }
  } catch { return undefined }
}

function parseWaitRequest(raw: string): { resource?: string; timeoutMs: number } {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed !== null && typeof parsed === 'object') {
      const value = parsed as { resource?: unknown; timeoutMs?: unknown }
      const timeoutMs = typeof value.timeoutMs === 'number' && Number.isFinite(value.timeoutMs) ? Math.max(1, Math.min(value.timeoutMs, 60_000)) : 1_000
      return { ...(typeof value.resource === 'string' ? { resource: value.resource } : {}), timeoutMs }
    }
  } catch { /* fall through to the bounded default */ }
  return { timeoutMs: 1_000 }
}

export async function waitForReview(timeoutMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new Error('review_wait aborted')
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, timeoutMs)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('review_wait aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  signal.throwIfAborted()
}

export function reviewWriteResource(call: ToolCallBlock): string | undefined {
  // R1-05: a PTC program is opaque — its nested skill_manage/memory writes are
  // not visible here. Lock the whole program on one resource so two PTC
  // reviews cannot write the same skill concurrently; the per-resource branch
  // below still serves the native tool channel.
  if (call.name === 'run_code') return 'ptc-review-program'
  if (call.name !== 'skill_manage' && call.name !== 'memory') return undefined
  try {
    const parsed: unknown = JSON.parse(call.arguments)
    if (parsed !== null && typeof parsed === 'object') {
      const value = parsed as { name?: unknown; target?: unknown }
      const name = typeof value.name === 'string' ? value.name : undefined
      const target = typeof value.target === 'string' ? value.target : undefined
      if (call.name === 'skill_manage') return 'skill:' + (name ?? '<unnamed>')
      return 'memory:' + (target ?? 'default')
    }
  } catch { /* malformed args are the tool's problem */ }
  return call.name === 'skill_manage' ? 'skill:<unnamed>' : 'memory:default'
}

export interface ReviewAction {
  readonly type: 'tool' | 'skill' | 'memory'
  readonly action: string
  readonly target: string
  readonly status: 'ok' | 'staged' | 'error'
  readonly errorKind?: 'stale' | 'busy' | 'unobserved' | 'ambiguous' | 'not-found' | undefined
}

export interface ReviewUsage {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
}

/** Explicit outcome of one review run; the caller records this verbatim. */
export type ReviewOutcomeStatus = 'completed' | 'partial' | 'timeout' | 'aborted' | 'failed'

/** One model round's bounded cost/attribution record. */
export interface ReviewRoundTrace {
  readonly round: number
  readonly durationMs: number
  readonly firstTokenMs?: number | undefined
  readonly toolWaitMs: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outcome: 'ok' | 'round-timeout' | 'timeout' | 'aborted' | 'error'
}

export interface ReviewExecutionResult {
  readonly status: ReviewOutcomeStatus
  readonly finalText: string
  readonly actions: readonly ReviewAction[]
  readonly usage?: ReviewUsage
  readonly requests: number
  readonly toolCalls: number
  readonly waitCount: number
  readonly done: boolean
  readonly hitRoundLimit: boolean
  readonly report?: ReviewReport
  readonly partialReason?: string
  readonly error?: string
  /** Per-round cost/attribution trace, bounded by {@link REVIEW_TRACE_LIMIT}. */
  readonly trace: readonly ReviewRoundTrace[]
  /** The first round read no cached prefix while it did bill uncached input. */
  readonly cacheMiss: boolean
}

export interface RunReviewInput {
  readonly boundary: ReviewBoundary
  readonly llm: ReviewLlmPort
  readonly tools: ReviewToolPort
  /** Optional native/PTC transport; when present it owns visible tools and execution. */
  readonly channel?: ReviewToolChannel
  /** The real parent agent used for tool execution; omitted only in structural tests. */
  readonly executionAgent?: ReviewParent
  /** Optional process-local write lock registry for recoverable resource-busy results. */
  readonly writeLocks?: ReviewWriteLocks
  readonly owner?: string
  readonly instruction: string
  readonly toolAllow: ReadonlySet<string>
  readonly signal: AbortSignal
  /** Absolute epoch-ms deadline for the whole review; each round gets min(remaining, 60s). */
  readonly deadlineAt?: number
  readonly maxRounds?: number
  readonly maxToolCalls?: number
}

function actionType(name: string): ReviewAction['type'] {
  if (name === 'memory') return 'memory'
  if (name === 'skill_manage') return 'skill'
  return 'tool'
}

/**
 * SYS-G11-ACTIONMAP (P1-5): the ONE tool-action classifier for the review
 * ledger. The native path passes the model's raw JSON arguments, the PTC nested
 * listener passes the parsed object; both become the same
 * (type, action, target, status, errorKind) row. Before this the two paths each
 * carried their own extraction, and they disagreed on the memory target:
 * native recorded the literal tool name while PTC recorded the `target`
 * argument. The `target` argument is now the ledger target on BOTH channels
 * (declared ledger-scope normalization, not a pure equivalence): the ledger no
 * longer depends on which channel performed the write.
 */
export function reviewActionOf(input: {
  readonly name: string
  readonly args: unknown
  readonly status: 'ok' | 'error' | 'staged'
  readonly errorKind?: ReviewAction['errorKind'] | undefined
}): ReviewAction {
  const parsed = typeof input.args === 'string' ? parseToolArguments(input.args) : input.args
  const value = parsed as { name?: unknown; target?: unknown } | null | undefined
  const target = typeof value?.name === 'string'
    ? value.name
    : typeof value?.target === 'string'
      ? value.target
      : input.name
  return {
    type: actionType(input.name),
    action: input.name,
    target,
    status: input.status,
    ...(input.errorKind === undefined ? {} : { errorKind: input.errorKind }),
  }
}

/** Malformed model arguments are the tool's problem; the action still records the tool name. */
function parseToolArguments(raw: string): unknown {
  if (raw === '') return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function addUsage(total: ReviewUsage, next: ReviewUsage): ReviewUsage {
  return {
    inputTokens: (total.inputTokens ?? 0) + (next.inputTokens ?? 0),
    outputTokens: (total.outputTokens ?? 0) + (next.outputTokens ?? 0),
    cacheReadTokens: (total.cacheReadTokens ?? 0) + (next.cacheReadTokens ?? 0),
    cacheWriteTokens: (total.cacheWriteTokens ?? 0) + (next.cacheWriteTokens ?? 0),
  }
}

/**
 * Assemble the review request prefix from the frozen boundary.
 *
 * Native keeps the parent message prefix untouched and appends the two review
 * tools as a tool-history addition: routes that support in-history tool updates
 * project the addition after the parent declarations (the parent `tools`
 * declaration itself is unchanged), while routes without that capability use
 * the explicit catalog. PTC replays the parent catalog and tool history as-is;
 * its review tools live inside the program SDK.
 * @param boundary - frozen parent prefix.
 * @param channel - selected transport, when one exists.
 * @param instruction - review instruction appended after the parent prefix.
 * @returns messages, tools, and tool history for every round of one review.
 */
function assembleReviewRequest(
  boundary: ReviewBoundary,
  channel: ReviewToolChannel | undefined,
  instruction: string,
): { readonly messages: readonly RequestMessage[]; readonly tools: readonly ToolSchema[]; readonly toolHistory: ToolHistory } {
  const instructionMessage = createUserMessage({
    content: [{ type: 'text', text: instruction }],
    source: { kind: 'evolution-review' },
  })
  if (channel?.mode === 'ptc') {
    return {
      messages: [...boundary.messages, instructionMessage],
      tools: channel.visibleTools,
      toolHistory: boundary.toolHistory,
    }
  }
  const additionMessage = createDeveloperMessage({
    source: { kind: 'evolution-review' },
    content: REVIEW_ADDITION_TOOLS.map(tool => ({ type: 'tool-addition' as const, toolName: tool.name })),
  })
  return {
    messages: [...boundary.messages, additionMessage, instructionMessage],
    tools: [...(channel?.visibleTools ?? boundary.header.tools ?? []), ...REVIEW_ADDITION_TOOLS],
    toolHistory: {
      tools: boundary.toolHistory.tools,
      updates: [...boundary.toolHistory.updates, { messageId: additionMessage.id, additions: REVIEW_ADDITION_TOOLS }],
    },
  }
}

/** The platform-reported failure message of a terminal `finish(error)` chunk. */
function finishFailureMessage(finish: StreamChunk): string | undefined {
  if (finish.type !== 'finish' || finish.reason.kind !== 'error') return undefined
  const failure = finish.reason.failure as { readonly message?: unknown; readonly code?: unknown }
  const message = typeof failure.message === 'string' ? failure.message : 'model call failed'
  const code = typeof failure.code === 'string' ? ' [' + failure.code + ']' : ''
  return message + code
}

/** The trace outcome that matches a settled run status (undefined while the round itself is still ok). */
function roundOutcomeFor(status: ReviewOutcomeStatus | undefined): ReviewRoundTrace['outcome'] {
  if (status === 'aborted') return 'aborted'
  if (status === 'timeout') return 'timeout'
  if (status === 'partial') return 'round-timeout'
  if (status === 'completed') return 'ok'
  return 'error'
}

/**
 * Execute one review on the frozen parent prefix.
 *
 * Always returns the accumulated ledger together with an explicit status; a
 * model/transport/tool failure, cancellation, or deadline is a result, not a
 * thrown error, so no caller catch can drop usage/actions/trace.
 * @param input - boundary, LLM/tool ports, allowlist, cancellation, budget, and trace options.
 * @returns outcome status, final text, action ledger, usage, request/tool counts, and round trace.
 */
export async function runReview(input: RunReviewInput): Promise<ReviewExecutionResult> {
  const { boundary, llm, tools, instruction, toolAllow, signal } = input
  const request = assembleReviewRequest(boundary, input.channel, instruction)
  const maxRounds = input.maxRounds ?? 12
  const maxToolCalls = input.maxToolCalls ?? 50
  const messages: RequestMessage[] = [...request.messages]
  const actions: ReviewAction[] = []
  const trace: ReviewRoundTrace[] = []
  let finalText = ''
  let usage: ReviewUsage = {}
  let usageObserved = false
  let requests = 0
  let toolCalls = 0
  let waitCount = 0
  let done = false
  let hitRoundLimit = false
  let report: ReviewReport | undefined
  let partialReason: string | undefined
  let error: string | undefined
  let status: ReviewOutcomeStatus | undefined

  /**
   * SYS-G11-SETTLE (P1-4): the ONE trigger → outcome table. The five timeout/
   * cancellation clocks and every early break used to set `status`,
   * `partialReason`, `error` (and sometimes `hitRoundLimit`) inline, in
   * different orders. Every trigger now names its row here; `roundOutcomeFor`
   * stays the single status→trace-outcome mapping. The abort-before-deadline
   * precedence is the first two rows of `settleCancellation`.
   */
  type SettleReason =
    | { readonly kind: 'abort' }
    | { readonly kind: 'deadline' }
    | { readonly kind: 'round-deadline' }
    | { readonly kind: 'budget-exhausted' }
    | { readonly kind: 'stream-aborted' }
    | { readonly kind: 'lock-wait-exhausted' }
    | { readonly kind: 'max-tool-calls' }
    | { readonly kind: 'max-rounds' }
    | { readonly kind: 'wait-not-alone' }
    | { readonly kind: 'done-not-alone' }
    | { readonly kind: 'done-invalid' }
    | { readonly kind: 'wait-missing' }
    | { readonly kind: 'missing-review-done' }
    | { readonly kind: 'tool-batch-failed'; readonly message: string }
    | { readonly kind: 'failed'; readonly message: string | undefined }
  const settle = (reason: SettleReason): void => {
    switch (reason.kind) {
      case 'abort': status = 'aborted'; error = 'review aborted'; return
      case 'deadline': status = 'timeout'; partialReason = 'review-timeout'; error = 'review deadline exceeded'; return
      case 'round-deadline': status = 'partial'; partialReason = 'review round deadline exceeded'; return
      case 'budget-exhausted': status = 'partial'; partialReason = 'review budget exhausted before the next round'; return
      case 'stream-aborted': status = 'aborted'; error = 'model stream aborted'; return
      case 'lock-wait-exhausted': status = 'partial'; partialReason = 'lock-wait-exhausted'; return
      case 'max-tool-calls': status = 'partial'; partialReason = 'max tool calls reached before review_done'; return
      case 'max-rounds': hitRoundLimit = true; status = 'partial'; partialReason = 'max review rounds reached before review_done'; return
      case 'wait-not-alone': status = 'partial'; partialReason = 'review_wait must be the only tool call in its batch'; return
      case 'done-not-alone': status = 'partial'; partialReason = 'review_done must be the only tool call in its batch'; return
      case 'done-invalid': status = 'partial'; partialReason = 'review_done report is invalid'; return
      case 'wait-missing': status = 'failed'; error = 'review_wait call missing'; return
      case 'missing-review-done': partialReason = 'missing review_done'; return
      case 'tool-batch-failed': partialReason = 'tool batch failed after committed outcomes: ' + reason.message; return
      case 'failed': status = 'failed'; error = reason.message; return
      default: { const unreachable: never = reason; void unreachable; return }
    }
  }


  const finish = (): ReviewExecutionResult => {
    let outcome: ReviewOutcomeStatus
    if (status !== undefined) outcome = status
    else if (done) outcome = 'completed'
    else {
      outcome = 'partial'
      if (partialReason === undefined) settle({ kind: 'missing-review-done' })
    }
    if (partialReason !== undefined && outcome === 'completed') outcome = 'partial'
    const first = trace[0]
    return {
      status: outcome,
      finalText,
      actions,
      ...usageObserved ? { usage } : {},
      requests,
      toolCalls,
      waitCount,
      done,
      hitRoundLimit,
      ...report === undefined ? {} : { report },
      ...partialReason === undefined ? {} : { partialReason },
      ...error === undefined ? {} : { error },
      trace,
      cacheMiss: first !== undefined && first.inputTokens > 0 && first.cacheReadTokens === 0,
    }
  }

  try {
    for (let round = 1; round <= maxRounds; round += 1) {
      if (signal.aborted) {
        settle({ kind: 'abort' })
        break
      }
      const roundStartedAt = Date.now()
      let roundBudget = REVIEW_ROUND_DEADLINE_MS
      if (input.deadlineAt !== undefined) {
        const remaining = input.deadlineAt - roundStartedAt
        if (remaining <= 0) {
          settle({ kind: 'deadline' })
          break
        }
        if (remaining < REVIEW_MIN_ROUND_BUDGET_MS) {
          // Starting a round with less than this cannot finish a model request;
          // the spent ledger stays and the run is partial, not completed.
          settle({ kind: 'budget-exhausted' })
          break
        }
        roundBudget = Math.min(roundBudget, remaining)
      }
      let firstTokenMs: number | undefined
      let roundTimedOut = false
      let roundUsage: ReviewUsage = {}
      let roundOutcome: ReviewRoundTrace['outcome'] = 'ok'
      const roundTrace: { -readonly [K in keyof ReviewRoundTrace]: ReviewRoundTrace[K] } = {
        round,
        durationMs: 0,
        toolWaitMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outcome: 'ok',
      }
      const roundController = new AbortController()
      const relayAbort = (): void => { roundController.abort() }
      signal.addEventListener('abort', relayAbort, { once: true })
      const roundTimer = setTimeout(() => { roundTimedOut = true; roundController.abort() }, Math.max(1, roundBudget))
      const assembler = new BlockAssembler()
      requests += 1
      const cancellation = (): SettleReason | undefined => {
        if (signal.aborted) return { kind: 'abort' }
        if (!roundTimedOut) return undefined
        if (input.deadlineAt !== undefined && Date.now() >= input.deadlineAt) return { kind: 'deadline' }
        return { kind: 'round-deadline' }
      }
      const applyCancellation = (): boolean => {
        const reason = cancellation()
        if (reason === undefined) return false
        settle(reason)
        return true
      }
      try {
        const stream = llm.stream({
          provider: boundary.header.config.provider,
          model: boundary.header.config.model,
          sessionId: boundary.sessionId,
          ...(boundary.header.config.reasoningEffort === undefined ? {} : { reasoningEffort: boundary.header.config.reasoningEffort }),
          ...(boundary.header.config.temperature === undefined ? {} : { temperature: boundary.header.config.temperature }),
          ...(boundary.header.config.maxTokens === undefined ? {} : { maxTokens: boundary.header.config.maxTokens }),
          ...(boundary.header.config.stop === undefined ? {} : { stop: boundary.header.config.stop }),
          messages: [...messages],
          tools: [...request.tools] as ToolSchema[],
          toolHistory: request.toolHistory,
          signal: roundController.signal,
        })
        for await (const chunk of stream) {
          if (firstTokenMs === undefined) firstTokenMs = Date.now() - roundStartedAt
          assembler.push(chunk)
          if (chunk.type === 'usage') {
            usageObserved = true
            roundUsage = addUsage(roundUsage, chunk.usage)
          }
        }
        if (applyCancellation()) {
          roundOutcome = roundOutcomeFor(status)
        } else if (assembler.finish.kind === 'error') {
          roundOutcome = 'error'
          settle({ kind: 'failed', message: finishFailureMessage({ type: 'finish', reason: assembler.finish }) })
        } else if (assembler.finish.kind === 'aborted') {
          roundOutcome = 'aborted'
          settle({ kind: 'stream-aborted' })
        }
      } catch (caught) {
        if (!applyCancellation()) settle({ kind: 'failed', message: caught instanceof Error ? caught.message : String(caught) })
        roundOutcome = roundOutcomeFor(status)
      } finally {
        clearTimeout(roundTimer)
        signal.removeEventListener('abort', relayAbort)
        roundTrace.durationMs = Date.now() - roundStartedAt
        roundTrace.firstTokenMs = firstTokenMs
        roundTrace.inputTokens = roundUsage.inputTokens ?? 0
        roundTrace.outputTokens = roundUsage.outputTokens ?? 0
        roundTrace.cacheReadTokens = roundUsage.cacheReadTokens ?? 0
        roundTrace.cacheWriteTokens = roundUsage.cacheWriteTokens ?? 0
        roundTrace.outcome = roundOutcome
        roundTrace.toolWaitMs = 0
        usage = addUsage(usage, roundUsage)
        if (trace.length < REVIEW_TRACE_LIMIT) trace.push(roundTrace)
      }
      if (status !== undefined) break

      const assistant = assembler.message({ provider: boundary.header.config.provider, model: boundary.header.config.model })
      const text = assistant.content.filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
        .map(block => block.text).join('')
      if (text !== '') finalText = text
      const calls = assistant.content.filter((block): block is ToolCallBlock => block.type === 'tool-call')
      if (calls.length === 0) break
      const waitCalls = input.channel?.mode === 'ptc' ? [] : calls.filter(call => call.name === REVIEW_WAIT_TOOL_NAME)
      if (waitCalls.length > 0) {
        if (calls.length !== 1) { settle({ kind: 'wait-not-alone' }); break }
        toolCalls += 1
        waitCount += 1
        const waitCall = waitCalls[0]
        if (waitCall === undefined) { settle({ kind: 'wait-missing' }); break }
        const parsed = parseWaitRequest(waitCall.arguments)
        let released = true
        const waitStartedAt = Date.now()
        try {
          released = parsed.resource !== undefined && input.writeLocks !== undefined
            ? await input.writeLocks.wait(parsed.resource, parsed.timeoutMs, roundController.signal)
            : (await waitForReview(parsed.timeoutMs, roundController.signal), true)
        } catch (waitError) {
          if (!applyCancellation()) settle({ kind: 'failed', message: waitError instanceof Error ? waitError.message : String(waitError) })
          roundTrace.outcome = roundOutcomeFor(status)
          break
        } finally {
          roundTrace.toolWaitMs = Date.now() - waitStartedAt
        }
        actions.push({ type: 'tool', action: REVIEW_WAIT_TOOL_NAME, target: parsed.resource ?? 'resource', status: released ? 'ok' : 'error' })
        messages.push(assistant)
        messages.push(createToolResultMessage({ callId: waitCall.id, content: [{ type: 'text', text: released ? 'review_wait released' : 'review_wait timed out' }], isError: !released }))
        if (!released) { settle({ kind: 'lock-wait-exhausted' }); roundTrace.outcome = roundOutcomeFor(status); break }
        if (toolCalls >= maxToolCalls) { settle({ kind: 'max-tool-calls' }); break }
        continue
      }
      const doneCalls = input.channel?.mode === 'ptc' ? [] : calls.filter(call => call.name === REVIEW_DONE_TOOL_NAME)
      if (doneCalls.length > 0) {
        toolCalls += calls.length
        if (calls.length !== 1) { settle({ kind: 'done-not-alone' }); break }
        const parsed = parseReviewReport(doneCalls[0]!.arguments)
        if (parsed === undefined) { settle({ kind: 'done-invalid' }); break }
        report = parsed
        done = true
        actions.push({ type: 'tool', action: REVIEW_DONE_TOOL_NAME, target: 'review', status: 'ok' })
        break
      }
      messages.push(assistant)
      const allowedNames = input.channel === undefined ? toolAllow : new Set(input.channel.visibleTools.map(tool => tool.name))
      const allowedCalls = calls.filter(call => allowedNames.has(call.name))
      const releases: (() => void)[] = []
      const held = new Set<string>()
      const busy = new Map<string, string>()
      const runnable: ToolCallBlock[] = []
      for (const call of allowedCalls) {
        const resource = reviewWriteResource(call)
        if (resource === undefined || input.writeLocks === undefined) { runnable.push(call); continue }
        if (held.has(resource)) { runnable.push(call); continue }
        const release = input.writeLocks.tryAcquire(resource, input.owner ?? 'review')
        if (release === undefined) { busy.set(call.id, resource); continue }
        held.add(resource)
        releases.push(release)
        runnable.push(call)
      }
      const toolStartedAt = Date.now()
      let batch: { results: readonly ReviewToolOutcome[] }
      let toolBatchFailure: string | undefined
      try {
        if (runnable.length === 0) batch = { results: [] }
        else if (input.channel === undefined) {
          batch = await tools.execute({
            calls: runnable,
            signal: roundController.signal,
            ...(input.executionAgent === undefined ? {} : { agent: input.executionAgent }),
          })
        } else batch = await input.channel.execute(runnable, roundController.signal)
      } catch (toolError) {
        // The platform drains committed outcomes into ToolBatchExecutionError
        // before throwing. Dropping `partial` made the ledger omit writes the
        // model already performed (P2-11). Record them, then fail this batch.
        const partial = partialToolResults(toolError)
        if (partial !== undefined) {
          batch = { results: partial }
          toolBatchFailure = toolError instanceof Error ? toolError.message : String(toolError)
          if (!applyCancellation()) settle({ kind: 'failed', message: toolBatchFailure })
        } else {
          if (!applyCancellation()) settle({ kind: 'failed', message: toolError instanceof Error ? toolError.message : String(toolError) })
          roundTrace.outcome = roundOutcomeFor(status)
          break
        }
      } finally {
        roundTrace.toolWaitMs = Date.now() - toolStartedAt
        for (const release of releases) release()
      }
      const channelCompletion = toolBatchFailure === undefined ? input.channel?.completion?.() : undefined
      if (channelCompletion?.done === true && channelCompletion.report !== undefined) {
        report = channelCompletion.report
        done = true
        toolCalls += calls.length
        if (channelCompletion.waitCount !== undefined) waitCount = channelCompletion.waitCount
        actions.push({ type: 'tool', action: REVIEW_DONE_TOOL_NAME, target: 'review', status: 'ok' })
        break
      }
      const byCall = new Map(batch.results.map(item => [item.callId, item]))
      const allowedLabel = [...allowedNames].sort().join(', ')
      for (const call of calls) {
        const item = byCall.get(call.id)
        const busyResource = busy.get(call.id)
        if (busyResource !== undefined) {
          actions.push(reviewActionOf({ name: call.name, args: call.arguments, status: 'error', errorKind: 'busy' }))
          messages.push(createToolResultMessage({
            callId: call.id,
            content: [{ type: 'text', text: 'resource-busy: ' + busyResource + '; call review_wait, then re-read the target and retry' }] as ContentBlock[],
            isError: true,
          }))
          continue
        }
        if (item === undefined) {
          if (allowedNames.has(call.name)) throw new Error('review tool result has no matching call')
          actions.push(reviewActionOf({ name: call.name, args: call.arguments, status: 'error' }))
          messages.push(createToolResultMessage({
            callId: call.id,
            content: [{ type: 'text', text: `review tool not allowed: ${call.name}; PTC is unavailable in auxiliary review. Use these parent-visible tools directly: ${allowedLabel}` }] as ContentBlock[],
            isError: true,
          }))
          continue
        }
        const errorText = item.result.isError ? item.result.content.map(block => block.type === 'text' ? block.text : '').join('\n') : ''
        const errorKind = item.result.isError ? skillErrorKind(errorText) : undefined
        actions.push(reviewActionOf({
          name: call.name,
          args: call.arguments,
          status: item.result.isError ? 'error' : item.result.content.some(block => block.type === 'text' && /staged id:|已暂存|pending_id/.test(block.text)) ? 'staged' : 'ok',
          ...(errorKind === undefined ? {} : { errorKind }),
        }))
        if (call.name === 'skill' && item.result.isError !== true) {
          try {
            const parsed: unknown = JSON.parse(call.arguments)
            if (parsed !== null && typeof parsed === 'object' && typeof (parsed as { name?: unknown }).name === 'string') {
              recordReviewRead((parsed as { name: string }).name)
            }
          } catch {
            // Malformed args are the tool's problem; no read evidence is inferred.
          }
        }
        messages.push(createToolResultMessage({
          callId: item.callId,
          content: item.result.content,
          isError: item.result.isError,
        }))
      }
      toolCalls += calls.length
      if (toolBatchFailure !== undefined) {
        settle({ kind: 'tool-batch-failed', message: toolBatchFailure })
        roundTrace.outcome = roundOutcomeFor(status)
        break
      }
      if (toolCalls >= maxToolCalls) { settle({ kind: 'max-tool-calls' }); break }
      if (round === maxRounds) { settle({ kind: 'max-rounds' }); break }
    }
  } catch (caught) {
    // An unexpected executor failure still returns the accumulated ledger.
    settle({ kind: 'failed', message: caught instanceof Error ? caught.message : String(caught) })
  }

  return finish()
}

/**
 * Read the committed outcomes the platform attaches to a failed tool batch.
 * Structural by design: review does not depend on the tools package, and a
 * forged/foreign error is treated as having no partial results.
 */
function partialToolResults(error: unknown): readonly ReviewToolOutcome[] | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const value = error as { name?: unknown; partial?: unknown }
  if (value.name !== 'ToolBatchExecutionError') return undefined
  const partial = value.partial as { results?: unknown } | null | undefined
  return Array.isArray(partial?.results) ? partial.results as readonly ReviewToolOutcome[] : undefined
}

/** Classify a PTC nested dispatch into the same action ledger as a native call. */
export function ptcNestedAction(name: unknown, args: unknown, isError: unknown): ReviewAction | undefined {
  if (name !== 'skill_manage' && name !== 'memory') return undefined
  return reviewActionOf({ name, args, status: isError === true ? 'error' : 'ok' })
}

/** Classify a skill-write tool error without importing the write service's enum. */
function skillErrorKind(text: string): 'stale' | 'busy' | 'unobserved' | 'ambiguous' | 'not-found' | undefined {
  if (/SKILL_STALE_VERSION/.test(text)) return 'stale'
  if (/SKILL_RESOURCE_BUSY|resource-busy/.test(text)) return 'busy'
  if (/SKILL_NOT_OBSERVED/.test(text)) return 'unobserved'
  if (/SKILL_AMBIGUOUS_EDIT/.test(text)) return 'ambiguous'
  if (/SKILL_NOT_FOUND/.test(text)) return 'not-found'
  return undefined
}
