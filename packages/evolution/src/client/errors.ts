/**
 * Client failure model + localization. A failure is classified once (transport/auth/not-found/
 * server/refused code) and rendered from `code` + `params`; free text from the host is only a
 * secondary detail line, never the primary sentence (UI-11). Every domain error code maps to a
 * category so no code can render as an untranslated string; unknown codes fall back to a generic
 * sentence plus the code.
 */
import type { ErrorCode } from '../shared/errors.ts'
import { hasMessage, translate, type Lang } from './i18n/index.ts'

/** How a failed request is classified before localization. */
export type FailureKind = 'network' | 'timeout' | 'unauthorized' | 'forbidden' | 'notFound' | 'unavailable' | 'server' | 'protocol' | 'refused'

export interface Failure {
  readonly kind: FailureKind
  /** Error code from the shared contract (`ContractErrorCode` or an extra merge code such as `SESSION_REQUIRED`). */
  readonly code?: string
  readonly params?: Readonly<Record<string, unknown>>
  /** HTTP status, or 0 for a transport failure. */
  readonly status?: number
  /** Optional host hint; shown as a secondary detail line, never as the main sentence. */
  readonly message?: string
}

/** Outcome of one transport call; the store and the views only ever see this shape. */
export type Result<T> = { readonly ok: true; readonly data: T; readonly rev?: number } | { readonly ok: false; readonly failure: Failure }

export type ErrorCategory = 'busy' | 'notFound' | 'invalid' | 'protected' | 'stale' | 'unavailable' | 'storage' | 'cancelled' | 'unknown'

/** Exhaustive category map for every domain error code (checked by the client test against `ERROR_CODES`). */
export const ERROR_CATEGORY: Readonly<Record<ErrorCode, ErrorCategory>> = {
  HOME_NOT_MIGRATED: 'storage',
  MIGRATION_REQUIRED: 'storage',
  MIGRATION_STAGING_INVALID: 'storage',
  HOME_DB_FOREIGN: 'storage',
  HOME_DB_CORRUPT: 'storage',
  HOME_SCHEMA_NEWER: 'storage',
  HOME_SCHEMA_MIGRATION_FAILED: 'storage',
  HOME_ROOT_UNRESOLVED: 'storage',
  HOME_ALREADY_OPEN: 'busy',
  HOME_CLOSED: 'storage',
  HOME_BUSY: 'busy',
  HOME_LOCK_FAILED: 'storage',
  HOME_DIRTY_UNRESOLVED: 'storage',
  HOME_DIRTY_CORRUPT: 'storage',
  NESTED_TX: 'busy',
  READ_TX_ACTIVE: 'busy',
  PLAN_INVALID: 'invalid',
  PLAN_TOO_LARGE: 'invalid',
  PLAN_HANDLER_MISSING: 'unavailable',
  PLAN_NOT_APPLICABLE: 'stale',
  PLAN_KIND_DISABLED: 'unavailable',
  PATH_INVALID: 'invalid',
  PATH_OUTSIDE_HOME: 'invalid',
  EXTERNAL_UNRESOLVED: 'invalid',
  STALE: 'stale',
  READ_REQUIRED: 'invalid',
  PROTECTED: 'protected',
  THREAT_BLOCKED: 'protected',
  BUDGET_EXCEEDED: 'invalid',
  CONTENT_HASH_MISMATCH: 'storage',
  CONTENT_MISSING: 'storage',
  PROPOSAL_NOT_FOUND: 'notFound',
  PROPOSAL_NOT_PENDING: 'stale',
  PROPOSAL_STALE: 'stale',
  PROPOSAL_EXPIRED: 'stale',
  APPROVAL_REQUIRED: 'stale',
  RUN_ACTIVE: 'busy',
  RUN_NOT_FOUND: 'notFound',
  RUN_NOT_OWNER: 'busy',
  RUN_NOT_ACTIVE: 'stale',
  RUN_EXPIRED: 'stale',
  TX_NOT_FOUND: 'notFound',
  UNDO_UNAVAILABLE: 'stale',
  EVENT_INVALID: 'invalid',
  STATE_KIND_UNKNOWN: 'invalid',
  META_TOO_LARGE: 'invalid',
  BACKUP_DIRTY: 'storage',
  PLAN_KIND_UNKNOWN: 'invalid',
  SKILL_NOT_FOUND: 'notFound',
  SKILL_ALREADY_EXISTS: 'invalid',
  SKILL_NAME_MISMATCH: 'invalid',
  SKILL_EDIT_NOT_FOUND: 'notFound',
  SKILL_AMBIGUOUS_EDIT: 'invalid',
  SKILL_INVALID: 'invalid',
  SKILL_CONFIRM_DECLINED: 'cancelled',
  SKILL_CONFIRM_TIMED_OUT: 'cancelled',
  EXTRACT_OWNER_GAP: 'invalid',
  EXTRACT_TARGET_MISSING: 'invalid',
  EXTRACT_EXTERNAL_UNSAFE: 'invalid',
  SUPPORT_CHANGED: 'stale',
  ARCHIVE_MISSING: 'notFound',
  MEMORY_DRIFT: 'stale',
  MEMORY_OVERSIZE: 'invalid',
  MEMORY_LIMIT: 'invalid',
  MEMORY_NOTE_TOO_LONG: 'invalid',
  MEMORY_UNAVAILABLE: 'unavailable',
  MEMORY_PROVIDER_UNAVAILABLE: 'unavailable',
  FEEDBACK_UNAVAILABLE: 'unavailable',
  TARGET_MISSING: 'notFound',
  TARGET_TAKEN: 'stale',
  TARGET_NOT_MANAGED: 'protected',
  TARGET_PROTECTED: 'protected',
  TARGET_PROTECTION_UNKNOWN: 'protected',
  TARGET_CONTENT_LOST: 'protected',
  UNKNOWN_ACTION: 'invalid',
  SEARCH_QUERY_TOO_LONG: 'invalid',
  CONFIG_INVALID: 'invalid',
  NOOP: 'unknown',
}

