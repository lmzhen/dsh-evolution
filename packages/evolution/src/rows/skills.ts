/**
 * `skills` capability row (all + host): SkillService read model over the shared home, plus — when the
 * platform `skills` registry service is present and `skills.catalog.enabled` is not false — the real
 * SkillProviderAdapter + RevisionWatcher. The bundle patches set `catalog.enabled=false` for host, so
 * the host form registers no provider and the platform `skill` tool sees no family skills.
 *
 * Provider wiring goes through the structural context only (rows may not import @deepseek-ai/*):
 * `ctx.inject(['skills'], scope => ...)` is the public Cordis way to wait for the registry; the
 * registration is disposed with the row. The usage read/subscription model is G3.
 */
import { ProviderRowsReader } from '../domain/skills/provider-rows.ts'
import { SkillService } from '../domain/skills/skill-service.ts'
import { RevisionWatcher } from '../domain/skills/revision-watcher.ts'
import { SkillProviderAdapter } from '../platform/skill-provider.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-skills'
export const inject = ['evolution']

interface SkillRegistryLike {
  registerProvider(create: (control: { signal: AbortSignal; invalidate: () => void }) => unknown): (() => void) | void
}

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const domain = domainHost(host)
  ctx.provide('evolutionSkills', new SkillService(domain))
  if (host.config.get<unknown>('skills.catalog.enabled') === false) return
  ctx.inject?.(['skills'], (scope) => {
    const registry = scope.get('skills') as SkillRegistryLike | undefined
    if (registry === undefined || typeof registry.registerProvider !== 'function') return
    const provider = new SkillProviderAdapter({ source: new ProviderRowsReader(domain), sync: host.home, diagnostics: host.diagnostics })
    scope.effect?.(() => {
      let invalidate: (() => void) | undefined
      const register = registry.registerProvider((control) => {
        invalidate = control.invalidate
        provider.attachControl(control)
        return provider
      })
      const watcher = new RevisionWatcher({
        contentRevision: () => host.home.contentRevision(),
        invalidate: () => invalidate?.(),
        subscribe: (listener) => host.home.subscribe(listener),
        diagnostics: host.diagnostics,
      })
      watcher.start()
      return () => {
        watcher.dispose()
        if (typeof register === 'function') register()
      }
    })
  })
}
