/**
 * SYS-G8-ERRORS (P1-11): the ONE merge error vocabulary.
 *
 * Every code list that used to live in its own layer is declared here once:
 * the unit-transaction codes (`unit-protocol.ts`), the schema4/state block
 * codes (`schema4.ts`, `state-bootstrap.ts`), the failure→ledger route
 * (`failure-route.ts`) and the HTTP status the host route renders
 * (`merge-routes.ts`). Rendering stays at the CLI edge (`domain/errors.ts`);
 * nothing classifies an outcome by message text.
 */

/** The unit transaction's typed refusal vocabulary. */
export const UNIT_ERROR_CODES = [
  'unit-plan-missing',
  'unit-conflict',
  'unit-committed',
  'unit-prepare-failed',
  'unit-commit-failed',
  'unit-claim-failed',
  'unit-fence-failed',
  'unit-run-inactive',
  'unit-rollback-blocked',
  'target-changed',
  'source-changed',
  'support-changed',
] as const
export type UnitErrorCode = typeof UNIT_ERROR_CODES[number]

/** The schema4 read gate's block codes. */
export const V4_BLOCK_CODES = [
  'merge-state-normalize-required',
  'merge-state-migration-required',
  'merge-state-v4-required',
  'merge-state-forward-only',
  'merge-state-needs-repair',
] as const
export type V4BlockCode = typeof V4_BLOCK_CODES[number]

/** The legacy-state migration gate's block codes. */
export const STATE_BLOCK_CODES = [
  'merge-state-migration-required',
  'merge-state-migration-blocked',
  'merge-state-needs-repair',
  'merge-state-forward-only',
] as const
export type StateBlockCode = typeof STATE_BLOCK_CODES[number]

/** What a merge failure code does to the ledger row (one owner: S5-8). */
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
  if (code === 'source-gone') return { kind: 'remove', code: 'source-gone' }
  if (code === 'commit-failed' || code === 'validation-failed') return { kind: 'report-only' }
  return { kind: 'record' }
}

/**
 * The code → HTTP status rows the host route renders. A code with no row is a
 * caller/request failure (400). Host-availability and blocked-state codes are
 * 503; an explicit invocation conflict is 409; missing resources are 404.
 */
export const MERGE_HTTP_STATUS: Readonly<Record<string, number>> = {
  'E-305': 409,
  'E-323': 503,
  'E-325': 404,
  'merge-not-ready': 503,
  'merge-state-blocked': 503,
  'merge-bad-query': 400,
  'merge-body-not-found': 404,
}

/**
 * Render one merge code as an HTTP status.
 * @param code - the merge failure code.
 * @param fallback - status for codes that are plain bad requests (default 400).
 * @returns the HTTP status.
 */
export function httpStatusOf(code: string, fallback = 400): number {
  return MERGE_HTTP_STATUS[code] ?? fallback
}
