/**
 * Client transport port (G8-3). The browser half never reaches for the global fetch itself: every exact
 * route call goes through an **injected** transport resolved from a public client seat
 * (`ctx.get` / `ctx.inject` on `evolutionClientTransport`, alias `evolutionTransport`). A host /
 * route-client adapter provides one of:
 *
 *  - `requestRaw(path, init)`: send one exact `POST /api/evolution/v1/*` and return the parsed
 *    response body (old client-kit route-client `requestRaw` shape: `{ok:true,status,body}` or
 *    `{ok:false,failure}`) — the client parses the contract envelope itself;
 *  - `requestJson(path, init)`: same, but a transport may return the already-unwrapped
 *    `{ok:true,data,rev?}` (old `requestJson` shape) or a raw body;
 *  - `fetch`: a fetch-compatible carrier injected explicitly by the host adapter (same signature as
 *    the global `fetch`, never read from a global by the client).
 *
 * With no seat the client fails typed `TRANSPORT_UNAVAILABLE` (localized, retryable, shown as
 * "not wired yet" — never as a fake network/empty state). The platform 0.3.0-rc.5 client exposes no
 * public exact-fetch/route-client helper (`@deepseek-ai/dsh-client-connection`'s `rpc` posts
 * `ClientRequest` envelopes to `/api/<channel>/<endpoint>`, not the family's exact routes, and the
 * page-global `__DSH_TRANSPORT__` is absent in the served web app), so the seat is the seam a G5 /
 * route-client adapter plugs into; the old family `client-kit` route-client is gone in 1.0.
 */
import { API_ROUTES, type ApiEnvelope } from '../../shared/contract.ts'
import type { Failure, Result } from './errors.ts'

/** Minimal fetch-compatible response shape (only what the port needs). */
export interface FetchResponseLike {
  readonly ok: boolean
  readonly status: number
  json(): Promise<unknown>
}

/** Fetch-compatible request init handed to an explicitly injected `Transport.fetch`. */
export interface FetchInitLike {
  readonly method: 'POST'
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
  readonly credentials: 'same-origin'
  readonly signal?: AbortSignal
}

/** Fetch-compatible carrier; the client never reads the global fetch by itself. */
export type FetchLike = (url: string, init: FetchInitLike) => Promise<FetchResponseLike>

/** Init passed to `requestRaw` / `requestJson` ports (old route-client `RequestInit` subset). */
export interface RouteInit {
  readonly method: 'POST'
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
  readonly signal?: AbortSignal
}

/** Classified transport failure (old route-client `RouteFailure` shape + `network`/`timeout`/`protocol`). */
export interface TransportFailure {
  readonly kind: 'unauthenticated' | 'forbidden' | 'unmounted' | 'network' | 'timeout' | 'server' | 'protocol' | 'refused'
  readonly status?: number
  readonly code?: string
  readonly message?: string
  readonly params?: Readonly<Record<string, unknown>>
  readonly detail?: string
}

/** Answer of one exact-route call: raw body (or already-unwrapped data) or a classified failure. */
export type RawRouteAnswer =
  | { readonly ok: true; readonly status?: number; readonly body?: unknown; readonly data?: unknown; readonly rev?: number }
  | { readonly ok: false; readonly failure: TransportFailure }

/** One injected transport; any one of the three methods is enough (preference: raw → json → fetch). */
export interface Transport {
  readonly requestRaw?: (path: string, init: RouteInit) => Promise<RawRouteAnswer>
  readonly requestJson?: (path: string, init: RouteInit) => Promise<RawRouteAnswer>
  readonly fetch?: FetchLike
}

/** A transport object, a resolver (for late-injected seats), or nothing. */
export type TransportSource = Transport | (() => Transport | undefined) | null | undefined

/** Dependencies of `createClientApi`; `transport` may be a transport or a lazy resolver. */
export interface EvolutionApiDeps {
  readonly transport?: TransportSource
  readonly timeoutMs?: number
}

/** Public client seat names that may carry the transport (canonical first, alias second). */
export const TRANSPORT_SEATS = ['evolutionClientTransport', 'evolutionTransport'] as const

/** Request bounds: generous enough for the host's diagnostic budget, short enough that a hung read ends. */
export const DEFAULT_TIMEOUT_MS = 45_000
export const SLOW_TIMEOUT_MS = 75_000
const SLOW_OPS: ReadonlySet<string> = new Set(['diagnostics.view', 'doctor.view'])

