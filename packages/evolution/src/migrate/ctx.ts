/** Shared import context for the per-domain importers. */
import { isWithin } from '../shared/paths.ts'
import { posixRel } from './fsutil.ts'
import type { PlanBuilder } from './model.ts'
import type { MigrateRoots } from './paths.ts'
import type { OldGeneration, StoreV2Read } from './store-v2.ts'

export interface ImportContext { roots: MigrateRoots; store: StoreV2Read; generation: OldGeneration; b: PlanBuilder; now: number; data: any[] }

/** Report-friendly path label: relative to `<DSH_HOME>` when inside, absolute otherwise. */
export function labelFor(ctx: ImportContext, abs: string): string {
  return isWithin(ctx.roots.dshHome, abs) ? posixRel(ctx.roots.dshHome, abs) : abs
}
