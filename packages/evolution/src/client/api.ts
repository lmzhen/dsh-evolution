/**
 * Client data plane: one same-origin transport over the two exact routes in `shared/contract.ts`
 * (`POST /api/evolution/v1/query` and `/command`) and one typed facade over the contract's op
 * names and DTOs. The client never touches a database or a node API; every read and write goes
 * through these envelopes, so an unavailable route/op or a failed network read is an explicit
 * failure with a retry, never an empty page (10 §6.10, E7).
 *
 * `fetch` is injectable (the client context may supply one; tests pass a fake) and defaults to the
 * browser's same-origin `fetch`.
 */
import {
  API_ROUTES,
  type ApiEnvelope,
  type ApprovalDecisionData,
  type ApprovalPendingData,
  type ApprovalPreviewData,
  type CommandOp,
  type ContractErrorCode,
  type CuratorViewData,
  type DiagnosticsView,
  type DoctorReport,
  type HealthRowsData,
  type HistoryBodyData,
  type HistoryDiffData,
  type HistorySkillsData,
  type HistoryVersionsData,
  type MaintenanceViewData,
  type MergeBodyData,
  type MergeDecisionResult,
  type MergeHistoryData,
  type MergeRowsData,
  type MergeViewData,
  type MemoryViewData,
  type MutationAck,
  type OverviewData,
  type ParamsViewData,
  type QueryOp,
  type ReviewViewData,
  type SkillDetailData,
  type UndoData,
  type WriteAck,
} from '../shared/contract.ts'
import type { Failure, Result } from './errors.ts'

/** Minimal structural fetch surface; the real `fetch` and a test fake both satisfy it. */
export interface FetchResponseLike {
  readonly ok: boolean
  readonly status: number
  json(): Promise<unknown>
}

export interface FetchInitLike {
  readonly method: 'POST'
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
  readonly credentials: 'same-origin'
}

export type FetchLike = (url: string, init: FetchInitLike) => Promise<FetchResponseLike>

/** Query operation parameters, as accepted by the routes. */
export interface QueryParams {
  'overview': undefined
  'skills.detail': { readonly name: string }
  'memory.view': { readonly kind: 'memory' | 'user' }
  'params.view': { readonly group?: string }
  'doctor.view': undefined
  'diagnostics.view': undefined
  'history.skills': undefined
  'history.versions': { readonly name: string }
  'history.diff': { readonly name: string; readonly v: number; readonly against?: number }
  'history.body': { readonly name: string; readonly v?: number }
  'approval.pending': { readonly status?: 'pending' | 'executing' | 'all' }
  'approval.preview': { readonly id: string }
  'merge.view': undefined
  'merge.rows': { readonly queue?: 'verify' | 'pending' | 'fuse' | 'skipped'; readonly expired?: boolean; readonly cursor?: string; readonly limit?: number }
  'merge.body': { readonly id: string; readonly name: string; readonly side: 'a' | 'b' | 'live' | 'archive' }
  'merge.history': undefined
  'review.view': undefined
  'curator.view': undefined
  'maintenance.view': undefined
  'skillHealth.rows': { readonly limit?: number }
}

/** Command operation parameters. */
export interface CommandParams {
  'approval.approve': { readonly id: string }
  'approval.reject': { readonly id: string }
  'approval.cancel': { readonly id: string }
  'approval.release': { readonly id: string }
  'approval.restage': { readonly id: string }
  'history.undo': { readonly name: string; readonly v?: number; readonly unitId?: string }
  'skills.pin': { readonly name: string }
  'skills.unpin': { readonly name: string }
  'skills.archive': { readonly name: string; readonly summary?: string; readonly absorbedInto?: string }
  'skills.restore': { readonly name: string }
  'merge.decision': { readonly rowId: string; readonly verb: 'approve' | 'reject'; readonly sessionId?: string }
  'curator.run': { readonly mode?: string }
  'curator.pause': { readonly paused: boolean }
  'curator.suppress': { readonly name: string; readonly reason?: string }
  'curator.unsuppress': { readonly name: string }
  'maintenance.run': { readonly mode?: 'run' | 'probe' | 'facts' }
  'maintenance.cancel': { readonly runId?: string }
  'maintenance.handoff': { readonly runId?: string }
}

/** DTO per query op (from the shared contract). */
export interface QueryData {
  'overview': OverviewData
  'skills.detail': SkillDetailData
  'memory.view': MemoryViewData
  'params.view': ParamsViewData
  'doctor.view': DoctorReport
  'diagnostics.view': DiagnosticsView
  'history.skills': HistorySkillsData
  'history.versions': HistoryVersionsData
  'history.diff': HistoryDiffData
  'history.body': HistoryBodyData
  'approval.pending': ApprovalPendingData
  'approval.preview': ApprovalPreviewData
  'merge.view': MergeViewData
  'merge.rows': MergeRowsData
  'merge.body': MergeBodyData
  'merge.history': MergeHistoryData
  'review.view': ReviewViewData
  'curator.view': CuratorViewData
  'maintenance.view': MaintenanceViewData
  'skillHealth.rows': HealthRowsData
}

/** DTO per command op (acknowledgements from the shared contract). */
export interface CommandData {
  'approval.approve': ApprovalDecisionData
  'approval.reject': ApprovalDecisionData
  'approval.cancel': ApprovalDecisionData
  'approval.release': ApprovalDecisionData
  'approval.restage': ApprovalDecisionData
  'history.undo': UndoData
  'skills.pin': WriteAck
  'skills.unpin': WriteAck
  'skills.archive': WriteAck
  'skills.restore': WriteAck
  'merge.decision': MergeDecisionResult
  'curator.run': MutationAck
  'curator.pause': MutationAck
  'curator.suppress': MutationAck
  'curator.unsuppress': MutationAck
  'maintenance.run': MutationAck
  'maintenance.cancel': MutationAck
  'maintenance.handoff': MutationAck
}

