/**
 * `review` capability row (all + host): the real ReviewService (trigger/debt planning, in-process
 * aux review run over injected ports, completion events/artifact/run, analyzer report) plus the
 * G1b FeedbackService and the learning-graph/replay read models as analyzers (10 §6.5).
 *
 * `evolutionReview` shape: `{row, status, view(), runDeep(), isReviewSession()}`.
 * - `view()` returns the JSON-able read model
 *   `{enabled, mode, settings, state, lastRun, findings, quality, warnings, generatedAt}` for
 *   `review.view`; `analyze()` returns the full analyzer report (threat/feedback/quality/citations/
 *   health/learningGraph/replay/activity).
 * - `analyzers` exposes each analyzer's live switch (existing config keys only); DCR-12 aux
 *   delivery uses the live agent's platform model/tool ports (createReviewPorts) and returns
 *   typed NEEDS_LIVE_SESSION/unavailable when the session boundary or ports are absent.
 */
import { FeedbackService } from '../domain/skills/feedback-service.ts'
import { HealthService } from '../domain/skills/health/health.ts'
import { GraphService } from '../domain/skills/learning-graph.ts'
import { ReplayService } from '../domain/skills/replay.ts'
import { ReviewService } from '../domain/review/service.ts'
import { createAuxQueue } from '../domain/review/aux-queue.ts'
import { TurnAccumulatorStore } from '../domain/review/turn-accumulator-store.ts'
import { isReviewNotice } from '../domain/review/model.ts'
import { attachToolEvents, createSessionAuditedProbe, normalizeSessionFeedEvent } from '../platform/tool-events.ts'
import { attachReviewInboxEvents } from '../platform/review-inbox.ts'
import { createReviewPorts } from '../platform/review-aux.ts'
import { JobManager } from '../jobs/manager.ts'
import { createPlatformSubagentJobPort } from '../jobs/subagent-jobs.ts'
import { runSessionJob, type SessionJobOptions } from '../jobs/session-job.ts'
import { domainHost, runtimeOf, safeGet, type RowContext } from './row-kit.ts'

export const name = 'evolution-review'
export const inject = ['evolution']
export { reviewConfig as Config } from '../platform/config-schema.ts'

