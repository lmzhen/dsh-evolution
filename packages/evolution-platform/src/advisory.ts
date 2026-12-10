/**
 * C2 advisory task boundary: a fire-and-forget task always ends in a warning,
 * never in an unhandled rejection. This is the sanctioned replacement for a
 * bare `void asyncFn()`.
 */
import type { Context } from '@deepseek-ai/cordis'

export interface AdvisoryCounters {
  readonly label: string
  readonly failures: number
}

const counters = new WeakMap<Context, Map<string, number>>()

/** Run an advisory task, counting and logging failures without rejecting. */
export function spawnAdvisory(ctx: Context, label: string, task: () => Promise<unknown> | unknown): void {
  void Promise.resolve()
    .then(task)
    .catch(error => {
      let map = counters.get(ctx)
      if (map === undefined) { map = new Map(); counters.set(ctx, map) }
      map.set(label, (map.get(label) ?? 0) + 1)
      ctx.logger.warn('advisory "' + label + '" failed: ' + (error instanceof Error ? error.message : String(error)))
    })
}

/** Read the advisory failure counter for diagnostics. */
export function advisoryFailures(ctx: Context, label: string): number {
  return counters.get(ctx)?.get(label) ?? 0
}