/** The typed "no transport seat was injected" failure (localized as `error.code.TRANSPORT_UNAVAILABLE`). */
export function transportUnavailable(): Failure {
  return { kind: 'refused', code: 'TRANSPORT_UNAVAILABLE' }
}

/**
 * Accept an injected seat value as a transport: an object with `requestRaw`/`requestJson`/`fetch`
 * (or a `{transport: ...}` wrapper), or a bare `requestRaw`-shaped function. Anything else is
 * "no transport" (the seat may simply not be provided yet).
 */
export function normalizeTransport(value: unknown): Transport | undefined {
  if (typeof value === 'function') return { requestRaw: value as NonNullable<Transport['requestRaw']> }
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const methods: Transport = {
    ...(typeof record.requestRaw === 'function' ? { requestRaw: record.requestRaw as NonNullable<Transport['requestRaw']> } : {}),
    ...(typeof record.requestJson === 'function' ? { requestJson: record.requestJson as NonNullable<Transport['requestJson']> } : {}),
    ...(typeof record.fetch === 'function' ? { fetch: record.fetch as FetchLike } : {}),
  }
  if (methods.requestRaw !== undefined || methods.requestJson !== undefined || methods.fetch !== undefined) return methods
  return record.transport === undefined || record.transport === value ? undefined : normalizeTransport(record.transport)
}

const fail = (failure: Failure): Result<never> => ({ ok: false, failure })

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

/** Classify an HTTP status when there is no contract envelope to read. */
function httpFailure(status: number): Failure {
  if (status === 401) return { kind: 'unauthorized', status }
  if (status === 403) return { kind: 'forbidden', status }
  if (status === 404) return { kind: 'notFound', status }
  if (status === 405) return { kind: 'refused', code: 'METHOD_NOT_ALLOWED', status }
  if (status === 413) return { kind: 'refused', code: 'PAYLOAD_TOO_LARGE', status }
  return { kind: 'server', status }
}

/** Map one transport failure (route-client shape or fetch classification) to the client's Failure. */
function portFailure(failure: TransportFailure): Failure {
  const status = failure.status ?? 0
  const message = failure.detail ?? failure.message
  switch (failure.kind) {
    case 'unauthenticated': return { kind: 'unauthorized', status: status === 0 ? 401 : status }
    case 'forbidden': return { kind: 'forbidden', status: status === 0 ? 403 : status }
    case 'unmounted': return { kind: 'notFound', status: status === 0 ? 404 : status }
    case 'network': return { kind: 'network', status: 0, ...(message === undefined ? {} : { message }) }
    case 'timeout': return { kind: 'timeout', status: 0 }
    case 'protocol': return { kind: 'protocol', status }
    case 'refused': {
      return {
        kind: 'refused',
        ...(failure.code === undefined ? {} : { code: failure.code }),
        ...(failure.params === undefined ? {} : { params: failure.params }),
        ...(message === undefined ? {} : { message }),
        status,
      }
    }
    case 'server':
      if (status === 0) return { kind: 'network', status: 0, ...(message === undefined ? {} : { message }) }
      if (status === 405 || status === 413) return httpFailure(status)
      return { kind: 'server', status, ...(message === undefined ? {} : { message }) }
  }
}

/** Structural envelope check; anything that is not `{ok:boolean, ...}` is a protocol failure. */
export function asEnvelope(body: unknown): ApiEnvelope | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const value = body as Record<string, unknown>
  if (typeof value.ok !== 'boolean') return undefined
  if (value.ok === true) return { ok: true, rev: typeof value.rev === 'number' ? value.rev : 0, data: value.data }
  const rawError = value.error
  if (typeof rawError !== 'object' || rawError === null || typeof (rawError as { code?: unknown }).code !== 'string') return undefined
  const error = rawError as { code: string; params?: Record<string, unknown>; message?: string }
  return {
    ok: false,
    error: {
      code: error.code as ApiEnvelope extends { error: { code: infer C } } ? C : never,
      ...(error.params === undefined ? {} : { params: error.params }),
      ...(error.message === undefined ? {} : { message: error.message }),
    },
  }
}

