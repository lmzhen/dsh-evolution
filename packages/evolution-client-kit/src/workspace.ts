/**
 * Read the panel workspace id from the platform's sessions + workspaces services.
 * @module @deepseek-ai/dsh-evolution-client-kit
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'

interface SessionListState {
  readonly byId?: Record<string, { readonly retainedBy?: { readonly mainView?: number } }>
}

interface SessionsSeat {
  readonly list?: { readonly getSnapshot?: () => SessionListState }
}

interface WorkspaceListState {
  readonly items?: readonly {
    readonly workspaceId?: unknown
    readonly sessionIds?: readonly string[]
  }[]
}

interface WorkspacesSeat {
  readonly list?: { readonly getSnapshot?: () => WorkspaceListState }
}

/** The platform's notion of the current main-view session. */
function mainSessionId(seat: SessionsSeat | undefined): string | undefined {
  const byId = seat?.list?.getSnapshot?.()?.byId ?? {}
  for (const [id, row] of Object.entries(byId)) {
    if ((row.retainedBy?.mainView ?? 0) > 0) return id
  }
  return undefined
}

/** Read one optional platform client seat without assuming the context shape. */
function seat(ctx: ClientContext, name: string): unknown {
  const get = (ctx as unknown as { get?: (name: string) => unknown }).get
  return typeof get === 'function' ? get.call(ctx, name) : undefined
}

/**
 * Best-effort current main-view session id; absent/refusing seats leave the panel in local scope.
 * @param ctx - the client context.
 * @returns the main-view session id, or undefined.
 */
export function panelSessionId(ctx: ClientContext): string | undefined {
  try { return mainSessionId(seat(ctx, 'sessions') as SessionsSeat | undefined) } catch { return undefined }
}

/**
 * Best-effort workspace id; a seat that is absent or refuses leaves the panel in local scope.
 * @param ctx - the client context.
 * @returns the current workspace id, or undefined.
 */
export function panelWorkspaceId(ctx: ClientContext): string | undefined {
  const sessionId = panelSessionId(ctx)
  if (sessionId === undefined) return undefined
  try {
    const workspaces = seat(ctx, 'workspaces') as WorkspacesSeat | undefined
    const row = workspaces?.list?.getSnapshot?.()?.items?.find(item => item.sessionIds?.includes(sessionId) === true)
    return typeof row?.workspaceId === 'string' && row.workspaceId.trim() !== '' ? row.workspaceId : undefined
  } catch { return undefined }
}
