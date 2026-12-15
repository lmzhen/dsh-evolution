/**
 * The Host data-plane contract + Fetch-shaped helpers every family route surface shares (W1/W6).
 *
 * WHY THIS IS IN evolution-platform: HOST_ROUTES is the ONE path table (clients are generated from it),
 * and the response/body helpers are thin platform-Request utilities. This is the family's platform
 * adapter package, so the host data-plane contract lives here rather than in the kernel (23-03).
 *
 * The loopback fence that used to live here is GONE (G4): trust, browser auth and owner admission are
 *
 * Layering: pure transport. Nothing here knows about skills, approvals, curators or route tables.
 * @module @deepseek-ai/dsh-evolution-platform/http-routes
 */

import type { Context } from '@deepseek-ai/cordis'
import type { EvolutionPlatform } from './service.ts'
import { connectionPort } from './connection.ts'
import type { ConnectionPort, ConnectionRoute } from './contract/index.ts'

/** Local record guard: the transport layer imports nothing from the kernel. */
function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null) return false
  if (typeof value !== 'object') return false
  return !Array.isArray(value)
}

/** Largest request body a family route accepts; a bigger one reads as "no body" (400 from the handler). */
export const MAX_REQUEST_BODY_BYTES = 64 * 1024

/**
 * Read one JSON request body that must be an OBJECT, bounded.
 * @param request - the platform Fetch Request handed to a route.
 * @param maxBytes - the body bound (defaults to MAX_REQUEST_BODY_BYTES).
 * @returns the body as a plain object, or null when it is absent, oversized, not JSON, or not an object.
 */
export async function readJsonObject(
  request: Request,
  maxBytes: number = MAX_REQUEST_BODY_BYTES,
): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) return null
  const buffer = await request.arrayBuffer()
  if (buffer.byteLength > maxBytes || buffer.byteLength === 0) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(buffer))
  } catch {
    return null
  }
  return isRecord(parsed) ? parsed : null
}

// ---------------------------------------------------------------------------------------------------
// Host data-plane contract (G0 freeze; G4 implements registration and the three-package migration).
// ---------------------------------------------------------------------------------------------------

export type HttpMethod = 'GET' | 'HEAD' | 'POST'

export type HostRoutePath = `/api/dsh-evolution/${string}`

export interface HostRouteSpec {
  readonly path: HostRoutePath
  readonly methods: readonly HttpMethod[]
  readonly requestBody: 'buffered' | 'streaming'
}

/** One host route as the connection fetch registry sees it (fetch is the contract shape). */
export type ConnectionFetchRoute = HostRouteSpec & Pick<ConnectionRoute, 'fetch'>

export interface DecisionAudit {
  readonly channel: 'connection.fetch' | 'command'
  readonly principal: 'owner'
  readonly deploymentAllowsRemote: boolean
}

export const HOST_ROUTES = {
  approval: {
    pending: '/api/dsh-evolution/approval/pending',
    preview: '/api/dsh-evolution/approval/preview',
    approve: '/api/dsh-evolution/approval/approve',
    reject: '/api/dsh-evolution/approval/reject',
    release: '/api/dsh-evolution/approval/release',
    restage: '/api/dsh-evolution/approval/restage',
  },
  skillHistory: {
    skills: '/api/dsh-evolution/skill-history/skills',
    versions: '/api/dsh-evolution/skill-history/versions',
    diff: '/api/dsh-evolution/skill-history/versions/diff',
    body: '/api/dsh-evolution/skill-history/versions/body',
    undo: '/api/dsh-evolution/skill-history/undo',
    health: '/api/dsh-evolution/skill-history/health',
    stats: '/api/dsh-evolution/skill-history/stats',
  },
  skillHealth: {
    rows: '/api/dsh-evolution/skill-health/rows',
  },
  merge: {
    view: '/api/dsh-evolution/merge/view',
    rows: '/api/dsh-evolution/merge/rows',
    body: '/api/dsh-evolution/merge/body',
    history: '/api/dsh-evolution/merge/history',
    decision: '/api/dsh-evolution/merge/decision',
  },
  diagnostics: {
    view: '/api/dsh-evolution/diagnostics',
  },

} as const