/** Request timeout: generous enough for the host's diagnostic budget (60 s), bounded so a hung read ends. */
export const DEFAULT_TIMEOUT_MS = 45_000
const SLOW_OPS: ReadonlySet<string> = new Set(['diagnostics.view', 'doctor.view'])
export const SLOW_TIMEOUT_MS = 75_000

const fail = (failure: Failure): Result<never> => ({ ok: false, failure })

/** Structural envelope check; anything that is not `{ok:boolean, ...}` is a protocol failure. */
function asEnvelope(body: unknown): ApiEnvelope | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const value = body as Record<string, unknown>
  if (typeof value.ok !== 'boolean') return undefined
  if (value.ok === true) {
    return { ok: true, rev: typeof value.rev === 'number' ? value.rev : 0, data: value.data }
  }
  const rawError = value.error
  if (typeof rawError !== 'object' || rawError === null || typeof (rawError as { code?: unknown }).code !== 'string') return undefined
  const error = rawError as { code: string; params?: Record<string, unknown>; message?: string }
  return {
    ok: false,
    error: {
      code: error.code as ContractErrorCode,
      ...(error.params === undefined ? {} : { params: error.params }),
      ...(error.message === undefined ? {} : { message: error.message }),
    },
  }
}

function statusFailure(status: number): Failure {
  if (status === 401) return { kind: 'unauthorized', status }
  if (status === 403) return { kind: 'forbidden', status }
  if (status === 404) return { kind: 'notFound', status }
  if (status === 405) return { kind: 'refused', code: 'METHOD_NOT_ALLOWED', status }
  if (status === 413) return { kind: 'refused', code: 'PAYLOAD_TOO_LARGE', status }
  return { kind: 'server', status }
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

/** Default fetch wrapper: globalThis.fetch with a same-origin POST; absent fetch reads as a network failure. */
export function defaultFetch(): FetchLike | undefined {
  const candidate = (globalThis as { fetch?: unknown }).fetch
  if (typeof candidate !== 'function') return undefined
  return (url, init) => (candidate as (url: string, init: FetchInitLike) => Promise<FetchResponseLike>)(url, init)
}

/** HTTP transport over the shared contract; injectable fetch + timeout for tests and host seams. */
export function createHttpTransport(options: { readonly fetch?: FetchLike | undefined; readonly timeoutMs?: number } = {}): {
  query<T = unknown>(op: QueryOp, params?: Record<string, unknown>): Promise<Result<T>>
  command<T = unknown>(op: CommandOp, params?: Record<string, unknown>): Promise<Result<T>>
} {
  const fetchImpl = options.fetch ?? defaultFetch()
  const post = async <T>(route: string, op: string, params: Record<string, unknown> | undefined): Promise<Result<T>> => {
    if (fetchImpl === undefined) return fail({ kind: 'network', status: 0 })
    const timeoutMs = options.timeoutMs ?? (SLOW_OPS.has(op) ? SLOW_TIMEOUT_MS : DEFAULT_TIMEOUT_MS)
    const body = params === undefined ? { op } : { op, params }
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const call = fetchImpl(route, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      ...(controller === undefined ? {} : { signal: controller.signal }),
    } as FetchInitLike)
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller?.abort()
        reject(Object.assign(new Error('request timed out'), { name: 'AbortError' }))
      }, timeoutMs)
    })
    let response: FetchResponseLike
    try {
      response = await Promise.race([call, timeout])
    } catch (error) {
      if (isAbortError(error)) return fail({ kind: 'timeout', status: 0 })
      return fail({ kind: 'network', status: 0, ...(error instanceof Error ? { message: error.message } : {}) })
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
    let parsed: unknown
    let parseFailed = false
    try {
      parsed = await response.json()
    } catch {
      parseFailed = true
    }
    const envelope = parseFailed ? undefined : asEnvelope(parsed)
    if (envelope !== undefined) {
      if (envelope.ok === true) return { ok: true, data: envelope.data as T, rev: envelope.rev }
      const error = envelope.error
      return fail({
        kind: 'refused',
        code: error.code,
        ...(error.params === undefined ? {} : { params: error.params }),
        ...(error.message === undefined ? {} : { message: error.message }),
        status: response.status,
      })
    }
    if (response.status >= 200 && response.status < 300) return fail({ kind: 'protocol', status: response.status })
    return fail(statusFailure(response.status))
  }
  return {
    query: <T = unknown>(op: QueryOp, params?: Record<string, unknown>) => post<T>(API_ROUTES.query, op, params),
    command: <T = unknown>(op: CommandOp, params?: Record<string, unknown>) => post<T>(API_ROUTES.command, op, params),
  }
}

/** Typed client facade used by the views and the store. */
export interface ClientApi {
  query<K extends QueryOp>(op: K, params?: QueryParams[K]): Promise<Result<QueryData[K]>>
  command<K extends CommandOp>(op: K, params: CommandParams[K]): Promise<Result<CommandData[K]>>
}

export function createClientApi(options: { readonly fetch?: FetchLike | undefined; readonly timeoutMs?: number } = {}): ClientApi {
  const transport = createHttpTransport(options)
  return {
    query<K extends QueryOp>(op: K, params?: QueryParams[K]): Promise<Result<QueryData[K]>> {
      return transport.query<QueryData[K]>(op, params as Record<string, unknown> | undefined)
    },
    command<K extends CommandOp>(op: K, params: CommandParams[K]): Promise<Result<CommandData[K]>> {
      return transport.command<CommandData[K]>(op, params as Record<string, unknown>)
    },
  }
}
