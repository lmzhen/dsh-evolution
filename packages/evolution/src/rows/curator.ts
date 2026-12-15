/**
 * `curator` capability row (all + host): the real CuratorService — deterministic lifecycle scan,
 * quality six-factor write-back, archive/consolidate plans through the shared WritePolicy (approval
 * gate + pin/protection same-source), restore plan, reports/state, suppression control, and the
 * optional LLM nomination pass (JSON only; without a live model port it reports typed
 * `NEEDS_LIVE_SESSION` and the deterministic rules still run).
 *
 * `evolutionCurator` is the service itself: `scan/run/pause/status/report/scope/suppressed/
 * suppress/unsuppress/consolidate/restore/healthView/mutations/proposeKeeps/restoreSnapshot`.
 * No whole-tree snapshot and no separate keep-proposal channel exist in 1.0: keep proposals are
 * archive/consolidate TxPlans, recovery is per-tx undo/restore (`proposeKeeps`/`restoreSnapshot`
 * return typed `NOT_IMPLEMENTED`).
 *
 * The platform activity probe (`minIdleHours`) is not wired by this row; with the default
 * `curator.minIdleFailOpen=true` the idle gate fails open (runs proceed), and `false` fails closed
 * (automatic runs skip). A platform adapter can supply `CuratorServiceDeps.activity` later.
 */
import { CuratorService } from '../domain/curator/service.ts'
import { ArchiveService } from '../domain/skills/archive-service.ts'
import { HealthService } from '../domain/skills/health/health.ts'
import { SkillService } from '../domain/skills/skill-service.ts'
import { UsageService } from '../domain/skills/usage-service.ts'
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
  const health = new HealthService(domain, { skill })
  ctx.provide('evolutionCurator', new CuratorService(domain, { skill, usage, archive, health }))
}
