/**
 * `curator` capability row (all + host): the real CuratorService — deterministic lifecycle scan,
 * quality six-factor write-back, archive/consolidate plans through the shared WritePolicy (approval
 * gate + pin/protection same-source), restore plan, reports/state, suppression control, and the
 * optional LLM nomination pass (JSON only; without a live model port it reports typed
 * `NEEDS_LIVE_SESSION` and the deterministic rules still run).
 *
 * `evolutionCurator` is the service itself: `scan/run/pause/status/report/scope/suppressed/
 * suppress/unsuppress/consolidate/restore/healthView/mutations`.
 * No whole-tree snapshot and no separate keep-proposal channel exist in 1.0: keep proposals are
 * archive/consolidate TxPlans, recovery is per-tx undo/restore (retired typed stubs removed).
 *
 * The platform activity probe (`minIdleHours`) is not wired by this row; with the default
 * `curator.minIdleFailOpen=true` the idle gate fails open (runs proceed), and `false` fails closed
 * (automatic runs skip). A platform adapter can supply `CuratorServiceDeps.activity` later.
 */
import { CuratorService } from '../domain/curator/service.ts'
import { ArchiveService } from '../domain/skills/archive-service.ts'
import { SkillService } from '../domain/skills/skill-service.ts'
import { UsageService } from '../domain/skills/usage-service.ts'
import { readCuratorSettings } from '../domain/curator/settings.ts'
import { createCuratorModelPort } from '../platform/curator-model.ts'
import { JobManager } from '../jobs/manager.ts'
import { createPlatformSubagentJobPort } from '../jobs/subagent-jobs.ts'
import { runSessionJob, type SessionJobOptions } from '../jobs/session-job.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-curator'
export const inject = ['evolution']
export { curatorConfig as Config } from '../platform/config-schema.ts'

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const domain = domainHost(host)
  const skill = new SkillService(domain)
  const usage = new UsageService(domain)
  const archive = new ArchiveService(domain)
  const model = {
    complete(input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }) {
      const live = createCuratorModelPort(host.config, ctx.get('llm'))
      return live === undefined ? Promise.reject(new Error('curator model unavailable: no live llm service')) : live.complete(input)
    },
  }
  const service = new CuratorService(domain, { skill, usage, archive, model })
  ctx.provide('evolutionCurator', service)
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
  // DCR-12: automatic pass timer. The service's own gates enforce the configured interval,
  // pause state and idle gate; this tick only honors the live enabled/autoStart switches.
  ctx.effect?.(() => {
    const timer = setInterval(() => {
      const settings = readCuratorSettings(host.config)
      if (!settings.enabled || !settings.autoStart) return
      void service.run().catch(() => {})
    }, 60_000)
    const unref = (timer as { unref?: () => void }).unref
    if (typeof unref === 'function') unref.call(timer)
    return () => clearInterval(timer)
  })
}
