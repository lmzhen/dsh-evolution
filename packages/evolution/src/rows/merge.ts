/**
 * `merge` capability row (all + host): assembles the real `MergeService` over the runtime host
 * and registers the model-facing `merge_stage` tool. No business logic lives here — candidates,
 * target policy, authoring inputs/stage, plan build/validation, apply/undo and read models are
 * `domain/merge/**`; the row only wires the service + tool (through the structural Cordis
 * context, since rows may not import platform packages) and disposes the in-memory stage
 * registry with the row.
 *
 * Authoring needs a live parent session to run the authoring child that calls `merge_stage`;
 * this row wires no live-parent author port, so `runAuthoring` returns a typed
 * `NEEDS_LIVE_SESSION` instead of faking a model/author (10 §6.6). `evolutionMerge` exposes the
 * command/route service surface (`run`, `view`, `rows`, `body`, `history`, `decision`).
 */
import { MergeService } from '../domain/merge/service.ts'
import { createMergeStageTool } from '../domain/merge/stage-tool.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-merge'
export const inject = ['evolution']
export { mergeConfig as Config } from '../platform/config-schema.ts'

interface ToolsLike {
  register(tool: unknown): (() => void) | void
}

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const service = new MergeService(domainHost(host))
  ctx.provide('evolutionMerge', service)
  ctx.effect?.(() => () => service.dispose())
  ctx.inject?.(['tools'], (scope) => {
    const tools = scope.get('tools') as ToolsLike | undefined
    if (tools === undefined || typeof tools.register !== 'function') return
    const tool = createMergeStageTool({
      registry: service.stages,
      diagnose: (exec) => service.stages.snapshot(exec),
    })
    scope.effect?.(() => {
      const dispose = tools.register(tool)
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    })
  })
}
