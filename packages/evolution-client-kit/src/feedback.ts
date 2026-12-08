/**
 * SYS-G13-FEEDBACK: the ONE feedback type for every scoped failure/notice channel in the family.
 *
 * `source` names the read (or the write) the sentence belongs to, so a success can clear only its own
 * scope; `level` says whether the sentence reports a failure, a success or plain information; `text`
 * is the already-localized sentence a reader sees; `failure` keeps the classified transport/business
 * failure when the block needs the shared `FailureBlock`.
 */
import type { RouteFailure } from './generated/route-client.generated.ts'

/** Which scoped channel a feedback belongs to. `undo` is the only WRITE scope. */
export type FeedbackSource = 'list' | 'versions' | 'stats' | 'diff' | 'body' | 'undo'

/** What the sentence reports. */
export type FeedbackLevel = 'failure' | 'success' | 'info'

/** One scoped feedback: who it is about, what it says, and the classified failure behind it. */
export interface Feedback {
  readonly source: FeedbackSource
  readonly level: FeedbackLevel
  /** The reader-facing sentence, already localized. */
  readonly text: string
  /** The classified failure, when the scope renders the shared failure block. */
  readonly failure?: RouteFailure | undefined
}

/**
 * Whether a feedback came from a READ (and may be cleared by a later read success).
 * @param feedback - the feedback.
 * @returns false only for the write scope.
 */
export function isReadFeedback(feedback: Feedback): boolean {
  return feedback.source !== 'undo'
}
