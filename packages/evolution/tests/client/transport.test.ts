/**
 * G8-3 transport port: the browser half never reads `globalThis.fetch`. Every call goes through an
 * injected `Transport` (`requestRaw` / `requestJson` / fetch-compatible) resolved from the public
 * client seat (`evolutionClientTransport`, alias `evolutionTransport`); with no seat the call is the
 * typed localized `TRANSPORT_UNAVAILABLE` failure (not a fake network error, no empty state), and a
 * late-injected seat makes the next call succeed. Also pins the whole classification matrix the old
 * HTTP path covered (envelope, HTTP statuses, malformed body, network, timeout, port failures).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { API_ROUTES } from '../../src/shared/contract.ts'
import { createClientApi, type FetchLike, type FetchResponseLike, type RawRouteAnswer, type RouteInit, type Transport, type TransportFailure } from '../../src/client/api.ts'
import { normalizeTransport, TRANSPORT_SEATS } from '../../src/client/transport.ts'
import { describeFailure, errorCodeText, failureLine, isUnavailable } from '../../src/client/errors.ts'
import { translate } from '../../src/client/i18n/index.ts'

interface Call { readonly path: string; readonly init: RouteInit }

function transportReturning(answer: RawRouteAnswer | (() => RawRouteAnswer), calls: Call[] = []): Transport {
  return {
    requestRaw: async (path, init) => {
      calls.push({ path, init })
      return typeof answer === 'function' ? answer() : answer
    },
  }
}

function response(status: number, body: unknown): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

test('transport: with no injected seat every call is the typed TRANSPORT_UNAVAILABLE failure (not a network error)', async () => {
  // Even with a global fetch present, the default client must not touch it.
  const realFetch = globalThis.fetch
  let globalCalls = 0
  try {
    ;(globalThis as { fetch?: unknown }).fetch = () => { globalCalls += 1; throw new Error('global fetch must not be used') }
    const api = createClientApi()
    const read = await api.query('overview')
    assert.equal(read.ok, false)
    if (!read.ok) {
      assert.equal(read.failure.kind, 'refused')
      assert.equal(read.failure.code, 'TRANSPORT_UNAVAILABLE')
      assert.notEqual(read.failure.kind, 'network')
      assert.equal(isUnavailable(read.failure), true)
    }
    const write = await api.command('skills.pin', { name: 'demo' })
    assert.equal(write.ok, false)
    if (!write.ok) assert.equal(write.failure.code, 'TRANSPORT_UNAVAILABLE')
    assert.equal(globalCalls, 0, 'the default transport must never call globalThis.fetch')
  } finally {
    ;(globalThis as { fetch?: unknown }).fetch = realFetch
  }
})

test('transport: the unavailable failure is localized in all eight languages and is a distinct sentence', () => {
  const failure = { kind: 'refused' as const, code: 'TRANSPORT_UNAVAILABLE' }
  for (const lang of ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const) {
    const text = errorCodeText(lang, 'TRANSPORT_UNAVAILABLE')
    assert.equal(text, translate(lang, 'error.code.TRANSPORT_UNAVAILABLE'))
    assert.notEqual(text, translate(lang, 'error.cat.unavailable'))
    const line = failureLine(lang, failure, 'load')
    assert.equal(line, text)
    assert.ok(!line.startsWith('error.'))
  }
  const described = describeFailure('en', failure, 'load')
  assert.equal(described.code, translate('en', 'error.code', { code: 'TRANSPORT_UNAVAILABLE' }))
  assert.equal(described.detail, undefined)
})

test('transport: a lazy resolver turns "no seat" into a retry that succeeds once the adapter is injected', async () => {
  let injected: Transport | undefined
  const api = createClientApi({ transport: () => injected })
  const first = await api.query('overview')
  assert.equal(first.ok, false)
  if (!first.ok) assert.equal(first.failure.code, 'TRANSPORT_UNAVAILABLE')
  injected = transportReturning({ ok: true, status: 200, body: { ok: true, rev: 3, data: { counts: {} } } })
  const retry = await api.query('overview')
  assert.equal(retry.ok, true)
  if (retry.ok) {
    assert.equal(retry.rev, 3)
    assert.deepEqual(retry.data, { counts: {} })
  }
})

test('transport: requestRaw posts {op, params} to the contract routes and unwraps the success envelope', async () => {
  const calls: Call[] = []
  const api = createClientApi({ transport: transportReturning({ ok: true, status: 200, body: { ok: true, rev: 7, data: { skills: [] } } }, calls) })
  const result = await api.query('history.skills')
  assert.deepEqual(result, { ok: true, data: { skills: [] }, rev: 7 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.path, API_ROUTES.query)
  assert.equal(calls[0]!.init.method, 'POST')
  assert.equal(calls[0]!.init.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(calls[0]!.init.body), { op: 'history.skills' })
  await api.command('skills.pin', { name: 'demo' })
  assert.equal(calls[1]!.path, API_ROUTES.command)
  assert.deepEqual(JSON.parse(calls[1]!.init.body), { op: 'skills.pin', params: { name: 'demo' } })
})

test('transport: a requestJson transport may hand back the already-unwrapped data (old route-client shape)', async () => {
  const calls: Call[] = []
  const api = createClientApi({
    transport: {
      requestJson: async (path, init) => {
        calls.push({ path, init })
        return { ok: true, data: { entries: [], total: 0 }, rev: 4 }
      },
    },
  })
  const result = await api.query('memory.view', { kind: 'memory' })
  assert.deepEqual(result, { ok: true, data: { entries: [], total: 0 }, rev: 4 })
  assert.equal(calls[0]!.path, API_ROUTES.query)
  // Both port methods present: requestRaw wins (it returns the wire body the client owns).
  const rawWins = createClientApi({
    transport: {
      requestRaw: async () => ({ ok: true, status: 200, body: { ok: true, rev: 1, data: 'raw' } }),
      requestJson: async () => ({ ok: true, data: 'json', rev: 2 }),
    },
  })
  const picked = await rawWins.query('overview')
  assert.equal(picked.ok, true)
  if (picked.ok) assert.equal(picked.data, 'raw')
})

test('transport: a 200 error envelope is a refused failure with code/params/message preserved', async () => {
  const failure: TransportFailure = { kind: 'refused', status: 200, code: 'SERVICE_UNAVAILABLE', params: { service: 'evolutionMerge' }, message: 'merge not mounted' }
  const api = createClientApi({ transport: transportReturning({ ok: false, failure }) })
  const result = await api.query('merge.view')
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.equal(result.failure.kind, 'refused')
  assert.equal(result.failure.code, 'SERVICE_UNAVAILABLE')
  assert.deepEqual(result.failure.params, { service: 'evolutionMerge' })
  assert.equal(result.failure.message, 'merge not mounted')
  assert.equal(result.failure.status, 200)
  // The same envelope inside a raw body (requestRaw route) is read by the client itself.
  const envelope = createClientApi({ transport: transportReturning({ ok: true, status: 200, body: { ok: false, error: { code: 'STALE_VERSION', message: 'stale' } } }) })
  const refused = await envelope.query('overview')
  assert.equal(refused.ok, false)
  if (!refused.ok) {
    assert.equal(refused.failure.kind, 'refused')
    assert.equal(refused.failure.code, 'STALE_VERSION')
    assert.equal(refused.failure.message, 'stale')
  }
})

test('transport: port failures map to the client categories (auth/unmounted/network/timeout/server/refused)', async () => {
  const expectFailure = async (failure: TransportFailure, kind: string, code?: string): Promise<void> => {
    const result = await createClientApi({ transport: transportReturning({ ok: false, failure }) }).query('overview')
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.failure.kind, kind, 'transport failure ' + failure.kind + '/' + String(failure.status))
      if (code !== undefined) assert.equal(result.failure.code, code)
    }
  }
  await expectFailure({ kind: 'unauthenticated', status: 401 }, 'unauthorized')
  await expectFailure({ kind: 'forbidden', status: 403 }, 'forbidden')
  await expectFailure({ kind: 'unmounted', status: 404 }, 'notFound')
  await expectFailure({ kind: 'network', detail: 'socket closed' }, 'network')
  await expectFailure({ kind: 'timeout' }, 'timeout')
  await expectFailure({ kind: 'server', status: 0, detail: 'no answer' }, 'network')
  await expectFailure({ kind: 'server', status: 500 }, 'server')
  await expectFailure({ kind: 'server', status: 405 }, 'refused', 'METHOD_NOT_ALLOWED')
  await expectFailure({ kind: 'server', status: 413 }, 'refused', 'PAYLOAD_TOO_LARGE')
  await expectFailure({ kind: 'refused', code: 'PROPOSAL_NOT_PENDING', message: 'gone' }, 'refused', 'PROPOSAL_NOT_PENDING')
  await expectFailure({ kind: 'protocol' }, 'protocol')
})

test('transport: a fetch-compatible carrier is used ONLY when explicitly injected, with the same classification', async () => {
  const calls: { url: string; init: RouteInit & { credentials?: string } }[] = []
  const okFetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    return response(200, { ok: true, rev: 7, data: { skills: [] } })
  }
  const api = createClientApi({ transport: { fetch: okFetch } })
  const result = await api.query('history.skills')
  assert.deepEqual(result, { ok: true, data: { skills: [] }, rev: 7 })
  assert.equal(calls[0]!.url, API_ROUTES.query)
  assert.equal(calls[0]!.init.credentials, 'same-origin')
  assert.deepEqual(JSON.parse(calls[0]!.init.body), { op: 'history.skills' })

  const expectKind = async (status: number, body: unknown, kind: string, code?: string): Promise<void> => {
    const impl: FetchLike = async () => response(status, body)
    const res = await createClientApi({ transport: { fetch: impl } }).query('overview')
    assert.equal(res.ok, false)
    if (!res.ok) {
      assert.equal(res.failure.kind, kind, 'status ' + String(status))
      if (code !== undefined) assert.equal(res.failure.code, code)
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
  await expectKind(200, { ok: false, error: { code: 'STALE_VERSION', message: 'stale' } }, 'refused', 'STALE_VERSION')
})

test('transport: network throws and timeouts are explicit failures for both port and fetch carriers', async () => {
  const failing = createClientApi({ transport: { requestRaw: async () => { throw new TypeError('connection refused') } } })
  const network = await failing.query('overview')
  assert.equal(network.ok, false)
  if (!network.ok) {
    assert.equal(network.failure.kind, 'network')
    assert.equal(network.failure.message, 'connection refused')
  }
  const hangingPort = createClientApi({ transport: { requestRaw: () => new Promise<RawRouteAnswer>(() => {}) }, timeoutMs: 25 })
  const timedOutPort = await hangingPort.query('overview')
  assert.equal(timedOutPort.ok, false)
  if (!timedOutPort.ok) assert.equal(timedOutPort.failure.kind, 'timeout')
  const hangFetch: FetchLike = () => new Promise<FetchResponseLike>(() => {})
  const timedOutFetch = await createClientApi({ transport: { fetch: hangFetch }, timeoutMs: 25 }).query('overview')
  assert.equal(timedOutFetch.ok, false)
  if (!timedOutFetch.ok) assert.equal(timedOutFetch.failure.kind, 'timeout')
})

test('transport: normalizeTransport accepts the three carrier shapes (and nested transport) but never a global', () => {
  assert.deepEqual([...TRANSPORT_SEATS], ['evolutionClientTransport', 'evolutionTransport'])
  const raw = async (): Promise<RawRouteAnswer> => ({ ok: true, body: {} })
  assert.equal(typeof normalizeTransport({ requestRaw: raw })?.requestRaw, 'function')
  assert.equal(typeof normalizeTransport({ requestJson: raw })?.requestJson, 'function')
  assert.equal(typeof normalizeTransport({ fetch: async () => response(200, {}) })?.fetch, 'function')
  // A bare function is a requestRaw-shaped port.
  assert.equal(typeof normalizeTransport(raw)?.requestRaw, 'function')
  // `{transport: ...}`-wrapped seats are unwrapped.
  assert.equal(typeof normalizeTransport({ transport: { requestRaw: raw } })?.requestRaw, 'function')
  // Junk / empty objects / globals are "no transport" (typed failure), never an implicit fetch.
  assert.equal(normalizeTransport(undefined), undefined)
  assert.equal(normalizeTransport(null), undefined)
  assert.equal(normalizeTransport({}), undefined)
  assert.equal(normalizeTransport({ fetch: 'yes' }), undefined)
  assert.equal(normalizeTransport({ transport: {} }), undefined)
  assert.equal(normalizeTransport(42), undefined)
  // A cycle through `{transport}` cannot loop forever.
  const cyclic: Record<string, unknown> = {}
  cyclic.transport = cyclic
  assert.equal(normalizeTransport(cyclic), undefined)
})