/** Categories for API-level and client-only codes (not part of `ErrorCode`). */
const EXTRA_CATEGORY: Readonly<Record<string, ErrorCategory>> = {
  BAD_REQUEST: 'invalid',
  VALIDATION_FAILED: 'invalid',
  UNKNOWN_OP: 'unavailable',
  METHOD_NOT_ALLOWED: 'invalid',
  PAYLOAD_TOO_LARGE: 'invalid',
  SERVICE_UNAVAILABLE: 'unavailable',
  NOT_IMPLEMENTED: 'unavailable',
  NOT_SUPPORTED: 'unavailable',
  NOT_RESTAGEABLE: 'stale',
  UNKNOWN_GROUP: 'invalid',
  NO_LIVE_SESSION: 'unavailable',
  INTERNAL_ERROR: 'unknown',
  STALE_VERSION: 'stale',
  SESSION_REQUIRED: 'unavailable',
  TRANSPORT_UNAVAILABLE: 'unavailable',
  SESSION_MISSING: 'unavailable',
  NEEDS_LIVE_SESSION: 'unavailable',
  NOT_FOUND: 'notFound',
  FORBIDDEN: 'protected',
  UNAUTHORIZED: 'unavailable',
  UNSUPPORTED: 'unavailable',
  CONFIRM_REQUIRED: 'stale',
  CONFIRM_DECLINED: 'cancelled',
  MERGE_STATE_BLOCKED: 'storage',
  MERGE_BAD_QUERY: 'invalid',
  MERGE_BODY_NOT_FOUND: 'notFound',
  MERGE_BODY_UNREADABLE: 'storage',
  UNKNOWN: 'unknown',
}

