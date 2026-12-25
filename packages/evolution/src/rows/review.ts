/**
 * `review` capability row (all + host): ReviewService + Feedback/Health/Graph/Replay analyzers and the
 * whitelist-aware completed-turn delivery. Raw mapping/notice filtering/accumulation live in
 * `domain/review/turn-pipeline.ts`; delivery policy lives in `domain/review/auto-delivery.ts`; rows
 * only feed platform events, provide the lifecycle callbacks and expose the read model.
 */
import { FeedbackService } from '../domain/skills/feedback-service.ts'
import { HealthService } from '../domain/skills/health/health.ts'
import { GraphService } from '../domain/skills/learning-graph.ts'
import { ReplayService } from '../domain/skills/replay.ts'
import { ReviewService } from '../domain/review/service.ts'
import { createAuxQueue } from '../domain/review/aux-queue.ts'
import { createTurnPipeline, turnSignals, type TurnState } from '../domain/review/turn-pipeline.ts'
import { deliverCompletedTurn, deliverInjectNotice } from '../domain/review/auto-delivery.ts'
import { readWhitelist, whitelistView } from '../domain/model-whitelist/snapshot.ts'
import { isForeground } from '../domain/model-whitelist/policy.ts'
import type { ModelRoute } from '../shared/model-whitelist.ts'
import type { ReviewViewPayload } from '../shared/contract.ts'
import { attachToolEvents, createSessionAuditedProbe, normalizeSessionFeedEvent } from '../platform/tool-events.ts'
import { attachReviewInboxEvents } from '../platform/review-inbox.ts'
import { createReviewPorts } from '../platform/review-aux.ts'
import { JobManager } from '../jobs/manager.ts'
import { createPlatformSubagentJobPort } from '../jobs/subagent-jobs.ts'
import { runSessionJob, type SessionJobOptions } from '../jobs/session-job.ts'
import { isJobChildSession } from '../jobs/active-children.ts'
import { createWhitelistReader, domainHost, runtimeOf, safeGet, type RowContext } from './row-kit.ts'

export const name = 'evolution-review'
export const inject = ['evolution']
export { reviewConfig as Config } from '../platform/config-schema.ts'

interface ReviewAgentsLike { get?: (sessionId: string) => { inject?: (message: unknown) => void } | undefined }