/** Interpret one transport answer as the contract result (envelope → data/rev or refused; no body → status). */
function interpretAnswer(answer: RawRouteAnswer): Result<unknown> {
  if (!answer.ok) return fail(portFailure(answer.failure))
  const status = answer.status ?? 200
  // `requestJson`-style transports may hand back the already-unwrapped data (`body` absent).
  if (answer.body === undefined && 'data' in answer) {
    return { ok: true, data: answer.data, rev: typeof answer.rev === 'number' ? answer.rev : 0 }
  }
  const envelope = asEnvelope(answer.body)
  if (envelope !== undefined) {
    if (envelope.ok === true) return { ok: true, data: envelope.data, rev: envelope.rev }
    const error = envelope.error
    return fail({
      kind: 'refused',
      code: error.code,
      ...(error.params === undefined ? {} : { params: error.params }),
      ...(error.message === undefined ? {} : { message: error.message }),
      status,
    })
  }
  if (status >= 200 && status < 300) return fail({ kind: 'protocol', status })
  return fail(httpFailure(status))
}

/** Turn a fetch-compatible response into the same answer shape the ports return. */
async function fromFetchResponse(response: FetchResponseLike): Promise<RawRouteAnswer> {
  if (response.status === 401) return { ok: false, failure: { kind: 'unauthenticated', status: 401 } }
  if (response.status === 403) return { ok: false, failure: { kind: 'forbidden', status: 403 } }
  let parsed: unknown
  let parsedOk = true
  try {
    parsed = await response.json()
  } catch {
    parsedOk = false
  }
  if (parsedOk) return { ok: true, status: response.status, body: parsed }
  if (response.status === 404) return { ok: false, failure: { kind: 'unmounted', status: 404 } }
  return { ok: false, failure: { kind: 'server', status: response.status } }
}

export interface CallRouteOptions {
  readonly transport: Transport | undefined
  readonly op: string
  readonly route: string
  readonly body: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}
const CANCELLED = Symbol('cancelled')
const TIMED_OUT = Symbol('timed-out')
export async function callRoute(o: CallRouteOptions): Promise<Result<unknown>> {
  const { transport, op, route, body } = o
  if (transport === undefined) return fail(transportUnavailable())
  const timeoutMs = o.timeoutMs ?? (SLOW_OPS.has(op) ? SLOW_TIMEOUT_MS : DEFAULT_TIMEOUT_MS)
  const controller = new AbortController()
  let rejectAbort: (reason: symbol) => void = () => {}
  const abortPromise = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
  let timer: ReturnType<typeof setTimeout> | undefined
  let removeExternal: (() => void) | undefined
  const abortWith = (reason: symbol): void => {
    if (controller.signal.aborted) return
    controller.abort()
    rejectAbort(reason)
  }
  const init: RouteInit = { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: controller.signal }
  try {
    if (o.signal !== undefined) {
      if (o.signal.aborted) return fail({ kind: 'cancelled', status: 0 })
      const onAbort = (): void => { abortWith(CANCELLED) }
      o.signal.addEventListener('abort', onAbort, { once: true })
      removeExternal = () => { o.signal?.removeEventListener('abort', onAbort) }
    }
    timer = setTimeout(() => { abortWith(TIMED_OUT) }, timeoutMs)
    const send = async (): Promise<RawRouteAnswer> => {
      if (transport.requestRaw !== undefined) return transport.requestRaw(route, init)
      if (transport.requestJson !== undefined) return transport.requestJson(route, init)
      const sendFetch = transport.fetch
      if (sendFetch !== undefined) return fromFetchResponse(await sendFetch.call(transport, route, { ...init, credentials: 'same-origin' }))
      return { ok: false, failure: { kind: 'unmounted', status: 0 } }
    }
    const answer = await Promise.race([send(), abortPromise])
    return interpretAnswer(answer)
  } catch (reason) {
    if (reason === TIMED_OUT) return fail({ kind: 'timeout', status: 0 })
    if (reason === CANCELLED || o.signal?.aborted === true) return fail({ kind: 'cancelled', status: 0 })
    if (isAbortError(reason)) return fail({ kind: 'timeout', status: 0 })
    return fail({ kind: 'network', status: 0, ...(reason instanceof Error ? { message: reason.message } : {}) })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    removeExternal?.()
  }
}

/** The two exact route paths, re-exported so transports/tests do not hardcode them. */
export { API_ROUTES }
