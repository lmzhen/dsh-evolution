/**
 * `evolution-skill-root-migration` row.
 *
 * One async activation step, mounted before any skill provider/write row. It
 * migrates family-owned skills from `<DSH_HOME>/skills` into
 * `<DSH_HOME>/evolution/skills` under the shared home authority, then publishes
 * `evolutionSkillRootReady`. Provider/tool rows inject that marker, so a failed
 * or half-finished migration can never construct a library over a split tree.
 *
 * @module @deepseek-ai/dsh-evolution-skill-discovery/migration
 */
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import { evolutionHome, evolutionRoot } from '@deepseek-ai/dsh-evolution-core'
import { sharedHomeAuthority, type EvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { migrateSkillRoot, rollbackSkillRootMigration } from '@deepseek-ai/dsh-evolution-core/skills'

export const name = 'evolution-skill-root-migration'
export const inject = ['evolutionIo'] as const

/** The marker provider/tool rows wait on; it exists only after a successful migration. */
export interface EvolutionSkillRootReady {
  readonly oldRoot: string
  readonly newRoot: string
  readonly moved: number
  readonly skipped: boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    evolutionSkillRootReady: EvolutionSkillRootReady
  }
}

interface EvolutionIoSeat {
  whenReady(): Promise<void>
  provider(): EvolutionIo
}

export interface Config {
  /** Preflight: compute and log the migration plan without writing or providing ready. */
  readonly dryRun?: boolean
  /** Recovery: roll the manifest back to the old root, then restart without this flag. */
  readonly rollback?: boolean
}

export const Config: z<Config> = z.object({
  dryRun: z.boolean().default(false),
  rollback: z.boolean().default(false),
})

export interface MigrationOptions {
  /** Test seam: override the roots; production reads the environment roots. */
  readonly oldRoot?: string
  readonly newRoot?: string
}

/**
 * Run the migration. Idempotent: an existing manifest/empty old root completes
 * without writing. Collisions fail the activation, leaving provider rows
 * pending.
 */
export async function runSkillRootMigration(ctx: Context, options: MigrationOptions = {}): Promise<EvolutionSkillRootReady> {
  const seat = (ctx as Context & { evolutionIo: EvolutionIoSeat }).evolutionIo
  await seat.whenReady()
  const io = seat.provider()
  const oldRoot = options.oldRoot ?? join(evolutionRoot(), 'skills')
  const newRoot = options.newRoot ?? join(evolutionHome(), 'skills')
  const authority = sharedHomeAuthority({ home: evolutionHome() })
  const { plan, result } = await migrateSkillRoot(io, oldRoot, newRoot, async body => await authority.runExclusive('tree', body))
  ctx.logger.info(
    'evolution-skill-root-migration: moved %d family skill entries from %s to %s (%d left for the platform)',
    result.moved.length,
    oldRoot,
    newRoot,
    result.left.length,
  )
  return { oldRoot, newRoot, moved: result.moved.length, skipped: plan.alreadyMigrated }
}

export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const seat = (ctx as Context & { evolutionIo: EvolutionIoSeat }).evolutionIo
  await seat.whenReady()
  const io = seat.provider()
  const oldRoot = join(evolutionRoot(), 'skills')
  const newRoot = join(evolutionHome(), 'skills')
  const authority = sharedHomeAuthority({ home: evolutionHome() })
  if (config.rollback === true) {
    const restored = await authority.runExclusive('tree', async () => await rollbackSkillRootMigration(io, newRoot))
    ctx.logger.warn('evolution-skill-root-migration: rolled back %d entries to %s; restart without rollback to migrate again', restored.restored.length, oldRoot)
    return
  }
  if (config.dryRun === true) {
    const { plan } = await migrateSkillRoot(io, oldRoot, newRoot, async body => await authority.runExclusive('tree', body), { dryRun: true })
    ctx.logger.info('evolution-skill-root-migration: dry-run plan: move=%s leave=%s collision=%s', plan.entries.filter(e => e.action === 'move').map(e => e.name).join(',') || '-', plan.entries.filter(e => e.action === 'leave').map(e => e.name).join(',') || '-', plan.collisions.map(e => e.name).join(',') || '-')
    return
  }
  const ready = await runSkillRootMigration(ctx, { oldRoot, newRoot })
  ctx.provide('evolutionSkillRootReady', ready)
}



