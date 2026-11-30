/**
 * Typed failures and read states for the refactor kernel.
 *
 * Failures never collapse into "empty" or "legacy": readers can distinguish
 * not-initialized, retryable-unavailable and corrupt; writers fail closed.
 */

export type ErrorCode =
  | 'store-not-initialized'
  | 'store-conflict'
  | 'store-corrupt'
  | 'store-unavailable'
  | 'store-invalid-value'
  | 'store-invalid-domain'
  | 'store-unknown-commit'
  | 'store-unknown-object'
  | 'store-closed'

export type FailureKind = 'user' | 'conflict' | 'unavailable' | 'corrupt' | 'bug'

export interface Failure {
  readonly code: ErrorCode
  readonly kind: FailureKind
  readonly retryable: boolean
  readonly message: string
  readonly context?: Readonly<Record<string, string | number | boolean>> | undefined
}

export class StoreFailure extends Error implements Failure {
  readonly code: ErrorCode
  readonly kind: FailureKind
  readonly retryable: boolean
  readonly context: Readonly<Record<string, string | number | boolean>> | undefined

  constructor(
    code: ErrorCode,
    kind: FailureKind,
    message: string,
    options: {
      readonly retryable?: boolean
      readonly context?: Readonly<Record<string, string | number | boolean>> | undefined
      readonly cause?: unknown
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'StoreFailure'
    this.code = code
    this.kind = kind
    this.retryable = options.retryable ?? kind === 'unavailable'
    this.context = options.context
  }
}

export class StoreConflictError extends StoreFailure {
  constructor(message: string, context?: Readonly<Record<string, string | number | boolean>>) {
    super('store-conflict', 'conflict', message, { retryable: true, context })
    this.name = 'StoreConflictError'
  }
}

export class StoreCorruptError extends StoreFailure {
  constructor(message: string, context?: Readonly<Record<string, string | number | boolean>>) {
    super('store-corrupt', 'corrupt', message, { retryable: false, context })
    this.name = 'StoreCorruptError'
  }
}

export class StoreNotInitializedError extends StoreFailure {
  constructor(message = 'store has no published head') {
    super('store-not-initialized', 'unavailable', message, { retryable: true })
    this.name = 'StoreNotInitializedError'
  }
}

export class StoreUnavailableError extends StoreFailure {
  constructor(message: string, cause?: unknown) {
    super('store-unavailable', 'unavailable', message, { retryable: true, cause })
    this.name = 'StoreUnavailableError'
  }
}

export type ReadState<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'not-initialized' }
  | { readonly kind: 'unavailable'; readonly failure: Failure }
  | { readonly kind: 'corrupt'; readonly failure: Failure }

export function readStateFrom<T>(read: () => T): ReadState<T> {
  try {
    return { kind: 'ok', value: read() }
  } catch (error) {
    if (error instanceof StoreNotInitializedError) return { kind: 'not-initialized' }
    if (error instanceof StoreCorruptError) return { kind: 'corrupt', failure: error }
    if (error instanceof StoreFailure) return { kind: 'unavailable', failure: error }
    throw error
  }
}