interface ReviewAgentLike {
  inject?: (message: unknown) => void
  model?: { current?: () => { provider?: string; model?: string } | undefined }
}
interface ReviewAgentsLike { get?: (sessionId: string) => ReviewAgentLike | undefined }
interface TurnAccumulator {
  turn: number
  toolCalls: number
  userChars: number
  assistantChars: number
  memorySignal: boolean
  skillSignal: boolean
  messages: unknown[]
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function messageTextChars(message: unknown): number {
  const record = recordOf(message)
  if (record === null) return typeof message === 'string' ? message.length : 0
  const content = record.content
  if (typeof content === 'string') return content.length
  if (!Array.isArray(content)) return 0
  let chars = 0
  for (const block of content) {
    if (typeof block === 'string') chars += block.length
    else {
      const item = recordOf(block)
      if (item?.type === 'text' && typeof item.text === 'string') chars += item.text.length
    }
  }
  return chars
}

function emptyTurn(turn: number): TurnAccumulator {
  return { turn, toolCalls: 0, userChars: 0, assistantChars: 0, memorySignal: false, skillSignal: false, messages: [] }
}

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const domain = domainHost(host)
  const get = safeGet(ctx)
  // Native preset ownership: a session is auto-reviewed only while the platform's nearest tool
  // root exposes the family model surface. The chat preset's native allow-list filters those tools,
  // so chat sessions are skipped without a plugin-side preset-name table; standard/PTC sessions
  // (family tools visible) stay audited. Deployments without `review.sessionScoped` keep the
  // historical unscoped behavior.
  const sessionScoped = host.config.get<unknown>('review.sessionScoped') === true
  const sessionAudited = createSessionAuditedProbe(get, {
    sessionScoped,
    onScopedMiss: () => {
      try {
        host.diagnostics.record('review', { code: 'review.scoped-probe-miss' })
      } catch {
        // advisory only
      }
    },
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
    if (typeof output?.summary !== 'string' || !Array.isArray(output.findings)) {
      return { ok: false, code: 'JOB_OUTPUT_INVALID', params: { kind: 'review.deep', runId: outcome.runId } }
    }
    const lines = [output.summary]
    for (const raw of output.findings) {
      const finding = raw as { skillId?: unknown; severity?: unknown; message?: unknown }
      lines.push(`- [${String(finding.severity ?? 'info')}] ${String(finding.skillId ?? '?')}: ${String(finding.message ?? '')}`)
    }
    return { ok: true, text: `深度复核完成（${outcome.runId}）：\n${lines.join('\n')}` }
  }
  ctx.provide('evolutionReview', {
    row: 'review',
    status: 'available',
    view: () => review.view(),
    runDeep,
    /** True while an in-process aux review executes for this session (review-channel tool events don't bump usage). */
    isReviewSession: (sessionId: string) => review.isReviewRunActive(sessionId),
  })

  // DCR-12: consume the platform's completed-turn boundary. Inject-mode prompts are delivered via
  // the live agent and acknowledged; aux execution still needs the platform boundary/model ports.
  const accumulators = new TurnAccumulatorStore<TurnAccumulator>()
  const lifecycle = new AbortController()
  ctx.effect?.(() => () => { lifecycle.abort(); accumulators.clear() })
  const auxQueue = createAuxQueue({ review, signal: lifecycle.signal, get: (name) => get(name), diagnostics: (code, detail) => host.diagnostics.record('review', { code, detail }), createPorts: createReviewPorts })
  const deliver = async (sessionId: string, turn: number, reasonKind: string, acc: TurnAccumulator): Promise<void> => {
    const result = await review.turnEnd({
      sessionId,
      turn,
      reasonKind,
      signals: {
        toolCalls: acc.toolCalls,
        userChars: acc.userChars,
        assistantChars: acc.assistantChars,
        memorySignal: acc.memorySignal,
        skillSignal: acc.skillSignal,
      },
    })
    const plan = result.plan
    if (plan !== null && plan.mode === 'aux') {
      await auxQueue.push(sessionId, plan, turn, acc.messages)
      return
    }
    if (plan === null || plan.mode !== 'inject') return
    let delivered = false
    try {
      const agents = get('agents') as ReviewAgentsLike | undefined
      const agent = agents?.get?.(sessionId)
      if (agent !== undefined && typeof agent.inject === 'function') {
        const messageId = crypto.randomUUID()
        const source = { kind: 'evolution-review', form: 'notice', summary: plan.summary }
        agent.inject({
          id: messageId,
          role: 'user',
          content: [{ type: 'text', text: plan.prompt }],
          source,
        })
        void review.noticeEvent(sessionId, { kind: 'inserted', message: { id: messageId, source } }).catch(() => {})
        delivered = true
      }
    } catch {
      delivered = false
    }
    review.ackDelivery(sessionId, plan, delivered)
  }
  const listener = (session: unknown, event: unknown): void => {
    try {
      const sessionId = recordOf(session)?.id
      if (typeof sessionId !== 'string' || sessionId === '') return
      if (!sessionAudited(sessionId)) return
      const ev = normalizeSessionFeedEvent(event)
      if (ev === null) return
      const { kind, data } = ev
      if (kind === 'turn-start') {
        const agents = get('agents') as ReviewAgentsLike | undefined
        if (typeof agents?.get === 'function') review.sweepDeadSessions(id => id === sessionId || agents.get!(id) !== undefined)
        accumulators.set(sessionId, emptyTurn(typeof data?.turn === 'number' ? data.turn : 0))
        return
      }
      if (kind === 'user-message') {
        const acc = accumulators.get(sessionId) ?? emptyTurn(0)
        const source = recordOf(data?.source)
        const notice = typeof data?.id === 'string' ? { id: data.id, source: { kind: 'evolution-review', form: 'notice', ...(typeof source?.summary === 'string' ? { summary: source.summary } : {}) } } : null
        if (notice !== null && isReviewNotice(notice)) {
          void review.noticeEvent(sessionId, { kind: 'claimed', message: notice, turn: acc.turn }).catch(() => {})
          return
        }
        acc.userChars += messageTextChars(data)
        acc.messages.push(data)
        accumulators.set(sessionId, acc)
        return
      }
      if (kind === 'assistant-message') {
        const acc = accumulators.get(sessionId) ?? emptyTurn(0)
        acc.assistantChars += messageTextChars(data?.message)
        acc.messages.push(data?.message)
        accumulators.set(sessionId, acc)
        return
      }
      if (kind === 'tool-call') {
        const acc = accumulators.get(sessionId) ?? emptyTurn(0)
        acc.toolCalls += 1; acc.messages.push({ role: 'tool-call', name: data?.name, id: data?.id ?? data?.callId, arguments: data?.arguments ?? data?.input ?? data?.args })
        const toolName = data?.name
        if (toolName === 'memory') acc.memorySignal = true
        if (toolName === 'skill_manage' || toolName === 'skill') acc.skillSignal = true
        accumulators.set(sessionId, acc)
        return
      }
      if (kind === 'tool-result') { const acc = accumulators.get(sessionId) ?? emptyTurn(0); acc.messages.push({ role: 'tool-result', data }); accumulators.set(sessionId, acc); return }
      if (kind !== 'turn-end') return
      const acc = accumulators.get(sessionId) ?? emptyTurn(0)
      accumulators.delete(sessionId)
      const turn = typeof data?.turn === 'number' ? data.turn : acc.turn
      const reason = recordOf(data?.reason)
      const reasonKind = typeof reason?.kind === 'string' ? reason.kind : 'completed'
      void deliver(sessionId, turn, reasonKind, acc).catch((error: unknown) => {
        try {
          host.diagnostics.record('review', { code: 'auto-review-delivery-failed', detail: error instanceof Error ? error.message : String(error) })
        } catch { /* advisory */ }
      })
    } catch {
      // Event feed failures never escape into the platform dispatcher.
    }
  }
  attachToolEvents(ctx as unknown as Parameters<typeof attachToolEvents>[0], {
    handleEvent: (session, event) => listener(session, event),
  })
  attachReviewInboxEvents(ctx as never, (sessionId, event) => { void review.noticeEvent(sessionId, event).catch(() => {}) })
}
