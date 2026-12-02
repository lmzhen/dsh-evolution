/**
 * The ONE failure route for merge outcomes (S5-8).
 *
 * The scan path, the round-2 outcome recorder and the authoring path all need
 * the same answer to "what does this failure code do to the ledger row?".
 * Keeping that answer here stops the three call sites from growing their own
 * code lists (the M2-04 class of drift).
 */
export type MergeFailureRoute =
  | { readonly kind: 'skip-limit'; readonly reason: 'merge-over-limit' }
  | { readonly kind: 'terminal'; readonly code: 'target-taken' | 'source-changed' }
  | { readonly kind: 'remove'; readonly code: 'source-gone' }
  | { readonly kind: 'report-only' }
  | { readonly kind: 'record' }

/**
 * Route one merge failure code.
 * @param code - the failure code from the authoring/commit stage.
 * @returns the ledger action shared by every merge caller.
 */
export function failureRouteOf(code: string): MergeFailureRoute {
  if (code === 'merge-over-limit' || code === 'limit') return { kind: 'skip-limit', reason: 'merge-over-limit' }
  if (code === 'target-changed' || code === 'target-taken') return { kind: 'terminal', code: 'target-taken' }
  if (code === 'source-changed' || code === 'support-changed') return { kind: 'terminal', code: 'source-changed' }
  if (code === 'source-gone' || code === 'source-missing') return { kind: 'remove', code: 'source-gone' }
  if (code === 'commit-failed' || code === 'validation-failed') return { kind: 'report-only' }
  return { kind: 'record' }
}
