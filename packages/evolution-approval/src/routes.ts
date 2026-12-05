/**
 * The approval HTTP surface: four exact Fetch routes over the write gate's pending window.
 *
 * W6/G4: the carrier is the platform's Host connection data plane (`connection.fetch`) — the trust
 * fence, browser auth and owner-only admission are applied by the platform BEFORE `fetch(request)`
 * runs, so this module has no fence and no 403/401 branch. It still answers the same JSON envelope
 * the browser half reads; the loopback f-string that used to live here was a SECOND admission path
 * (the S2 spike showed it could diverge from the platform's).
 *
 * Layering: this module maps a route to a USE CASE and does nothing else. The pending window itself
 * (ids, statuses, claim/resolve rules, the replay runners) lives in this package's service and in
 * `evolution-state-storage`; the routes only read the window and forward the two decisions, so the
 * console command face (`/evolution pending`, `approve <id>`) and this one cannot drift — both call
 * the same methods.
 * @module @deepseek-ai/dsh-evolution-approval/routes
 */

import { PENDING_STATUSES } from '@deepseek-ai/dsh-evolution-core/state'
import type { PendingKind, PendingRecord, PendingStatus } from '@deepseek-ai/dsh-evolution-core/state'
import { elapsedSince, textDiffFacts } from '@deepseek-ai/dsh-evolution-core/skills'
import { HOST_ROUTES, json, methodNotAllowed, readJsonObject } from '@deepseek-ai/dsh-evolution-platform/http-routes'
import type { ConnectionFetchRouteLike, DecisionAudit } from '@deepseek-ai/dsh-evolution-platform/http-routes'
import type { ApprovalResult, WritePreview } from './index.ts'

/** Route paths: the ONE declaration lives in core (W1) and the browser half is generated from it. */
export const APPROVAL_ROUTES = HOST_ROUTES.approval

// S2.9/1-10: the statuses a caller may ask for are the SEAM'S own list (`PENDING_STATUSES` from
// evolution-state-storage), in the order the window moves through them — a literal here was the
// third copy of one vocabulary, and it could drift from the storage types without any error.

/** What one row of the pending list carries to the browser half. */
export interface PendingRow {
  readonly id: string
  readonly kind: PendingKind
  readonly summary: string
  readonly createdAt: string
  /** How long ago it was staged, in the family's `{unit, n}` closed vocabulary (the host owns the clock). */
  readonly age: ReturnType<typeof elapsedSince>
  readonly status: PendingStatus
  /** Present on a claimed-but-unfinished approve: the operator clears it by rejecting (doctor says so too). */
  readonly claimedBy?: string | undefined
  /** Structured summary derived from the staged args; the raw summary stays for details. */
  readonly verb: string
  readonly target: string
  readonly operationCount: number
  readonly actions: readonly string[]
}

/**
 * The slice of the approval service these routes read.
 *
 * W6: approve/reject take the DecisionAudit captured at registration (channel/principal/
 * deploymentAllowsRemote). The audit rides the service call so the ledger records the ONE admission
 * decision the platform already made — the route never re-derives it.
 */
export interface ApprovalFace {
  list(status?: PendingStatus): Promise<PendingRecord[]>
  approve(id: string, audit: DecisionAudit): Promise<ApprovalResult>
  reject(id: string, audit: DecisionAudit): Promise<ApprovalResult>
  /** Release an executing claim; absent on fixtures that only model approve/reject. */
  release?(id: string): Promise<ApprovalResult>
  /** Rebuild one pending record's plan from current bytes (issue #29 2b); absent = not offered. */
  restage?(id: string): Promise<ApprovalResult>
  /** The preview the replayer of that kind registered, when it registered one. */
  previewOf(kind: PendingKind): WritePreview | undefined
}

/**
 * Run one decision against the service.
 *
 * A refusal is a BUSINESS answer, not a transport failure: the body carries the
 * service's own CODE and sentence, so the card can turn `STALE_VERSION` into a
 * re-stage action and show the real reason (issue #29 2a). A throw is reported
 * the same way rather than escaping as an empty 500.
 */
function structuredOf(record: PendingRecord): { verb: string; target: string; operationCount: number; actions: readonly string[] } {
  const args = record.args as { target?: unknown; operations?: unknown[]; action?: unknown; operation?: { action?: unknown; name?: unknown } } | undefined
  if (record.kind === 'memory') {
    const operations = Array.isArray(args?.operations) ? args.operations : []
    const first = operations[0] as { action?: unknown } | undefined
    return {
      verb: typeof first?.action === 'string' ? first.action : typeof args?.action === 'string' ? args.action : 'update',
      target: typeof args?.target === 'string' ? args.target : 'memory',
      operationCount: operations.length === 0 ? 1 : operations.length,
      actions: record.status === 'executing' ? ['release'] : ['approve', 'reject'],
    }
  }
  const operation = args?.operation
  return {
    verb: typeof operation?.action === 'string' ? operation.action : 'update',
    target: typeof operation?.name === 'string' ? operation.name : record.summary,
    operationCount: 1,
    actions: record.status === 'executing' ? ['release'] : ['approve', 'reject'],
  }
}

