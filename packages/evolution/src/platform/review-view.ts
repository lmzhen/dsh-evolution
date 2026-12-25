/** review.view assembly: feedback reads, degraded fallback and the row-provided whitelist view (platform-local). */
import type { ReviewViewData, ReviewViewPayload } from '../shared/contract.ts'
import { serviceOf } from './op-kit.ts'
import type { ApiDeps } from './routes.ts'

export function feedbackViewOf(deps: ApiDeps): ReviewViewData['feedback'] {
  if (typeof deps.feedback.qualityRows === 'function') {
    return deps.feedback.qualityRows().map((row) => ({
      target: row.skillId, positive: row.positive, negative: row.negative, score: row.score, warn: row.warn,
      ...(row.lastNote !== undefined ? { note: row.lastNote } : {}),
    }))
  }
  return deps.feedback.aggregate().map((row) => {
    const quality = deps.feedback.quality(row.skillId)
    return { target: row.skillId, positive: row.positive, negative: row.negative, score: quality.score, warn: quality.warn, ...(row.lastNote !== undefined ? { note: row.lastNote } : {}) }
  })
}
function degradedReviewView(now: number): ReviewViewPayload {
  return { enabled: false, mode: 'aux', settings: {} as ReviewViewPayload['settings'], state: { sessions: [], count: 0, persisted: false }, lastRun: null, findings: [], quality: [], warnings: [], generatedAt: now, degraded: true }
}
export async function reviewViewOf(deps: ApiDeps): Promise<ReviewViewData> {
  let feedback: ReviewViewData['feedback'] = []; let feedbackDegraded = false
  try { feedback = feedbackViewOf(deps) } catch { feedback = []; feedbackDegraded = true }
  let view: ReviewViewPayload; let degraded = false
  const svc = serviceOf<{ view(): ReviewViewPayload; viewWithWhitelist?(): Promise<ReviewViewPayload> }>(deps, 'evolutionReview')
  try {
    view = typeof svc.viewWithWhitelist === 'function' ? await svc.viewWithWhitelist() : await Promise.resolve(svc.view())
  } catch { view = degradedReviewView(deps.now()); degraded = true }
  return { feedback, ...(feedbackDegraded ? { feedbackDegraded: true } : {}), view: degraded ? { ...view, degraded: true } : view }
}
