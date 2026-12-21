/**
 * The single explicit browser transport adapter (DCR-G4-5). This is the ONLY file in `src/client/**`
 * allowed to touch `globalThis.fetch`; api/store/views reach the network exclusively through the
 * injected `Transport` port in `transport.ts`.
 *
 * Carrier order (resolved per call, so a late page hook still wins):
 *  1. the platform's documented page global `window.__DSH_TRANSPORT__.fetch` (the
 *     `ClientTransportHooks` carrier used by shells such as the worker preview), when it is a
 *     function;
 *  2. otherwise the page's own `globalThis.fetch` — in the served web app the exact routes are
 *     same-origin `POST /api/evolution/v1/*` JSON requests admitted by the cookie jar, and
 *     `callRoute` sends `credentials: 'same-origin'` + `content-type: application/json`.
 * No other private global is read. When neither carrier exists (a bare shell / non-browser test
 * environment) `createBrowserTransport()` returns `undefined`, the seat is not provided, and the
 * UI keeps its typed, localized `TRANSPORT_UNAVAILABLE` state instead of pretending to be offline.
 */
import type { FetchInitLike, FetchLike, FetchResponseLike, Transport } from './core/transport.ts'

/** Structural view of the platform's page-global transport hooks (`ClientTransportHooks.fetch`). */
interface PlatformTransportHooks {
  readonly fetch?: unknown
}

interface PageGlobals {
  readonly window?: { readonly __DSH_TRANSPORT__?: PlatformTransportHooks }
  readonly __DSH_TRANSPORT__?: PlatformTransportHooks
  readonly fetch?: unknown
}

/**
 * Resolve the browser carrier at call time: platform hook fetch first, then the page's own fetch.
 * Exposed for tests; `createBrowserTransport` is the intended entry point.
 */
export function resolveBrowserFetch(): FetchLike | undefined {
  const scope = globalThis as PageGlobals
  const hooks = scope.window?.__DSH_TRANSPORT__ ?? scope.__DSH_TRANSPORT__
  const hookFetch = hooks?.fetch
  if (typeof hookFetch === 'function') {
    const invoke = hookFetch as (input: string, init: FetchInitLike) => Promise<FetchResponseLike>
    return (input, init) => invoke(input, init)
  }
  if (typeof globalThis.fetch === 'function') {
    return (input, init) => globalThis.fetch(input, init)
  }
  return undefined
}

/**
 * Build the default browser transport for the `evolutionClientTransport` seat, or `undefined` when
 * this environment has no fetch carrier at all (then `apply` provides no seat and every call stays
 * the typed `TRANSPORT_UNAVAILABLE` failure). The returned carrier shape is fetch-compatible; the
 * client's `callRoute` adds the exact path, JSON body, headers and `credentials: 'same-origin'`.
 */
export function createBrowserTransport(): Transport | undefined {
  if (resolveBrowserFetch() === undefined) return undefined
  return {
    fetch: (input, init) => {
      const carrier = resolveBrowserFetch()
      if (carrier === undefined) throw new TypeError('evolution: no browser fetch carrier is available')
      return carrier(input, init)
    },
  }
}
