/** Row-to-Runtime bridge: bind a capability row's Cordis event subscription for the global agent/created listener. */
import type { EventSubscribe } from './outcome-tool.ts'

export interface EventSourceLike {
  on?(name: string, listener: (...args: never[]) => unknown, options?: unknown): unknown
}

export function rowEventSubscribe(ctx: EventSourceLike): EventSubscribe | undefined {
  if (typeof ctx.on !== 'function') return undefined
  return (name, listener, options) => ctx.on!(name, listener as never, options)
}
