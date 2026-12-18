import assert from 'node:assert/strict'
import test from 'node:test'
import { EvolutionError as E2Error } from '../../src/shared/error.ts'
import { EvolutionError as LegacyError } from '../../src/shared/errors.ts'
import { toLegacyError } from '../../src/change/error-bridge.ts'

test('error bridge keeps legacy codes and maps E2-only codes by context', () => {
  const legacy = new LegacyError('HOME_BUSY', { waitMs: 1 })
  assert.equal(toLegacyError(legacy), legacy)
  assert.equal(toLegacyError(new E2Error('STALE', { head: 2 })).code, 'STALE')
  assert.equal(toLegacyError(new E2Error('NOT_FOUND', { proposalId: 'p' }), { entity: 'proposal' }).code, 'PROPOSAL_NOT_FOUND')
  assert.equal(toLegacyError(new E2Error('NOT_FOUND', { id: 'r' }), { entity: 'run' }).code, 'RUN_NOT_FOUND')
  assert.equal(toLegacyError(new E2Error('NOT_FOUND', {})).code, 'PLAN_INVALID')
  assert.equal(toLegacyError(new E2Error('NOT_FOUND', {}), { entity: 'skill' }).code, 'SKILL_NOT_FOUND')
  assert.equal(toLegacyError(new E2Error('INVALID_STATE', { state: 'stale' }), { entity: 'proposal', proposalState: 'stale' }).code, 'PROPOSAL_STALE')
  assert.equal(toLegacyError(new E2Error('INVALID_STATE', { state: 'rejected' }), { entity: 'proposal', proposalState: 'rejected', ttlExpired: true }).code, 'PROPOSAL_EXPIRED')
  assert.equal(toLegacyError(new E2Error('INVALID_STATE', { state: 'expired' }), { entity: 'proposal', proposalState: 'expired' }).code, 'PROPOSAL_NOT_PENDING')
  assert.equal(toLegacyError(new E2Error('SUPERSEDED', {})).code, 'PROPOSAL_STALE')
  assert.equal(toLegacyError(new E2Error('EXPIRED', {})).code, 'PROPOSAL_EXPIRED')
  assert.equal(toLegacyError(new E2Error('BLOB_MISSING', {})).code, 'CONTENT_MISSING')
  assert.equal(toLegacyError(new E2Error('NOTHING_TO_UNDO', {})).code, 'UNDO_UNAVAILABLE')
  assert.equal(toLegacyError(new E2Error('INVALID_INPUT', { reason: 'x' })).code, 'PLAN_INVALID')
  assert.equal(toLegacyError(new E2Error('PATH_EXISTS', {}), { entity: 'skill' }).code, 'SKILL_ALREADY_EXISTS')
  assert.equal(toLegacyError(new E2Error('CONFIRM_CANCELLED', {}), { confirmOutcome: 'timed-out' }).code, 'SKILL_CONFIRM_TIMED_OUT')
  assert.equal(toLegacyError(new E2Error('JOB_READ_ONLY', {})).code, 'PROTECTED')
  assert.equal(toLegacyError(new E2Error('VAULT_CORRUPT', {})).code, 'HOME_DB_CORRUPT')
  assert.equal(toLegacyError(new E2Error('VAULT_FOREIGN', {})).code, 'HOME_DB_FOREIGN')
  assert.equal(toLegacyError(new E2Error('VAULT_SCHEMA_NEWER', {})).code, 'HOME_SCHEMA_NEWER')
  assert.equal(toLegacyError(new E2Error('IO_ERROR', {})).code, 'HOME_DB_CORRUPT')
  assert.equal(toLegacyError(new E2Error('UNKNOWN_NEW', { detail: 1 })).code, 'PLAN_INVALID')
})
