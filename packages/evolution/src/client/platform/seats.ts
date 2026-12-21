import type { ClientContext, LocaleSeat } from './context.ts'
import type { Lang } from '../i18n/rows.ts'
import { normalizeLang } from '../i18n/index.ts'

export interface LanguageReader {
  subscribe(listener: () => void): () => void
  current(): Lang
}

export interface SessionSeatLike {
  list?: { getSnapshot?(): { byId?: Record<string, { retainedBy?: { mainView?: number } }> } }
}

export function readSeat<T>(ctx: ClientContext, key: 'slots' | 'locale'): T | undefined {
  const direct = (ctx as unknown as Record<string, unknown>)[key]
  if (direct !== undefined && direct !== null) return direct as T
  try { return typeof ctx.get === 'function' ? ctx.get.call(ctx, key) as T | undefined : undefined } catch { return undefined }
}

export function createLanguageReader(locale: LocaleSeat): LanguageReader {
  return {
    subscribe(listener) {
      try { return locale.subscribe?.(listener) ?? (() => {}) } catch { return () => {} }
    },
    current() {
      let active: string | undefined
      try { active = locale.getLocale?.().active } catch { active = undefined }
      return normalizeLang(active)
    },
  }
}

export function createSessionIdReader(ctx: ClientContext): () => string | undefined {
  return () => {
    try {
      const sessions = ctx.get?.('sessions') as SessionSeatLike | undefined
      const byId = sessions?.list?.getSnapshot?.().byId ?? {}
      for (const [id, session] of Object.entries(byId)) {
        if ((session.retainedBy?.mainView ?? 0) > 0) return id
      }
    } catch { /* unavailable */ }
    return undefined
  }
}
