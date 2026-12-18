/**
 * `merge` capability row (all + host): assembles the real `MergeService` over the runtime host.
 * DCR-12 retires the model-facing `merge_stage` tool; merge authoring moves to a live-session
 * Job + Proposal. The service and its stage registry remain internally until G8 replaces the
 * authoring path.
 */
import { MergeService } from '../domain/merge/service.ts'
import { JobManager } from '../jobs/manager.ts'
import { createMergeJobAuthorPort, legacyActorFromJob, legacyOriginFromJob } from '../jobs/merge-author-port.ts'
import { EvolutionError } from '../shared/errors.ts'
import { createPlatformSubagentJobPort } from '../jobs/subagent-jobs.ts'
import { createMergeAuxModelPort } from '../platform/merge-aux.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-merge'
export const inject = ['evolution']
export { mergeConfig as Config } from '../platform/config-schema.ts'

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const subagent = createPlatformSubagentJobPort((name) => ctx.get(name))
  let jobs: JobManager | undefined
  let service: MergeService
  if (subagent !== undefined) {
    jobs = new JobManager({
      subagent,
      ...(host.jobStore === undefined ? {} : { store: host.jobStore }),
      proposals: {
        async stageMergeDraft(draft) {
          const run = jobs?.get(draft.runId)
          if (run === undefined || run === null) throw new EvolutionError('RUN_NOT_FOUND', { runId: draft.runId })
          return service.stageMergeJobDraft(draft, legacyActorFromJob(run.actor), legacyOriginFromJob(run.origin))
        },
      },
    })
  }
  const jobAuthor = jobs === undefined ? undefined : createMergeJobAuthorPort(jobs)
  const author = jobAuthor
  const auxModel = createMergeAuxModelPort(host.config, ctx.get('llm'))
  service = new MergeService(domainHost(host), {
    ...(author === undefined ? {} : { author }),
    ...(auxModel === undefined ? {} : { auxModel }),
  })
  ctx.provide('evolutionMerge', service)
}
