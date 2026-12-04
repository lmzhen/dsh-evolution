/**
 * The one subscription surface for platform events.
 *
 * Consumers keep the platform's typed `on` signature, but reach it through this
 * adapter instead of holding a raw `Context` solely to call `ctx.on`. That keeps
 * the family's platform contact points enumerable (G05/API-3-01) and leaves
 * payload interpretation at the owning domain boundary.
 */
import type { Context } from '@deepseek-ai/cordis'

/** The event subscription face; identical to the platform's own generic `on`. */
export interface PlatformEvents {
  readonly on: Context['on']
}

/**
 * @param ctx - composition context.
 * @returns the family's single platform event subscription face.
 */
export function platformEvents(ctx: Context): PlatformEvents {
  return { on: ctx.on.bind(ctx) }
}
