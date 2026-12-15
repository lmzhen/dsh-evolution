/**
 * The skills implementation half of the family's platform boundary.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SkillRegistry } from '@deepseek-ai/dsh-skill'
import type { SkillsPort } from './contract/index.ts'

export type { SkillsPort } from './contract/index.ts'

/** Resolve the skills port; undefined means the host has no skills service. */
export function skillsPort(ctx: Context): SkillsPort | undefined {
  // platform-declaration anchor: skills is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('skills') as Partial<SkillRegistry> | undefined
  if (service === undefined || typeof service.list !== 'function') return undefined
  const list = service.list.bind(service)
  const snapshot = service.snapshot?.bind(service)
  return {
    list: (options) => list(options as unknown as Parameters<SkillRegistry['list']>[0]),
    snapshot: (options) => {
      if (snapshot === undefined) throw new Error('skills service has no snapshot()')
      return snapshot(options as unknown as Parameters<SkillRegistry['snapshot']>[0])
    },
  }
}
