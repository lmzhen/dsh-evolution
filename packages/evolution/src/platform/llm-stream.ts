/** One structural reader for real platform LLM streams (FinishReason is a discriminated object, not a string). */
export interface StreamChunkLike {
  readonly type?: string
  readonly text?: string
  readonly id?: string
  readonly name?: string
  readonly argumentsDelta?: string
  readonly index?: number
  readonly reason?: unknown
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number; readonly totalTokens?: number; readonly cacheReadTokens?: number; readonly cacheWriteTokens?: number }
}

export interface LlmStreamLike {
  stream(options: Record<string, unknown>): AsyncIterable<StreamChunkLike>
}

export interface StreamFailure {
  readonly kind: 'error' | 'aborted' | 'max-tokens'
  readonly message: string
  readonly code?: string
}

export class StreamResultError extends Error {
  readonly code?: string
  readonly finishKind: StreamFailure['kind']
  constructor(failure: StreamFailure, context: string) {
    super(`${context}: ${failure.kind}${failure.code === undefined ? '' : ` (${failure.code})`}: ${failure.message}`)
    this.name = 'StreamResultError'
    this.finishKind = failure.kind
    if (failure.code !== undefined) this.code = failure.code
  }
}

export function streamOf(value: unknown): LlmStreamLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const stream = (value as { stream?: unknown }).stream
  return typeof stream === 'function' ? value as LlmStreamLike : undefined
}

/** Only real object-shaped finish reasons are classified; stop/tool-calls/unknown extensions are not failures. */
export function finishFailure(reason: unknown): StreamFailure | null {
  if (typeof reason !== 'object' || reason === null) return null
  const record = reason as { kind?: unknown; failure?: { message?: unknown; code?: unknown } }
  const kind = record.kind
  if (kind === 'max-tokens') return { kind, message: 'model output reached the max-tokens limit before completion' }
  if (kind !== 'error' && kind !== 'aborted') return null
  const failure = record.failure
  const message = typeof failure?.message === 'string' && failure.message !== '' ? failure.message : `model finished with ${kind}`
  const code = typeof failure?.code === 'string' && failure.code !== '' ? failure.code : undefined
  return { kind, message, ...(code === undefined ? {} : { code }) }
}

export function assertStreamSuccess(reason: unknown, context: string): void {
  const failure = finishFailure(reason)
  if (failure !== null) throw new StreamResultError(failure, context)
}