/** Host llm catalog for the settings multi-select; failures degrade to empty (saved models still shown). */
async function modelCatalogOf(llm: unknown): Promise<ModelRoute[]> {
  try {
    const service = llm as { listProviders?: () => Array<{ id?: unknown }>; listModels?: (provider: string) => Promise<Array<{ id?: unknown }>> } | undefined
    if (typeof service?.listProviders !== 'function' || typeof service.listModels !== 'function') return []
    const out: ModelRoute[] = []; const seen = new Set<string>()
    for (const provider of service.listProviders()) {
      if (typeof provider?.id !== 'string' || provider.id === '') continue
      try {
        for (const model of await service.listModels(provider.id)) {
          if (typeof model?.id !== 'string' || model.id === '') continue
          const key = JSON.stringify([provider.id, model.id])
          if (seen.has(key)) continue
          seen.add(key); out.push({ provider: provider.id, model: model.id })
        }
      } catch { /* one provider failure does not hide the others */ }
    }
    return out
  } catch { return [] }
}

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const domain = domainHost(host)
  const get = safeGet(ctx)
  const sessionScoped = host.config.get<unknown>('review.sessionScoped') === true
  const sessionAudited = createSessionAuditedProbe(get, {
    sessionScoped,
    onScopedMiss: () => { try { host.diagnostics.record('review', { code: 'review.scoped-probe-miss' }) } catch { /* advisory */ } },
  })
  const feedback = new FeedbackService(host.home, { config: host.config, now: host.now })
  const health = new HealthService(domain)
  const graph = new GraphService(domain)
  const replay = new ReplayService(domain)
  const review = new ReviewService(domain, { health, feedback, graph, replay })
  const subagent = createPlatformSubagentJobPort((name) => get(name))
  const jobs = new JobManager({ subagent, ...(host.jobStore === undefined ? {} : { store: host.jobStore }) })
  const runDeep = async (skillIds: readonly string[], opts: SessionJobOptions): Promise<{ readonly ok: true; readonly text: string } | { readonly ok: false; readonly code: string; readonly params: Record<string, unknown> }> => {
    const outcome = await runSessionJob(jobs, 'review.deep', { skillIds }, opts)
    if (!outcome.ok) return outcome
    const output = outcome.result as { summary?: unknown; findings?: unknown } | undefined
    if (typeof output?.summary !== 'string' || !Array.isArray(output.findings)) return { ok: false, code: 'JOB_OUTPUT_INVALID', params: { kind: 'review.deep', runId: outcome.runId } }
    const lines = [output.summary]
    for (const raw of output.findings) {
      const finding = raw as { skillId?: unknown; severity?: unknown; message?: unknown }
      lines.push(`- [${String(finding.severity ?? 'info')}] ${String(finding.skillId ?? '?')}: ${String(finding.message ?? '')}`)
    }
    return { ok: true, text: `深度复核完成（${outcome.runId}）：\n${lines.join('\n')}` }
  }
  const reader = createWhitelistReader(ctx, host.config)
  const readSnapshot = () => readWhitelist(reader)
  const viewWithWhitelist = async (): Promise<ReviewViewPayload> => {
    const snapshot = readSnapshot()
    let view: ReviewViewPayload
    try { view = review.view() } catch { view = { enabled: false, mode: 'aux', settings: {} as ReviewViewPayload['settings'], state: { sessions: [], count: 0, persisted: false }, lastRun: null, findings: [], quality: [], warnings: [], generatedAt: host.now(), degraded: true } }
    const catalog = await modelCatalogOf(get('llm'))
    const whitelist = { ...whitelistView(snapshot, view.mode, view.degraded === true), ...(catalog.length === 0 ? {} : { catalog }) }
    return { ...view, whitelist }
  }
  ctx.provide('evolutionReview', {
    row: 'review', status: 'available',
    view: () => review.view(),
    viewWithWhitelist,
    runDeep,
    isReviewSession: (sessionId: string) => review.isReviewRunActive(sessionId),
  })
  const pipeline = createTurnPipeline({ now: host.now })
  const lifecycle = new AbortController()
  ctx.effect?.(() => () => { lifecycle.abort(); pipeline.dispose() })
  const diagnostics = (code: string, detail: string): void => { try { host.diagnostics.record('review', { code, detail }) } catch { /* advisory */ } }
  const auxQueue = createAuxQueue({
    review, signal: lifecycle.signal, get: (name) => get(name), diagnostics, createPorts: createReviewPorts, readWhitelist: readSnapshot,
  })
  const deliver = async (state: TurnState, session: unknown): Promise<void> => {
    const sessionId = typeof (session as { id?: unknown } | undefined)?.id === 'string' ? (session as { id: string }).id : ''
    try {
      await deliverCompletedTurn({
        review, auxQueue, diagnostics, readWhitelist: readSnapshot,
        isForeground: (s) => isForeground(s as { header?: { origin?: unknown } } | undefined, isJobChildSession(sessionId)),
        injectNotice: async (sid, plan, onInserted) => {
          const agents = get('agents') as ReviewAgentsLike | undefined
          const agent = agents?.get?.(sid)
          return deliverInjectNotice({
            review, diagnostics,
            inject: (message) => {
              if (agent === undefined || typeof agent.inject !== 'function') return false
              agent.inject(message)
              onInserted({ id: message.id, source: message.source })
              return true
            },
          }, sid, plan)
        },
        audited: sessionAudited,
        discard: (sid) => { pipeline.discard(sid) },
      }, {
        sessionId, session, reasonKind: state.reasonKind ?? 'completed', turn: state.turn,
        messages: state.messages, signals: turnSignals(state), routes: state.routes,
        ...(state.last === undefined ? {} : { last: state.last }), routeUnknown: state.routeUnknown, started: state.started,
      })
    } catch (error) {
      diagnostics('auto-review-delivery-failed', error instanceof Error ? error.message : String(error))
    }
  }
  const listener = (session: unknown, event: unknown): void => {
    try {
      const sessionId = (session as { id?: unknown } | undefined)?.id
      if (typeof sessionId !== 'string' || sessionId === '') return
      if (!sessionAudited(sessionId)) return
      const ev = normalizeSessionFeedEvent(event)
      if (ev === null) return
      if (ev.kind === 'turn-start') {
        pipeline.sweep()
        const agents = get('agents') as ReviewAgentsLike | undefined
        if (typeof agents?.get === 'function') review.sweepDeadSessions((id) => id === sessionId || agents.get!(id) !== undefined)
      }
      const state = pipeline.feed(sessionId, ev)
      if (ev.kind === 'turn-end' && state !== undefined) void deliver(state, session)
    } catch { /* Event feed failures never escape into the platform dispatcher. */ }
  }
  attachToolEvents(ctx as unknown as Parameters<typeof attachToolEvents>[0], { handleEvent: (session, event) => listener(session, event) })
  attachReviewInboxEvents(ctx as never, (sessionId, event) => { void review.noticeEvent(sessionId, event).catch(() => {}) })
}
