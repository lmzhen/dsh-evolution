/**
 * `skill-search` capability row (all-only): the real SkillSearchService read model (MiniSearch index over
 * publishable skill rows, domain mode via the domain map artifact, per-view cache). The `skill_search`
 * model tool and `/skill-domain` command registration are G3; `config.searchEnabled` / `config.mode` stay
 * in the bundle patch for that wiring. `evolutionSearch` exposes the executable service now.
 */
import { SkillSearchService } from '../domain/skills/search-service.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-skill-search'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  ctx.provide('evolutionSearch', new SkillSearchService(domainHost(host)))
}
