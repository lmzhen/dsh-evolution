/**
 * The diagnostics card's data face (W7 S7): ONE request to `HOST_ROUTES.diagnostics.view` through the
 * GENERATED route client, and the state the card renders.
 *
 * G13: the state is the client-kit five-state base (`SYS-G13-STATES`): loading/ready/failed plus the
 * `refreshing` modifier that keeps the last view while a re-read is in flight, and `lastFailure` for a
 * refresh that failed behind a readable view. `empty`/`blocked` never occur for this read.
 *
 * The Host route is the SAME `buildDoctorView` the CLI prints (W6/W8), so this client owns no facts
 * and no computation — it only renders.
 * @module @deepseek-ai/dsh-evolution-ui/panels/settings/client/diagnostics-state
 */
import { ROUTES } from '@deepseek-ai/dsh-evolution-client-kit/generated/routes'
import { requestJson, type RouteAnswer, type RouteFailure } from '@deepseek-ai/dsh-evolution-client-kit/generated/route-client'
import type { DiagnosticsView } from '@deepseek-ai/dsh-evolution-client-kit/generated/contracts'
import type { LoadableState } from '@deepseek-ai/dsh-evolution-client-kit'

/** What the card renders: the view, or the classified failure that kept it from arriving. */
export type DiagnosticsState = LoadableState<DiagnosticsView, RouteFailure>

/** The one call the card makes. */
export interface DiagnosticsApi {
  view(): Promise<RouteAnswer<DiagnosticsView>>
}

/**
 * Build the diagnostics face over one fetch implementation.
 * @param doFetch - the browser fetch, or a spec stub.
 */
export function createDiagnosticsApi(doFetch: typeof fetch = fetch): DiagnosticsApi {
  return {
    view: async () => await requestJson<DiagnosticsView>(doFetch, ROUTES.diagnostics.view, { headers: { accept: 'application/json' } }),
  }
}
