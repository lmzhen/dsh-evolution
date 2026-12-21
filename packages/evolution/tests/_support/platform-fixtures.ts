/**
 * WP0 — real platform-shaped contract fixtures (no production imports).
 *
 * Source of truth (DSH 0.3.0-rc.4):
 *   overlay/packages/llm/llm/src/types.ts:163-172,496-508
 *   overlay/packages/core/tools/src/contracts.ts:376-380,446-466
 *   overlay/packages/subagent/subagent/src/types.ts:213-249
 *   overlay/packages/core/agent/src/runtime-types.ts:318-337
 *   client config form: ConfigForm.mutate(ops, expectedRevision?): Promise<boolean>
 *
 * These factories deliberately return the REAL shapes. In particular:
 * `finish.reason` is a discriminated object ({kind:'stop'}), NEVER a string;
 * tool failure codes live at `error.info.code`; SubagentResult always carries
 * `stopReason`; ConfigForm.mutate resolves to a boolean.
 */

export type FinishKind = 'stop' | 'tool-calls' | 'max-tokens' | 'aborted' | 'error'

export interface LlmFailure {
  readonly message: string
  readonly code: string
  readonly status?: number
  readonly providerRetryAfterMs?: number
  readonly requestId?: string
}

export type FinishReason =
  | { readonly kind: 'stop' }
  | { readonly kind: 'tool-calls' }
  | { readonly kind: 'max-tokens' }
  | { readonly kind: 'aborted'; readonly failure: LlmFailure }
  | { readonly kind: 'error'; readonly failure: LlmFailure }

export interface TokenUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly totalTokens?: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
  readonly reasoningTokens?: number
}

export interface TextBlock { readonly type: 'text'; readonly text: string }

export type StreamChunk =
  | { readonly type: 'block-start'; readonly index: number; readonly blockType: 'text' | 'reasoning' | 'tool-call' }
  | { readonly type: 'text-delta'; readonly index: number; readonly text: string }
  | { readonly type: 'tool-call-delta'; readonly index: number; readonly id: string; readonly name?: string; readonly argumentsDelta: string }
  | { readonly type: 'block-end'; readonly index: number; readonly block: TextBlock }
  | { readonly type: 'usage'; readonly usage: TokenUsage }
  | { readonly type: 'finish'; readonly reason: FinishReason }

export const FINISH_KINDS: readonly FinishKind[] = ['stop', 'tool-calls', 'max-tokens', 'aborted', 'error']

/** Construct the real platform FinishReason object, not a string. */
export function finishReason(kind: FinishKind, failure?: LlmFailure): FinishReason {
  if (kind === 'aborted' || kind === 'error') {
    if (failure === undefined) throw new TypeError(`finishReason(${kind}) requires a LlmFailure`)
    return { kind, failure }
  }
  return { kind } as FinishReason
}

export function llmFailure(overrides: Partial<LlmFailure> = {}): LlmFailure {
  return { message: 'mock provider failure', code: 'PROVIDER_ERROR', status: 500, ...overrides }
}

export function usageChunk(usage: Partial<TokenUsage> = {}): StreamChunk {
  return {
    type: 'usage',
    usage: { inputTokens: 120, outputTokens: 24, totalTokens: 144, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, ...usage },
  }
}

export function finishChunk(kind: FinishKind, failure?: LlmFailure): StreamChunk {
  return { type: 'finish', reason: finishReason(kind, failure) }
}

/** A complete real-shaped plain text stream: block-start, text-delta, block-end, usage, finish. */
export function textStream(text: string, options: { finish?: FinishKind; failure?: LlmFailure; usage?: Partial<TokenUsage> } = {}): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    usageChunk(options.usage),
    finishChunk(options.finish ?? 'stop', options.failure),
  ]
}

/** A complete real-shaped single tool-call stream; arguments are emitted in raw JSON-string deltas. */
export function toolCallStream(id: string, name: string, argumentsJson: string, options: { text?: string; usage?: Partial<TokenUsage> } = {}): StreamChunk[] {
  const chunks: StreamChunk[] = []
  if (options.text !== undefined && options.text !== '') chunks.push({ type: 'text-delta', index: 0, text: options.text })
  chunks.push(
    { type: 'tool-call-delta', index: 1, id, name, argumentsDelta: argumentsJson },
    usageChunk(options.usage),
    finishChunk('tool-calls'),
  )
  return chunks
}

export interface ToolFailureInfo { readonly name: string; readonly code: string; readonly reason?: string }
export interface ToolExecutionFailure {
  readonly isError: true
  readonly error: { readonly message: string; readonly info?: ToolFailureInfo }
  readonly content: readonly TextBlock[]
}

/** Platform ToolExecutionFailure: routing code is under error.info.code, never error.code. */
export function toolFailureResult(code: string, message = 'tool failed', infoName = 'ToolError', reason?: string): ToolExecutionFailure {
  return {
    isError: true,
    error: { message, info: { name: infoName, code, ...(reason === undefined ? {} : { reason }) } },
    content: [{ type: 'text', text: message }],
  }
}

export type SubagentStopReason = 'completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal'
export const SUBAGENT_STOP_REASONS: readonly SubagentStopReason[] = ['completed', 'aborted', 'error', 'max-tokens', 'refusal']

export interface SubagentResultFixture {
  readonly output: readonly TextBlock[]
  readonly structured?: unknown
  readonly diagnostic?: string
  readonly stopReason: SubagentStopReason
}

/** Platform SubagentResult: stopReason is mandatory and non-completed output may be partial. */
export function subagentResult(stopReason: SubagentStopReason, options: { output?: readonly TextBlock[]; structured?: unknown; diagnostic?: string } = {}): SubagentResultFixture {
  return {
    output: options.output ?? [{ type: 'text', text: JSON.stringify(options.structured ?? { content: 'fixture' }) }],
    ...(options.structured === undefined ? {} : { structured: options.structured }),
    ...(options.diagnostic === undefined ? {} : { diagnostic: options.diagnostic }),
    stopReason,
  }
}

export type InboxEventKind = 'inserted' | 'claimed' | 'discarded'
export const INBOX_EVENT_KINDS: readonly InboxEventKind[] = ['inserted', 'claimed', 'discarded']

/** Shape-only inbox event fixture (real events also carry agent/message/turn objects; tests that need those use WP7 fixtures). */
export function inboxEvent(kind: InboxEventKind, messageId = 'msg-fixture', turn = 1): { type: `agent/inbox/${InboxEventKind}`; messageId: string; turn?: number } {
  return { type: `agent/inbox/${kind}`, messageId, ...(kind === 'claimed' ? { turn } : {}) }
}

/** Real ConfigForm.mutate contract: boolean true = applied, false = rejected/conflict. */
export function configFormMutateResult(accepted: boolean): Promise<boolean> {
  return Promise.resolve(accepted)
}

export const CONFIG_FORM_MUTATE_RETURN = 'Promise<boolean>' as const
