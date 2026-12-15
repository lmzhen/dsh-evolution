/**
 * `skill-health` capability row (all-only, shipped `disabled: true` in the all bundle): read-only health
 * checks + workbench tab. The health read model is still in progress, so when an operator enables the row
 * it registers a typed unavailable record (never a fake healthy report).
 */
import { runtimeOf, unavailable, type RowContext } from './row-kit.ts'

export const name = 'evolution-skill-health'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  runtimeOf(ctx)
  ctx.provide('evolutionSkillHealth', unavailable('skill-health', 'health read model and workbench tab are not implemented in this scaffold (G3; HealthService pending); the row ships disabled in the all bundle'))
}
