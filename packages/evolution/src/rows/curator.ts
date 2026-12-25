/**
 * `curator` capability row (all + host): deterministic lifecycle, archive/consolidate plans,
 * optional model nomination and the independent condense service. Both model steps share one
 * whitelist governance gate (off = legacy path; on = all/route checked; skip never calls the model).
 */
import { readCuratorSettings } from '../domain/curator/settings.ts'
import { JobManager } from '../jobs/manager.ts'
import { createPlatformSubagentJobPort } from '../jobs/subagent-jobs.ts'
import { runSessionJob, type SessionJobOptions } from '../jobs/session-job.ts'
import { createCuratorWiring } from './curator-wiring.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-curator'
export const inject = ['evolution']
export { curatorConfig as Config } from '../platform/config-schema.ts'

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const wiring = createCuratorWiring(ctx, host, domainHost(host))
  ctx.provide('evolutionCurator', wiring.service)
  ctx.provide('evolutionCondense', wiring.condense)
  const subagent = createPlatformSubagentJobPort((name) => ctx.get(name))
  const jobs = new JobManager({ subagent, ...(host.jobStore === undefined ? {} : { store: host.jobStore }) })
  ctx.provide('evolutionCuratorJobs', {
    runNominate: async (skillIds: readonly string[], opts: SessionJobOptions): Promise<{ readonly ok: true; readonly text: string } | { readonly ok: false; readonly code: string; readonly params: Record<string, unknown> }> => {
      const outcome = await runSessionJob(jobs, 'curator.nominate', { skillIds }, opts)
      if (!outcome.ok) return outcome
      const output = outcome.result as { summary?: unknown; nominations?: unknown } | undefined
      if (typeof output?.summary !== 'string' || !Array.isArray(output.nominations)) {
        return { ok: false, code: 'JOB_OUTPUT_INVALID', params: { kind: 'curator.nominate', runId: outcome.runId } }
      }
      const lines = [output.summary]
      for (const raw of output.nominations) {
        const nomination = raw as { skillId?: unknown; action?: unknown; reason?: unknown }
        lines.push(`- ${String(nomination.action ?? 'action')} ${String(nomination.skillId ?? '?')}: ${String(nomination.reason ?? '')}`)
      }
      return { ok: true, text: `整理提名完成（${outcome.runId}）：\n${lines.join('\n')}` }
    },
  })
  // DCR-12 auto tick: settings read and run are inside one catch so a broken config is an existing-style
  // ignored tick (no model call, no write, no MODEL_WHITELIST skip).
  ctx.effect?.(() => {
    const timer = setInterval(() => {
      try {
        const settings = readCuratorSettings(host.config)
        if (!settings.enabled || !settings.autoStart) return
        void wiring.service.run().catch(() => {})
      } catch { /* existing failure semantics: ignore tick */ }
    }, 60_000)
    const unref = (timer as { unref?: () => void }).unref
    if (typeof unref === 'function') unref.call(timer)
    return () => clearInterval(timer)
  })
}
