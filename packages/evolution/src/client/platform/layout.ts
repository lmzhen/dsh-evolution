import type { ClientContext, LayoutSeatLike } from './context.ts'

export interface LayoutPort {
  selectPanel(id: string): boolean
}

export function createLayoutPort(ctx: ClientContext): LayoutPort {
  let cached: LayoutSeatLike | undefined
  const resolve = (): LayoutSeatLike | undefined => {
    if (cached !== undefined) return cached
    try { return ctx.get?.('layout') as LayoutSeatLike | undefined } catch { return undefined }
  }
  try { const initial = ctx.get?.('layout') as LayoutSeatLike | undefined; if (initial !== undefined) cached = initial } catch { /* absent */ }
  ctx.inject?.(['layout'], (scoped) => {
    const next = (scoped as { layout?: LayoutSeatLike }).layout ?? (ctx.get?.('layout') as LayoutSeatLike | undefined)
    cached = next
    return () => { cached = undefined }
  })
  return {
    selectPanel(id) {
      const layout = resolve()
      if (typeof layout?.selectPanel !== 'function') return false
      try { layout.selectPanel(id); return true } catch { return false }
    },
  }
}
