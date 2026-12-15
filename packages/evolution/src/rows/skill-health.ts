/**
 * `skill-health` capability row (all-only; the bundle patch ships the row `disabled: true`; host
 * never mounts it): the real HealthService read model (snapshot / drift facts / rows / probe /
 * assessHealth over the shared home — same calculators as `maintenance_probe` and the curator
 * health view). `evolutionSkillHealth` is the HealthService itself:
 * `snapshot()/drift()/rows()/probe()/assessHealth()`; `assessHealth().scan` carries the real scan
 * completeness (`complete`/`partial`, unreadable/supportUnknown/supportIncomplete/reasons).
 *
 * A disabled row registers nothing at all: the host only calls `apply` when the row is enabled by
 * the profile patch, and when enabled it never fakes a healthy report (unreadable rows stay
 * `unreadable`; absent inputs stay `null`/`unknown`).
 */
import { HealthService } from '../domain/skills/health/health.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-skill-health'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  ctx.provide('evolutionSkillHealth', new HealthService(domainHost(host)))
}
