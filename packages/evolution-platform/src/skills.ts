/**
 * The skills implementation half of the family's platform boundary.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SkillSummary } from '@deepseek-ai/dsh-skill'
import type { SkillsPort } from './contract/index.ts'

export type { SkillsPort } from './contract/index.ts'

interface SkillsServiceLike {
  list(options?: { scope?: unknown }): Promise<readonly SkillSummary[]>
  snapshot?(options: { cwd: string; scope?: unknown }): Promise<{ readonly skills: readonly SkillSummary[]; readonly complete: boolean }>
}

/** Resolve the skills port; undefined means the host has no skills service. */
export function skillsPort(ctx: Context): SkillsPort | undefined {
  // platform-declaration anchor: skills is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('skills') as SkillsServiceLike | undefined
  if (service === undefined || typeof service.list !== 'function') return undefined
  return {
    list: (options) => service.list(options),
    snapshot: (options) => {
      if (service.snapshot === undefined) throw new Error('skills service has no snapshot()')
      return service.snapshot(options)
    },
  }
}