async function decide(
  run: (id: string) => Promise<ApprovalResult>,
  id: string,
): Promise<Response> {
  try {
    const result = await run(id)
    // The service's code passes through untouched: 'approval-refused' here used
    // to erase the one thing the client needed to pick a recovery action.
    return json(200, result.ok ? { ok: true, data: { ok: true, message: result.message } } : { ok: false, code: result.code, message: result.message })
  } catch (error) {
    return json(200, {
      ok: false,
      code: 'approval-failed',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

/** The one shape a decision route accepts: a non-empty string id. */
export function idOf(payload: Record<string, unknown> | null): string {
  return typeof payload?.id === 'string' ? payload.id.trim() : ''
}

/**
 * Build the four exact Fetch routes over the approval service.
 * @param approval - the host's approval face (the service instance, or a spec fixture).
 * @param audit - the DecisionAudit captured where the connection service is known (registration).
 * @returns the route list for `registerHostRoutes`.
 */
export function makeApprovalRoutes(approval: ApprovalFace, audit: DecisionAudit): ConnectionFetchRouteLike[] {
  return [
    {
      path: APPROVAL_ROUTES.pending,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method !== 'GET') return methodNotAllowed(['GET'])
        const params = new URL(request.url).searchParams
        const raw = params.get('status')?.trim() ?? ''
        const status = raw === '' ? 'pending' : raw
        if (!(PENDING_STATUSES as readonly string[]).includes(status)) {
          return json(400, { ok: false, code: 'bad-request', message: 'status 必须是以下之一：' + PENDING_STATUSES.join(', ') })
        }
        try {
          const records = await approval.list(status as PendingStatus)
          const rows: PendingRow[] = records.map(record => ({
            id: record.id,
            kind: record.kind,
            summary: record.summary,
            createdAt: record.createdAt,
            age: elapsedSince(record.createdAt, Date.now()),
            status: record.status,
            ...record.claimedBy === undefined ? {} : { claimedBy: record.claimedBy },
            ...structuredOf(record),
          }))
          return json(200, { ok: true, data: rows })
        } catch (error) {
          return json(200, {
            ok: false,
            code: 'approval-failed',
            message: error instanceof Error ? error.message : String(error),
          })
        }
      },
    },
    {
      path: APPROVAL_ROUTES.preview,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method !== 'GET') return methodNotAllowed(['GET'])
        const params = new URL(request.url).searchParams
        const id = params.get('id')?.trim() ?? ''
        if (id === '') return json(400, { ok: false, code: 'bad-request', message: '缺少 id' })
        try {
          // Both statuses: a record whose replay is already running is exactly when a reader asks.
          const staged = [...await approval.list('pending'), ...await approval.list('executing')]
          const record = staged.find(candidate => candidate.id === id)
          if (record === undefined) {
            return json(200, { ok: false, code: 'not-found', message: '没有 id 为「' + id + '」的待批准写入' })
          }
          const preview = approval.previewOf(record.kind)
          if (preview === undefined) {
            // Not an error: plenty of staged writes have no bytes worth showing, and the reader is owed
            // the reason rather than an empty diff.
            return json(200, { ok: true, data: { available: false, reason: '类型 "' + record.kind + '" 的写入没有可预览内容' } })
          }
          const answer = await preview(record.args)
          if (!answer.available) {
            // `code` is the structured stale signal (a re-stageable record); the
            // reason is the host's sentence. Both leave the host untouched.
            return json(200, { ok: true, data: { available: false, reason: answer.reason, ...(answer.code === undefined ? {} : { code: answer.code }) } })
          }
          // The diff facts come from core's ONE implementation, the same one the history panel's diff
          // route uses: the two faces describe a change with the same numbers.
          const facts = textDiffFacts(answer.before ?? '', answer.after ?? '', answer.path)
          const files = answer.files === undefined
            ? undefined
            : answer.files.map(file => ({ path: file.path, ...textDiffFacts(file.before ?? '', file.after ?? '', file.path) }))
          return json(200, { ok: true, data: { available: true, path: answer.path, ...facts, ...(files === undefined ? {} : { files }) } })
        } catch (error) {
          return json(200, {
            ok: false,
            code: 'approval-failed',
            message: error instanceof Error ? error.message : String(error),
          })
        }
      },
    },
    {
      path: APPROVAL_ROUTES.approve,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method !== 'POST') return methodNotAllowed(['POST'])
        const id = idOf(await readJsonObject(request))
        if (id === '') return json(400, { ok: false, code: 'bad-request', message: '缺少 id' })
        return await decide(current => approval.approve(current, audit), id)
      },
    },
    {
      path: APPROVAL_ROUTES.release,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method !== 'POST') return methodNotAllowed(['POST'])
        const id = idOf(await readJsonObject(request))
        if (id === '') return json(400, { ok: false, code: 'bad-request', message: '缺少 id' })
        if (approval.release === undefined) return json(200, { ok: false, code: 'NOT_SUPPORTED', message: '这个部署没有提供 release' })
        return await decide(current => approval.release!(current), id)
      },
    },
    {
      path: APPROVAL_ROUTES.restage,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method !== 'POST') return methodNotAllowed(['POST'])
        const id = idOf(await readJsonObject(request))
        if (id === '') return json(400, { ok: false, code: 'bad-request', message: '缺少 id' })
        const restage = approval.restage === undefined ? undefined : approval.restage.bind(approval)
        if (restage === undefined) return json(200, { ok: false, code: 'NOT_RESTAGEABLE', message: '这个部署没有提供重新暂存' })
        return await decide(current => restage(current), id)
      },
    },
    {
      path: APPROVAL_ROUTES.reject,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method !== 'POST') return methodNotAllowed(['POST'])
        const id = idOf(await readJsonObject(request))
        if (id === '') return json(400, { ok: false, code: 'bad-request', message: '缺少 id' })
        return await decide(current => approval.reject(current, audit), id)
      },
    },
  ]
}