/** The category for any code; unknown codes read as `unknown`. */
export function categoryOf(code: string | undefined): ErrorCategory {
  if (code === undefined) return 'unknown'
  if (Object.hasOwn(ERROR_CATEGORY, code)) return ERROR_CATEGORY[code as ErrorCode]
  return EXTRA_CATEGORY[code] ?? 'unknown'
}

/**
 * One sentence for a contract error code: specific copy when the catalog has `error.code.<code>`,
 * else the category sentence. Never returns a bare code.
 */
export function errorCodeText(lang: Lang, code: string | undefined, _params?: Readonly<Record<string, unknown>>): string {
  const key = code === undefined ? undefined : 'error.code.' + code
  if (key !== undefined && hasMessage(key)) return translate(lang, key)
  return translate(lang, 'error.cat.' + categoryOf(code))
}

/** Localized title + message + optional code/detail lines for one failure. */
export interface FailureText {
  readonly title: string
  readonly message: string
  readonly code?: string
  readonly detail?: string
}

/**
 * Render one failure in the reader's language.
 * @param lang - active language.
 * @param failure - classified failure.
 * @param mode - `load`: a read/refresh failed (`读取失败`); `action`: a button/command failed.
 */
export function describeFailure(lang: Lang, failure: Failure, mode: 'load' | 'action' = 'load'): FailureText {
  const title = translate(lang, mode === 'action' ? 'error.actionTitle' : 'error.title')
  const codeLine = failure.code !== undefined ? translate(lang, 'error.code', { code: failure.code }) : undefined
  const detail = failure.message !== undefined && failure.message !== '' ? translate(lang, 'error.detail', { detail: failure.message }) : undefined
  if (failure.kind === 'refused') {
    return { title, message: errorCodeText(lang, failure.code, failure.params), ...(codeLine === undefined ? {} : { code: codeLine }), ...(detail === undefined ? {} : { detail }) }
  }
  if (failure.kind === 'network') return { title, message: translate(lang, 'error.network') }
  if (failure.kind === 'timeout') return { title, message: translate(lang, 'error.timeout') }
  if (failure.kind === 'unauthorized') return { title, message: translate(lang, 'error.unauthorized') }
  if (failure.kind === 'forbidden') return { title, message: translate(lang, 'error.forbidden') }
  if (failure.kind === 'notFound') return { title, message: translate(lang, 'error.notFound') }
  if (failure.kind === 'unavailable') return { title, message: translate(lang, 'error.unavailable') }
  if (failure.kind === 'server') return { title, message: translate(lang, 'error.server', { status: failure.status ?? 0 }) }
  if (failure.kind === 'protocol') return { title, message: translate(lang, 'error.protocol') }
  return { title, message: translate(lang, 'error.unknown') }
}

/** True when the failure says the feature/service is not composed or not enabled (not a transient error). */
export function isUnavailable(failure: Failure): boolean {
  if (failure.kind === 'notFound' || failure.kind === 'unavailable') return true
  return failure.code === 'SERVICE_UNAVAILABLE' || failure.code === 'ROW_UNAVAILABLE' || failure.code === 'NOT_IMPLEMENTED' || failure.code === 'UNSUPPORTED' || failure.code === 'NOT_SUPPORTED' || failure.code === 'TRANSPORT_UNAVAILABLE'
}

/** True when the failure means "this item is gone / already handled" (a re-read is the useful action). */
export function isGone(failure: Failure): boolean {
  return failure.kind === 'notFound' || failure.code === 'PROPOSAL_NOT_FOUND' || failure.code === 'PROPOSAL_NOT_PENDING' || failure.code === 'SKILL_NOT_FOUND' || failure.code === 'NOT_FOUND'
}

/** A short localized one-line failure (used in notices and table rows). */
export function failureLine(lang: Lang, failure: Failure, mode: 'load' | 'action' = 'action'): string {
  const text = describeFailure(lang, failure, mode)
  return text.message === '' ? text.title : text.message
}
