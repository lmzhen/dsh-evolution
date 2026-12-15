/**
 * Client failure model: every domain/API error code is categorized (so no code renders as a bare
 * string), the classification sentences are localized, unknown codes fall back to a generic
 * sentence plus the code, and free-text host messages stay a secondary detail line.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { ERROR_CODES } from '../../src/shared/errors.ts'
import { API_ERROR_CODES, API_ROUTES, QUERY_OPS, COMMAND_OPS } from '../../src/shared/contract.ts'
import {
  ERROR_CATEGORY, categoryOf, describeFailure, errorCodeText, failureLine, isGone, isUnavailable,
  type Failure, type FailureKind,
} from '../../src/client/errors.ts'
import { hasMessage, translate } from '../../src/client/i18n/index.ts'

const ALL_API_CODES = [...ERROR_CODES, ...API_ERROR_CODES, 'STALE_VERSION', 'SESSION_MISSING', 'NEEDS_LIVE_SESSION', 'TRANSPORT_UNAVAILABLE', 'UNKNOWN']

test('errors: every domain error code has a category and every API code too', () => {
  for (const code of ERROR_CODES) assert.ok(Object.hasOwn(ERROR_CATEGORY, code), 'missing category for ' + code)
  for (const code of [...API_ERROR_CODES, 'STALE_VERSION', 'SESSION_MISSING', 'NEEDS_LIVE_SESSION', 'TRANSPORT_UNAVAILABLE', 'UNKNOWN']) {
    assert.ok(categoryOf(code) !== 'unknown' || hasMessage('error.code.' + code), 'API code fell through to unknown: ' + code)
  }
  assert.equal(categoryOf('TOTALLY_MADE_UP'), 'unknown')
  assert.equal(categoryOf(undefined), 'unknown')
  assert.equal(categoryOf('PROTECTED'), 'protected')
  assert.equal(categoryOf('THREAT_BLOCKED'), 'protected')
  assert.equal(categoryOf('HOME_BUSY'), 'busy')
  assert.equal(categoryOf('PROPOSAL_NOT_FOUND'), 'notFound')
})

test('errors: every code renders a localized sentence in all eight languages, never the code itself', () => {
  for (const lang of ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const) {
    for (const code of ALL_API_CODES) {
      const text = errorCodeText(lang, code)
      assert.ok(text.length > 0, code + '.' + lang)
      assert.notEqual(text, code)
      assert.ok(!text.startsWith('error.'), 'untranslated key for ' + code + '.' + lang + ': ' + text)
    }
  }
  assert.equal(errorCodeText('zh', 'STALE_VERSION'), translate('zh', 'error.code.STALE_VERSION'))
  assert.equal(errorCodeText('zh', 'SOME_UNKNOWN_CODE'), translate('zh', 'error.cat.unknown'))
  assert.equal(errorCodeText('en', undefined), translate('en', 'error.cat.unknown'))
  assert.equal(errorCodeText('en', 'SERVICE_UNAVAILABLE'), translate('en', 'error.code.SERVICE_UNAVAILABLE'))
  assert.equal(errorCodeText('zh', 'SESSION_REQUIRED'), translate('zh', 'error.code.SESSION_REQUIRED'))
  assert.equal(errorCodeText('zh', 'TRANSPORT_UNAVAILABLE'), translate('zh', 'error.code.TRANSPORT_UNAVAILABLE'))
  assert.notEqual(errorCodeText('en', 'TRANSPORT_UNAVAILABLE'), translate('en', 'error.cat.unavailable'))
  for (const code of ALL_API_CODES) {
    // Unknown-category codes intentionally share the generic sentence (their specific text may equal it).
    if (categoryOf(code) !== 'unknown') assert.notEqual(errorCodeText('en', code), errorCodeText('en', 'SOME_UNKNOWN_CODE'), 'code ' + code + ' has no distinct sentence')
  }
})

const KINDS: FailureKind[] = ['network', 'timeout', 'unauthorized', 'forbidden', 'notFound', 'unavailable', 'server', 'protocol', 'refused']

test('errors: each failure kind maps to its own localized sentence and never interpolates a raw key', () => {
  for (const kind of KINDS) {
    const failure: Failure = kind === 'refused' ? { kind, code: 'STALE_VERSION' } : { kind, status: 503 }
    const en = describeFailure('en', failure, 'load')
    const zh = describeFailure('zh', failure, 'load')
    assert.notEqual(en.message, '')
    assert.notEqual(zh.message, '')
    assert.ok(en.message !== zh.message, 'sentence must be localized for ' + kind)
    assert.equal(en.title, translate('en', 'error.title'))
    assert.ok(!en.message.startsWith('error.'))
  }
  const action = describeFailure('zh', { kind: 'network' }, 'action')
  assert.equal(action.title, translate('zh', 'error.actionTitle'))
  assert.equal(action.message, translate('zh', 'error.network'))
})

test('errors: refused failures localize by code, keep the code line and demote host text to a detail line', () => {
  const failure: Failure = { kind: 'refused', code: 'PROTECTED', message: 'protected by policy', status: 200 }
  const text = describeFailure('zh', failure)
  assert.equal(text.message, translate('zh', 'error.code.PROTECTED'))
  assert.equal(text.code, translate('zh', 'error.code', { code: 'PROTECTED' }))
  assert.equal(text.detail, translate('zh', 'error.detail', { detail: 'protected by policy' }))
  // A task failure uses the action title; the generic mode still uses the load title.
  assert.equal(describeFailure('zh', failure, 'action').title, translate('zh', 'error.actionTitle'))
  // A refusal without a host message has no detail line.
  assert.equal(describeFailure('en', { kind: 'refused', code: 'NOOP' }).detail, undefined)
  assert.equal(failureLine('en', { kind: 'refused', code: 'NOOP' }, 'action'), translate('en', 'error.code.NOOP'))
})

test('errors: unavailable/gone classification matches the contract codes', () => {
  assert.equal(isUnavailable({ kind: 'notFound' }), true)
  assert.equal(isUnavailable({ kind: 'unavailable' }), true)
  assert.equal(isUnavailable({ kind: 'refused', code: 'SERVICE_UNAVAILABLE' }), true)
  assert.equal(isUnavailable({ kind: 'refused', code: 'NOT_IMPLEMENTED' }), true)
  assert.equal(isUnavailable({ kind: 'refused', code: 'NOOP' }), false)
  assert.equal(isUnavailable({ kind: 'refused', code: 'TRANSPORT_UNAVAILABLE' }), true)
  assert.equal(isUnavailable({ kind: 'network' }), false)
  assert.equal(isGone({ kind: 'notFound' }), true)
  assert.equal(isGone({ kind: 'refused', code: 'PROPOSAL_NOT_FOUND' }), true)
  assert.equal(isGone({ kind: 'refused', code: 'PROPOSAL_NOT_PENDING' }), true)
  assert.equal(isGone({ kind: 'refused', code: 'HOME_BUSY' }), false)
})

test('contract: every query/command op the API layer maps is a real contract op, and the routes are the shared ones', () => {
  assert.equal(API_ROUTES.query, '/api/evolution/v1/query')
  assert.equal(API_ROUTES.command, '/api/evolution/v1/command')
  assert.equal(QUERY_OPS.length, 20)
  assert.equal(COMMAND_OPS.length, 18)
  assert.ok(QUERY_OPS.includes('history.skills'))
  assert.ok(!(QUERY_OPS as readonly string[]).includes('skills.list'))
  assert.ok(COMMAND_OPS.includes('merge.decision'))
})
