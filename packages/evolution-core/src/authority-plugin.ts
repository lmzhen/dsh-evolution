import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import { evolutionHome } from './state-store.ts'
import { MutationAuthority } from './mutation-authority.ts'


declare module '@deepseek-ai/cordis' {
  interface Context {
    evolutionMutationAuthority: MutationAuthority
  }
}

/** Deployment opt-in: use per-target cross-process locks for keyed skill writes. */
export interface Config {
  readonly keyedSkillLocks: boolean
}

export const Config: Schema<Config> = z.object({
  keyedSkillLocks: z.boolean().default(false),
})

export const name = 'evolution-authority'
export { inject } from './authority-plugin.inject.generated.ts'

/** Expose the single home/run-fenced mutation authority to domain packages. */
export async function apply(ctx: Context, config: Config = { keyedSkillLocks: false }): Promise<void> {
  await ctx.evolutionIo.whenReady()
  const authority = new MutationAuthority({
    io: ctx.evolutionIo.provider(),
    home: evolutionHome(),
    keyed: config.keyedSkillLocks === true,
  })
  ctx.provide('evolutionMutationAuthority', authority)
}
