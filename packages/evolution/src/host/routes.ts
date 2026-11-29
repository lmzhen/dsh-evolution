/** Host route adapter: every operation route becomes one platform connection route. */

import type { EvolutionRuntime } from '../runtime/runtime.ts'
import type { RouteRequest } from '../surface/registry.ts'

export interface RouteRequestLike extends RouteRequest {
  readonly body?: unknown
}

export interface RouteRegistrationLike {
  readonly method: 'GET' | 'POST'
  readonly path: string
  handler(request: RouteRequestLike): Promise<unknown>
}

export interface RouteRuntimeLike {
  register(route: RouteRegistrationLike): () => void | Promise<void>
}

/**
 * Register all operation routes through the structural platform connection
 * service. Handlers return the operation result; transport envelope/status
 * mapping belongs to the platform adapter, not this table.
 */
export async function registerEvolutionRoutes(routes: RouteRuntimeLike, runtime: EvolutionRuntime): Promise<() => Promise<void>> {
  const disposers: Array<() => void | Promise<void>> = []
  try {
    for (const route of runtime.operations.project().routes) {
      disposers.push(routes.register({
        method: route.method,
        path: route.path,
        handler: async (request) => await runtime.dispatchRoute({
          method: request.method,
          path: request.path,
          ...(request.query === undefined ? {} : { query: request.query }),
          ...(request.body === undefined ? {} : { body: request.body }),
        }),
      }))
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try { await dispose() } catch { /* preserve the original registration error */ }
    }
    throw error
  }
  return async () => {
    for (const dispose of disposers) {
      try { await dispose() } catch { /* disposal is best-effort */ }
    }
  }
}
