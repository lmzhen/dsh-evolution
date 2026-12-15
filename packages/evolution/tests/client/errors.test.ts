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
import { createHttpTransport, type FetchLike, type FetchResponseLike } from '../../src/client/api.ts'

const ALL_API_CODES = [...ERROR_CODES, ...API_ERROR_CODES, 'STALE_VERSION', 'SESSION_MISSING', 'NEEDS_LIVE_SESSION', 'UNKNOWN']

test('errors: every domain error code has a category and every API code too', () => {
  for (const code of ERROR_CODES) assert.ok(Object.hasOwn(ERROR_CATEGORY, code), 'missing category for ' + code)
  for (const code of [...API_ERROR_CODES, 'STALE_VERSION', 'SESSION_MISSING', 'NEEDS_LIVE_SESSION', 'UNKNOWN']) {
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
  assert.equal(isUnavailable({ kind: 'network' }), false)
  assert.equal(isGone({ kind: 'notFound' }), true)
  assert.equal(isGone({ kind: 'refused', code: 'PROPOSAL_NOT_FOUND' }), true)
  assert.equal(isGone({ kind: 'refused', code: 'PROPOSAL_NOT_PENDING' }), true)
  assert.equal(isGone({ kind: 'refused', code: 'HOME_BUSY' }), false)
})

function response(status: number, body: unknown): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

test('transport: posts {op, params} to the contract routes and unwraps the success envelope', async () => {
  const calls: { url: string; body: unknown }[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) as unknown })
    return response(200, { ok: true, rev: 7, data: { skills: [] } })
  }
  const transport = createHttpTransport({ fetch })
  const result = await transport.query<{ skills: number[] }>('history.skills')
  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.url, API_ROUTES.query)
  assert.deepEqual(calls[0]!.body, { op: 'history.skills' })
  assert.deepEqual(result, { ok: true, data: { skills: [] }, rev: 7 })
  await transport.command('skills.pin', { name: 'demo' })
  assert.equal(calls[1]!.url, API_ROUTES.command)
  assert.deepEqual(calls[1]!.body, { op: 'skills.pin', params: { name: 'demo' } })
})

test('transport: a 200 error envelope is a refused failure with code/params/message preserved', async () => {
  const fetch: FetchLike = async () => response(200, { ok: false, error: { code: 'SERVICE_UNAVAILABLE', params: { service: 'evolutionMerge' }, message: 'merge not mounted' } })
  const result = await createHttpTransport({ fetch }).query('merge.view')
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.equal(result.failure.kind, 'refused')
  assert.equal(result.failure.code, 'SERVICE_UNAVAILABLE')
  assert.deepEqual(result.failure.params, { service: 'evolutionMerge' })
  assert.equal(result.failure.message, 'merge not mounted')
  assert.equal(result.failure.status, 200)
})

test('transport: HTTP statuses without an envelope classify as auth/notFound/method/payload/server/protocol', async () => {
  const expectKind = async (status: number, body: unknown, kind: string, code?: string): Promise<void> => {
    const result = await createHttpTransport({ fetch: async () => response(status, body) }).query('overview')
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.failure.kind, kind, 'status ' + String(status))
      if (code !== undefined) assert.equal(result.failure.code, code)
    }
  }
  await expectKind(401, {}, 'unauthorized')
  await expectKind(403, {}, 'forbidden')
  await expectKind(404, 'not found', 'notFound')
  await expectKind(405, 'method', 'refused', 'METHOD_NOT_ALLOWED')
  await expectKind(413, 'big', 'refused', 'PAYLOAD_TOO_LARGE')
  await expectKind(500, 'oops', 'server')
  await expectKind(200, 'not json at all', 'protocol')
  await expectKind(200, { hello: 'world' }, 'protocol')
})

test('transport: network throws, timeouts and a missing global fetch are explicit failures', async () => {
  const failing: FetchLike = async () => { throw new TypeError('connection refused') }
  const network = await createHttpTransport({ fetch: failing }).query('overview')
  assert.equal(network.ok, false)
  if (!network.ok) {
    assert.equal(network.failure.kind, 'network')
    assert.equal(network.failure.message, 'connection refused')
  }
  const hanging: FetchLike = () => new Promise<FetchResponseLike>(() => {})
  const timedOut = await createHttpTransport({ fetch: hanging, timeoutMs: 25 }).query('overview')
  assert.equal(timedOut.ok, false)
  if (!timedOut.ok) assert.equal(timedOut.failure.kind, 'timeout')
  // A transport built without a fetch (and without a global one) fails explicitly, never silently.
  const bare = createHttpTransport({ fetch: undefined })
  const realFetch = globalThis.fetch
  try {
    ;(globalThis as { fetch?: unknown }).fetch = undefined
    const noFetch = await bare.query('overview')
    assert.equal(noFetch.ok, false)
    if (!noFetch.ok) assert.equal(noFetch.failure.kind, 'network')
  } finally {
    ;(globalThis as { fetch?: unknown }).fetch = realFetch
  }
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
