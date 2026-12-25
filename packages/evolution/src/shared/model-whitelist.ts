/** Model route identity shared by domain, platform, rows and client (pure; no platform imports). */
export interface ModelRoute { readonly provider: string; readonly model: string }
/** Sentinel for an aux review whose pinned route is absent; never a real route. */
export const UNKNOWN = Symbol.for('evolution.model-whitelist.unknown')
export type ReviewModel = ModelRoute | typeof UNKNOWN
export const routeKey = (route: ModelRoute): string => JSON.stringify([route.provider, route.model])
export function normalizeRoute(raw: unknown): ModelRoute | undefined {
  const r = typeof raw === 'object' && raw !== null ? raw as { provider?: unknown; model?: unknown } : undefined
  if (typeof r?.provider !== 'string' || typeof r?.model !== 'string') return undefined
  const provider = r.provider.trim(); const model = r.model.trim()
  return provider === '' || model === '' ? undefined : { provider, model }
}
/** Set equality over route keys (order/duplicate insensitive), used by the panel dirty/reset rules. */
export function sameRouteSet(a: readonly ModelRoute[], b: readonly ModelRoute[]): boolean {
  const left = new Set(a.map(routeKey)); const right = new Set(b.map(routeKey))
  return left.size === right.size && [...left].every((key) => right.has(key))
}
