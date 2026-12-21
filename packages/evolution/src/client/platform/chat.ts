import type { ClientContext, UiWorkspaceLike, WorkspacesSeatLike } from './context.ts'

export type ChatStartResult =
  | { readonly ok: true; readonly delivery: 'direct' | 'requested' }
  | { readonly ok: false; readonly reason: 'unavailable' | 'no-workspace' | 'failed' }

export interface ChatPort {
  /** With prompt: append (never keep/drop). Without prompt: open/keep new session. */
  startNewSession(options?: { readonly prompt?: string }): ChatStartResult
  /** Platform workspaces snapshot pre-check; undefined when unreadable. */
  hasUsableWorkspace(): boolean | undefined
}

export function createChatPort(ctx: ClientContext): ChatPort {
  const readWorkspace = (): boolean | undefined => {
    try {
      const workspaces = ctx.get?.('workspaces') as WorkspacesSeatLike | undefined
      const snap = workspaces?.list?.getSnapshot?.()
      if (snap === undefined || typeof snap.phase !== 'string' || !Array.isArray(snap.items)) return undefined
      return snap.phase === 'ready' ? snap.items.length > 0 : undefined
    } catch { return undefined }
  }
  return {
    hasUsableWorkspace: readWorkspace,
    startNewSession(options = {}) {
      let workspace: UiWorkspaceLike | undefined
      try { workspace = ctx.get?.('uiWorkspace') as UiWorkspaceLike | undefined } catch { workspace = undefined }
      if (typeof workspace?.startSession !== 'function') return { ok: false, reason: 'unavailable' }
      const prompt = options.prompt
      if (prompt !== undefined) {
        const usable = readWorkspace()
        if (usable === false) return { ok: false, reason: 'no-workspace' }
        try {
          workspace.startSession(undefined, { prompt, whenDraftExists: 'append' })
          return { ok: true, delivery: 'requested' }
        } catch { return { ok: false, reason: 'failed' } }
      }
      try {
        workspace.startSession(undefined, { whenDraftExists: 'keep' })
        return { ok: true, delivery: 'direct' }
      } catch { return { ok: false, reason: 'failed' } }
    },
  }
}
