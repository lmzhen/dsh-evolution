/**
 * `review` capability row (all + host): wires the real feedback analyzer (FeedbackService over the shared
 * home; `analyzers.feedback.enabled` is read from the live config). Threat scanning, learning graph,
 * replay and activity are G3 features and register typed unavailable records under `evolutionReview`;
 * the background review loop itself (native/PTC channels, AuxModel, reviewWakeInject) is G3.
 */
import { FeedbackService } from '../domain/skills/feedback-service.ts'
import { runtimeOf, unavailable, type RowContext } from './row-kit.ts'

export const name = 'evolution-review'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const feedback = new FeedbackService(host.home, { config: host.config, now: host.now })
  ctx.provide('evolutionReview', {
    row: 'review',
    status: 'available',
    feedback,
    analyzers: {
      threat: unavailable('review.threat', 'threat analyzer is not implemented in this scaffold (G3)'),
      learningGraph: unavailable('review.learningGraph', 'learning graph is not implemented in this scaffold (G3)'),
      replay: unavailable('review.replay', 'replay is not implemented in this scaffold (G3)'),
      activity: unavailable('review.activity', 'activity audit views are not implemented in this scaffold (G3)'),
    },
  })
}