export type HostSurface =
  | { readonly available: true; readonly allowsRemoteAuthorities: boolean }
  | { readonly available: false; readonly code: 'E-325'; readonly reason: 'connection-missing' | 'service-absent' }

/** Resolve through the platform port, then the single adapter. The old raw
 * `ctx.connection` fallback duplicated connectionPort's probing and skipped its
 * REGISTER_REQUIRED message (API1-10). */
function connectionFor(ctx: Context): ConnectionPort | undefined {
  const platform = ctx.get('evolutionPlatform') as EvolutionPlatform | undefined
  return platform?.ports?.connection ?? connectionPort(ctx)
}

export function hostSurface(ctx: Context): HostSurface {
  const port = connectionFor(ctx)
  if (port === undefined) return { available: false, code: 'E-325', reason: 'connection-missing' }
  return { available: true, allowsRemoteAuthorities: port.allowsRemoteAuthorities }
}

interface InjectingContext {
  inject(names: readonly string[], run: (scope: Context) => void): void
  effect(run: () => () => void, label?: string): unknown
}

/**
 * Register the family host surface on the platform's exact-route carrier.
 *
 * The platform owns admission (Host/Origin hygiene + browserAuth + exact-route owner peer) and the
 * disposer is bound to the CALLING fiber, not the connection service: the connection service can
 * outlive a reloaded family fiber, so the family must release its own registrations on dispose.
 * Routes carry the audit snapshot taken at registration time (deployment-level facts only — the
 * exact-route handler receives a Request, not the peer identity).
 */
export function registerHostRoutes(
  owner: Context,
  build: (audit: DecisionAudit) => readonly ConnectionFetchRoute[],
): void {
  const injecting = owner as unknown as Partial<InjectingContext>
  if (typeof injecting.inject !== 'function') throw new Error('host routes require a context that owns inject()')
  injecting.inject(['connection'], (scope: Context) => {
    const connection = connectionFor(scope)
    const audit: DecisionAudit = {
      channel: 'connection.fetch',
      principal: 'owner',
      deploymentAllowsRemote: connection?.allowsRemoteAuthorities === true,
    }
    const routes = build(audit)
    for (const route of routes) {
      if (!route.path.startsWith('/api/dsh-evolution/')) {
        throw new Error('host route path must carry the /api/dsh-evolution/ prefix: ' + route.path)
      }
    }
    const effect = (scope as unknown as { effect?: InjectingContext['effect'] }).effect
    if (typeof effect !== 'function') throw new Error('connection scope has no effect() to own the registration')
    // Phase 0 #3 (W11): 0.2.2-rc.0 is not a published line for @deepseek-ai/dsh; the earliest
    // installable platform (rc.1) always carries connection.fetch. A missing register is an
    // assembly error, not a reason to fall back to a loopback webserver bridge — that bridge was
    // the second admission path the audit found (G4 had already deleted the fence it duplicated).
    if (connection === undefined) {
      throw new Error('connection.fetch.register() is required to register family host routes (platform >= 0.2.2-rc.1); no fallback admission path exists')
    }
    const register = connection.register.bind(connection)
    effect.call(scope, () => {
      const disposers: Array<() => Promise<void>> = []
      try {
        for (const route of routes) disposers.push(register(route))
      } catch (error) {
        for (const dispose of disposers) { void Promise.resolve(dispose()).catch(error => { owner.logger.warn('evolution-host-routes: rollback disposer failed: ' + (error instanceof Error ? error.message : String(error))) }) }
        throw error
      }
      return () => {
        for (const dispose of disposers) {
          void Promise.resolve(dispose()).catch(error => { owner.logger.warn('evolution-host-routes: disposer failed: ' + (error instanceof Error ? error.message : String(error))) })
        }
      }
    }, 'evolution-host-routes')
  })
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

export function methodNotAllowed(allowed: readonly HttpMethod[]): Response {
  // A1-06: every other family route answers `{ok,code,message}`; a bare
  // `{error}` made the 405 the one shape a client could not branch on.
  return new Response(JSON.stringify({ ok: false, code: 'method-not-allowed', message: 'method not allowed; allowed: ' + allowed.join(', ') }), {
    status: 405,
    headers: { 'content-type': 'application/json; charset=utf-8', allow: allowed.join(', ') },
  })
}




