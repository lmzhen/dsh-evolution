/** Normalize platform session readers into ModelRoute|null for tool-gate attribution (structural; no platform imports). */
import type { ModelRoute } from '../../shared/model-whitelist.ts'
import { normalizeRoute } from '../../shared/model-whitelist.ts'

export interface SessionProjectionLike { readonly get?: (name: string) => unknown }
export interface SessionLike { readonly requestHeader?: () => unknown }
interface ProjectionServiceLike {
  getProjections?: (session: unknown, names: readonly string[]) => { readonly values?: Record<string, unknown> }
}
export interface HeaderLike { readonly config?: { readonly provider?: unknown; readonly model?: unknown }; readonly provider?: unknown; readonly model?: unknown }

/** `get('sessionProjections').getProjections(session,['modelSelection']).values.modelSelection.lastUsed`. */
export function readLastUsed(get: (name: string) => unknown, session: unknown): ModelRoute | undefined {
  try {
    if (typeof session !== 'object' || session === null) return undefined
    const service = get('sessionProjections') as ProjectionServiceLike | undefined
    const projections = typeof service?.getProjections === 'function' ? service.getProjections(session, ['modelSelection']) : undefined
    const values = projections?.values as { modelSelection?: { lastUsed?: unknown } } | undefined
    return normalizeRoute(values?.modelSelection?.lastUsed)
  } catch { return undefined }
}

/** `session.requestHeader()` is rc5 `EpochHeader {config:{provider,model}}`; normalize, never pass it raw. */
export function readRequestHeader(session: unknown): ModelRoute | undefined {
  try {
    if (typeof session !== 'object' || session === null) return undefined
    const fn = (session as SessionLike).requestHeader
    if (typeof fn !== 'function') return undefined
    const header = fn.call(session) as HeaderLike | undefined
    const source = header?.config ?? header
    return normalizeRoute(source)
  } catch { return undefined }
}
