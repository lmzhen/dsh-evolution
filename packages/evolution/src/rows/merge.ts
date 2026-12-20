/**
 * `merge` capability row (all + host): assembles the real `MergeService` over the runtime host.
 * DCR-12 retires the model-facing `merge_stage` tool; merge authoring moves to a live-session
 * Job + Proposal. The service and its stage registry remain internally until G8 replaces the
 * authoring path.
 */
import { MergeService } from '../domain/merge/service.ts'
import { JobManager } from '../jobs/manager.ts'
import { createMergeJobAuthorPort } from '../jobs/merge-author-port.ts'
import { createPlatformSubagentJobPort } from '../jobs/subagent-jobs.ts'
import { createMergeAuxModelPort } from '../platform/merge-aux.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-merge'
export const inject = ['evolution']
export { mergeConfig as Config } from '../platform/config-schema.ts'

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const subagent = createPlatformSubagentJobPort((name) => ctx.get(name))
  const jobs = new JobManager({ subagent, ...(host.jobStore === undefined ? {} : { store: host.jobStore }) })
  const author = createMergeJobAuthorPort(jobs)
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
