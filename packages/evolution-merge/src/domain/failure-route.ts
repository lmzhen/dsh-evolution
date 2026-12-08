/**
 * The ONE failure route for merge outcomes (S5-8).
 *
 * SYS-G8-ERRORS (P1-11): the route table moved into the single error
 * vocabulary (`domain/error-vocabulary.ts`) so the ledger route, the unit
 * codes and the HTTP rendering cannot drift. This module keeps the historical
 * import face.
 */
export { failureRouteOf, type MergeFailureRoute } from './error-vocabulary.ts'
