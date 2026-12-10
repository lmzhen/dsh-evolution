/**
 * The one subscription surface for platform events.
 *
 * Consumers keep the platform's typed `on` signature, but reach it through this
 * adapter instead of holding a raw `Context` solely to call `ctx.on`. That keeps
 * the family's platform contact points enumerable (G05/API-3-01) and leaves
 * payload interpretation at the owning domain boundary.
 */
import type { Context, Events } from '@deepseek-ai/cordis'

/** The event subscription face; identical to the platform's own generic `on`. */
export interface PlatformEvents {
  readonly on: Context['on']
}

/** The platform event dispatch modes declared in the authored event contract. */
export type EventMode = 'emit' | 'waterfall' | 'serial' | 'parallel' | 'bail'

/**
 * Subscribe with a local boundary. The wrapper is the C2 owner for handler
 * failures: advisory and degraded policies log and return; required rethrows.
 */
export function onEvent<K extends keyof Events>(
  ctx: Context,
  name: K,
  mode: EventMode,
  handler: Events[K],
  policy?: 'required' | 'advisory' | 'optional-degraded' | 'domain-error',
): () => void
export function onEvent(
  ctx: Context,
  name: string,
  mode: EventMode,
  handler: (...args: never[]) => unknown,
  policy?: 'required' | 'advisory' | 'optional-degraded' | 'domain-error',
): () => void
export function onEvent(
  ctx: Context,
  name: string,
  mode: EventMode,
  handler: (...args: any[]) => unknown,
  policy: 'required' | 'advisory' | 'optional-degraded' | 'domain-error' = mode === 'waterfall' ? 'required' : 'advisory',
): () => void {
  const guarded = (...args: unknown[]) => {
    const report = (error: unknown) => {
      ctx.logger.warn('event "' + name + '" (' + mode + ') handler failed: ' + (error instanceof Error ? error.message : String(error)))
      if (policy === 'required') throw error
      return undefined
    }
    try {
      const value = handler(...args)
      if (value !== undefined && typeof (value as Promise<unknown>).then === 'function') {
        return (value as Promise<unknown>).catch(report)
      }
      return value
    } catch (error) {
      return report(error)
    }
  }
  return (ctx.on as unknown as (event: string, listener: (...args: unknown[]) => unknown) => () => void)(name, guarded)
}

/** Emit a family event; listener failures are logged and never roll back the producer. */
export function emitEvent(ctx: Context, name: string, ...args: unknown[]): void {
  try {
    ;(ctx.emit as unknown as (event: string, ...payload: unknown[]) => void)(name, ...args)
  } catch (error) {
    ctx.logger.warn('event "' + name + '" producer was isolated from a listener failure: ' + (error instanceof Error ? error.message : String(error)))
  }
}

/**
 * @param ctx - composition context.
 * @returns the family's single platform event subscription face.
 */
export function platformEvents(ctx: Context): PlatformEvents {
  return { on: ctx.on.bind(ctx) }
}
