/** Typed error/warning model for the kernel (22 + 24). Messages are diagnostics; codes are API. */

export const ERROR_CODES = [
  'HOME_NOT_MIGRATED',
  'MIGRATION_REQUIRED',
  'MIGRATION_STAGING_INVALID',
  'HOME_DB_FOREIGN',
  'HOME_DB_CORRUPT',
  'HOME_SCHEMA_NEWER',
  'HOME_SCHEMA_MIGRATION_FAILED',
  'HOME_ROOT_UNRESOLVED',
  'HOME_ALREADY_OPEN',
  'HOME_CLOSED',
  'HOME_BUSY',
  'HOME_LOCK_FAILED',
  'HOME_DIRTY_UNRESOLVED',
  'HOME_DIRTY_CORRUPT',
  'NESTED_TX',
  'READ_TX_ACTIVE',
  'PLAN_INVALID',
  'PLAN_TOO_LARGE',
  'PLAN_HANDLER_MISSING',
  'PLAN_NOT_APPLICABLE',
  'PLAN_KIND_DISABLED',
  'PATH_INVALID',
  'PATH_OUTSIDE_HOME',
  'EXTERNAL_UNRESOLVED',
  'STALE',
  'READ_REQUIRED',
  'PROTECTED',
  'THREAT_BLOCKED',
  'BUDGET_EXCEEDED',
  'CONTENT_HASH_MISMATCH',
  'CONTENT_MISSING',
  'PROPOSAL_NOT_FOUND',
  'PROPOSAL_NOT_PENDING',
  'PROPOSAL_STALE',
  'PROPOSAL_EXPIRED',
  'APPROVAL_REQUIRED',
  'RUN_ACTIVE',
  'RUN_NOT_FOUND',
  'RUN_NOT_OWNER',
  'RUN_NOT_ACTIVE',
  'RUN_EXPIRED',
  'TX_NOT_FOUND',
  'UNDO_UNAVAILABLE',
  'EVENT_INVALID',
  'STATE_KIND_UNKNOWN',
  'META_TOO_LARGE',
  'BACKUP_DIRTY',
  'PLAN_KIND_UNKNOWN',
  // G1b domain codes (28 §1.3; old-code mapping lives in domain/policy/errors.ts)
  'SKILL_NOT_FOUND',
  'SKILL_ALREADY_EXISTS',
  'SKILL_NAME_MISMATCH',
  'SKILL_EDIT_NOT_FOUND',
  'SKILL_AMBIGUOUS_EDIT',
  'SKILL_INVALID',
  'SKILL_CONFIRM_DECLINED',
  'SKILL_CONFIRM_TIMED_OUT',
  'EXTRACT_OWNER_GAP',
  'EXTRACT_TARGET_MISSING',
  'EXTRACT_EXTERNAL_UNSAFE',
  'SUPPORT_CHANGED',
  'ARCHIVE_MISSING',
  'MEMORY_DRIFT',
  'MEMORY_OVERSIZE',
  'MEMORY_LIMIT',
  'MEMORY_NOTE_TOO_LONG',
  'MEMORY_UNAVAILABLE',
  'MEMORY_PROVIDER_UNAVAILABLE',
  'FEEDBACK_UNAVAILABLE',
  // G3 merge target policy / target-only preservation (17 DCR-OR-3; 28 §6.4 merge)
  'TARGET_MISSING',
  'TARGET_TAKEN',
  'TARGET_NOT_MANAGED',
  'TARGET_PROTECTED',
  'TARGET_PROTECTION_UNKNOWN',
  'TARGET_CONTENT_LOST',
  'UNKNOWN_ACTION',
  'SEARCH_QUERY_TOO_LONG',
  'CONFIG_INVALID',
  'NOOP',
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

export class EvolutionError extends Error {
  readonly code: ErrorCode
  readonly params: Record<string, unknown>
  override readonly name = 'EvolutionError'

  constructor(code: ErrorCode, params: Record<string, unknown> = {}, message?: string) {
    super(message ?? code)
    this.code = code
    this.params = params
  }

  toJSON(): { code: ErrorCode; params: Record<string, unknown> } {
    return { code: this.code, params: this.params }
  }
}

export function isEvolutionError(value: unknown): value is EvolutionError {
  return value instanceof EvolutionError
}

/** Convert any thrown value into an EvolutionError without losing the primary cause. */
export function asEvolutionError(value: unknown, fallback: ErrorCode = 'HOME_LOCK_FAILED'): EvolutionError {
  if (value instanceof EvolutionError) return value
  const message = value instanceof Error ? value.message : String(value)
  return new EvolutionError(fallback, { cause: message }, message)
}

export const WARNING_CODES = [
  'LOCK_RELEASE_FAILED',
  'MATERIALIZE_PENDING',
  'MATERIALIZE_CONFLICT',
  'EXTERNAL_SKIPPED',
  'SYNC_BUSY',
  'EXTERNAL_ISSUES',
  'REBUILD_LEFT_UNKNOWN',
  'BACKUP_VERIFY_WARN',
  'MIGRATION_RESIDUE',
  'CONFIRM_UNAVAILABLE',
] as const

export type WarningCode = (typeof WARNING_CODES)[number]

export interface Warning {
  code: WarningCode
  params?: Record<string, unknown>
  message?: string
}

export function warning(code: WarningCode, params?: Record<string, unknown>, message?: string): Warning {
  return { code, ...(params ? { params } : {}), ...(message ? { message } : {}) }
}
