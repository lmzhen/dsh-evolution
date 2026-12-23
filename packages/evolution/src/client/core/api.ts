/**
 * Typed client facade over the contract's op names and DTOs. Every read and write goes through the
 * two exact routes in `shared/contract.ts` (`POST /api/evolution/v1/query` and `/command`) via the
 * **injected transport port** in `transport.ts`: this file never reads the global fetch. The
 * transport comes from a public client seat (`evolutionClientTransport` / `evolutionTransport`,
 * see `transport.ts`) and a missing seat is the typed, localized, retryable `TRANSPORT_UNAVAILABLE`
 * failure — never a fake network error or an empty page (10 §6.10, E7; G8-3).
 */
import {
  type ApprovalDecisionData,
  type ApprovalPendingData,
  type ApprovalPreviewData,
  type CommandOp,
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
} from '../../shared/contract.ts'
import type { Result } from './errors.ts'
import {
  API_ROUTES,
  callRoute,
  DEFAULT_TIMEOUT_MS,
  normalizeTransport,
  SLOW_TIMEOUT_MS,
  TRANSPORT_SEATS,
  transportUnavailable,
  type EvolutionApiDeps,
  type FetchInitLike,
  type FetchLike,
  type FetchResponseLike,
  type RawRouteAnswer,
  type RouteInit,
  type Transport,
  type TransportFailure,
  type TransportSource,
} from './transport.ts'

export {
  DEFAULT_TIMEOUT_MS,
  normalizeTransport,
  SLOW_TIMEOUT_MS,
  TRANSPORT_SEATS,
  transportUnavailable,
}
export type { EvolutionApiDeps, FetchInitLike, FetchLike, FetchResponseLike, RawRouteAnswer, RouteInit, Transport, TransportFailure, TransportSource }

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
  'history.diff': { readonly name: string; readonly v: number; readonly against?: number; readonly includeChanges?: boolean }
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
  'maintenance.run': { readonly mode?: 'run' | 'facts' }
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
  'approval.restage': WriteAck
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

/** Typed client facade used by the views and the store. */
export interface ClientApi {
  query<K extends QueryOp>(op: K, params?: QueryParams[K], options?: { readonly signal?: AbortSignal }): Promise<Result<QueryData[K]>>
  command<K extends CommandOp>(op: K, params: CommandParams[K]): Promise<Result<CommandData[K]>>
}

/**
 * Build the typed client over an injected transport (a `Transport`, or a lazy resolver so a
 * late-provided seat works without rebuilding the api). With no transport every call fails
 * `TRANSPORT_UNAVAILABLE`; this function performs no I/O of its own and reads no global fetch.
 */
export function createClientApi(deps: EvolutionApiDeps = {}): ClientApi {
  const resolve = (): Transport | undefined => (typeof deps.transport === 'function' ? deps.transport() : deps.transport ?? undefined)
  const call = <T,>(route: string, op: string, params: Record<string, unknown> | undefined, signal?: AbortSignal): Promise<Result<T>> => {
    const body = params === undefined ? JSON.stringify({ op }) : JSON.stringify({ op, params })
    return callRoute({
      transport: resolve(),
      op,
      route,
      body,
      ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
      ...(signal === undefined ? {} : { signal }),
    }) as Promise<Result<T>>
  }
  return {
    query<K extends QueryOp>(op: K, params?: QueryParams[K], options?: { readonly signal?: AbortSignal }): Promise<Result<QueryData[K]>> {
      return call<QueryData[K]>(API_ROUTES.query, op, params as Record<string, unknown> | undefined, options?.signal)
    },
    command<K extends CommandOp>(op: K, params: CommandParams[K]): Promise<Result<CommandData[K]>> {
      return call<CommandData[K]>(API_ROUTES.command, op, params as Record<string, unknown>)
    },
  }
}
