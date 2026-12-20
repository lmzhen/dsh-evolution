/** Map E2-only codes to the legacy surface without leaking them (one EvolutionError class). */
import { EvolutionError, ERROR_CODES, type ErrorCode } from '../shared/errors.ts'

export interface LegacyErrorContext {
  readonly entity?: 'proposal' | 'run' | 'commit' | 'skill' | 'path'
  readonly proposalState?: string
  readonly ttlExpired?: boolean
  readonly confirmOutcome?: 'cancelled' | 'timed-out'
}

const LEGACY_CODES = new Set<string>(ERROR_CODES)

function legacy(code: ErrorCode, params: Record<string, unknown>, message?: string): EvolutionError {
  return new EvolutionError(code, params, message)
}

export function toLegacyError(value: unknown, context: LegacyErrorContext = {}): EvolutionError {
  if (!(value instanceof EvolutionError)) {
    return legacy('PLAN_INVALID', { reason: 'internal-error' }, value instanceof Error ? value.message : String(value))
  }
  const code = value.code
  const params = value.params
  if (LEGACY_CODES.has(code)) return value
  switch (code) {
    case 'NOT_FOUND':
      if (context.entity === 'proposal') return legacy('PROPOSAL_NOT_FOUND', params, value.message)
      if (context.entity === 'run') return legacy('RUN_NOT_FOUND', params, value.message)
      if (context.entity === 'commit') return legacy('TX_NOT_FOUND', params, value.message)
      if (context.entity === 'skill') return legacy('SKILL_NOT_FOUND', params, value.message)
      return legacy('PLAN_INVALID', { ...params, reason: 'not-found' }, value.message)
    case 'INVALID_STATE':
      if (context.entity === 'proposal') {
        if (context.proposalState === 'stale') return legacy('PROPOSAL_STALE', params, value.message)
        if (context.proposalState === 'rejected' && context.ttlExpired === true) return legacy('PROPOSAL_EXPIRED', params, value.message)
        return legacy('PROPOSAL_NOT_PENDING', { ...params, status: context.proposalState ?? params.state }, value.message)
      }
      return legacy('PLAN_INVALID', { ...params, reason: 'invalid-state' }, value.message)
    case 'SUPERSEDED': return legacy('PROPOSAL_STALE', params, value.message)
    case 'EXPIRED': return legacy('PROPOSAL_EXPIRED', params, value.message)
    case 'BLOB_MISSING': return legacy('CONTENT_MISSING', params, value.message)
    case 'NOTHING_TO_UNDO': return legacy('UNDO_UNAVAILABLE', params, value.message)
    case 'INVALID_INPUT': return legacy('PLAN_INVALID', params, value.message)
    case 'PATH_EXISTS':
      return context.entity === 'skill' ? legacy('SKILL_ALREADY_EXISTS', params, value.message) : legacy('PLAN_INVALID', params, value.message)
    case 'CONFIRM_CANCELLED':
      return legacy(context.confirmOutcome === 'timed-out' ? 'SKILL_CONFIRM_TIMED_OUT' : 'SKILL_CONFIRM_DECLINED', params, value.message)
    case 'JOB_READ_ONLY': return legacy('PROTECTED', params, value.message)
    case 'ALREADY_ARCHIVED': return legacy('PLAN_INVALID', { ...params, reason: 'already-archived' }, value.message)
    case 'CLOSURE_MISSING': return legacy('PLAN_INVALID', { ...params, reason: 'closure-missing' }, value.message)
    case 'VAULT_FOREIGN': return legacy('HOME_DB_FOREIGN', params, value.message)
    case 'VAULT_CORRUPT': return legacy('HOME_DB_CORRUPT', params, value.message)
    case 'VAULT_SCHEMA_NEWER': return legacy('HOME_SCHEMA_NEWER', params, value.message)
    case 'IO_ERROR': return legacy('HOME_DB_CORRUPT', params, value.message)
    default: return legacy('PLAN_INVALID', { ...params, reason: 'e2-error', e2Code: code }, value.message)
  }
}
