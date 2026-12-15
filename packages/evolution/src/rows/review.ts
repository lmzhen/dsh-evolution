/**
 * `review` capability row (all + host): the real ReviewService (trigger/debt planning, in-process
 * aux review run over injected ports, completion events/artifact/run, analyzer report) plus the
 * G1b FeedbackService and the learning-graph/replay read models as analyzers (10 §6.5).
 *
 * `evolutionReview` shape: `{row, status, review, feedback, analyzers, analyze(), view(), reviewPrompt}`.
 * - `feedback` is the G1b FeedbackService (unchanged); `view()` returns the JSON-able read model
 *   `{enabled, mode, settings, state, lastRun, findings, quality, warnings, generatedAt}` for
 *   `review.view`; `analyze()` returns the full analyzer report (threat/feedback/quality/citations/
 *   health/learningGraph/replay/activity).
 * - `analyzers` exposes each analyzer's live switch (existing config keys only); the optional LLM
 *   aux channel is NOT wired to a platform model here — `review.run()` returns typed
 *   `NEEDS_LIVE_SESSION` until a platform adapter supplies the frozen boundary + model/tool ports
 *   (DCR-G3-CUR-2; native/PTC adapters are G4/G5 platform work).
 */
import { FeedbackService } from '../domain/skills/feedback-service.ts'
import { HealthService } from '../domain/skills/health/health.ts'
import { GraphService } from '../domain/skills/learning-graph.ts'
import { ReplayService } from '../domain/skills/replay.ts'
import { analyzerSwitches } from '../domain/review/analyzers.ts'
import { reviewPrompt } from '../domain/review/prompts.ts'
import { ReviewService } from '../domain/review/service.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-review'
export const inject = ['evolution']
export { reviewConfig as Config } from '../platform/config-schema.ts'

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const domain = domainHost(host)
  const feedback = new FeedbackService(host.home, { config: host.config, now: host.now })
  const health = new HealthService(domain)
  const graph = new GraphService(domain)
  const replay = new ReplayService(domain)
  const review = new ReviewService(domain, { health, feedback, graph, replay })
  const switches = (): ReturnType<typeof analyzerSwitches> => analyzerSwitches(host.config)
  ctx.provide('evolutionReview', {
    row: 'review',
    status: 'available',
    review,
    feedback,
    analyzers: {
      get threat() { return { enabled: switches().threat } },
      get feedback() { return { enabled: switches().feedback } },
      get quality() { return { enabled: switches().quality } },
      get citations() { return { enabled: switches().citations } },
      get health() { return { enabled: switches().health } },
      get learningGraph() { return { enabled: switches().learningGraph, service: graph } },
      get replay() { return { enabled: switches().replay, service: replay } },
      get activity() { return { enabled: switches().activity } },
    },
    analyze: () => review.analyze(),
    view: () => review.view(),
    reviewPrompt,
    /** True while an in-process aux review executes for this session (review-channel tool events don't bump usage). */
    isReviewSession: (sessionId: string) => review.isReviewRunActive(sessionId),
  })
}
