/** Ambient review-route context: the only AsyncLocalStorage instance for pinned/UNKNOWN route attribution. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { UNKNOWN, type ReviewModel } from '../../shared/model-whitelist.ts'
export type { ReviewModel }
export { UNKNOWN }
const store = new AsyncLocalStorage<ReviewModel | undefined>()
export function runWithReviewModel<T>(model: ReviewModel | undefined, fn: () => T): T { return store.run(model, fn) }
/** No ALS context → undefined (never UNKNOWN); UNKNOWN is only set by an aux run without a pinned route. */
export function currentReviewModel(): ReviewModel | undefined { return store.getStore() }
