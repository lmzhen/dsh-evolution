/**
 * `merge` capability row (all + host): assembles the real `MergeService` over the runtime host.
 * DCR-12 retires the model-facing `merge_stage` tool; merge authoring runs as a live-session
 * Agency task whose submitted result is staged as a Proposal.
 */
import { MergeService } from '../domain/merge/service.ts'
import { createAgencyRuntime, createMergeTaskAuthorPort, rowEventSubscribe } from '../agency/index.ts'
import { createMergeAuxModelPort } from '../platform/merge-aux.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-merge'
export const inject = ['evolution']
export { mergeConfig as Config } from '../platform/config-schema.ts'

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const runtime = createAgencyRuntime({
    get: (name) => ctx.get(name),
    on: rowEventSubscribe(ctx),
    ...(host.runStore === undefined ? {} : { store: host.runStore }),
  })
  ctx.effect?.(() => () => runtime.dispose())
  const author = createMergeTaskAuthorPort(runtime)
  let service: MergeService
  const auxModel = {
    available: () => createMergeAuxModelPort(host.config, ctx.get('llm')) !== undefined,
    async review(input: { prompt: string; skillMd: string; supportFiles: Array<{ path: string; content: string }> }) {
      const live = createMergeAuxModelPort(host.config, ctx.get('llm'))
      return live === undefined ? { ok: false as const, reason: 'AUX_UNAVAILABLE: merge aux model is not configured' } : live.review(input)
    },
  }
  service = new MergeService(domainHost(host), {
    author,
    auxModel,
    verifyOperatorSession: (sessionId) => {
      const agents = ctx.get('agents') as { get?: (id: string) => unknown } | undefined
      return typeof agents?.get === 'function' && agents.get(sessionId) !== undefined
    },
  })
  ctx.provide('evolutionMerge', service)
}
