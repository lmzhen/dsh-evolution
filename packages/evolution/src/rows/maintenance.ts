/**
 * `maintenance` capability row (all + host): the real MaintenanceService (deterministic facts,
 * health snapshot/drift, reachability readings, report artifact/event/run, single-flight/cooldown,
 * handoff payload, cancel). DCR-12 retires the `maintenance_probe` model tool; the same read
 * capability remains through `skill_manage inspect` / Diagnosis / maintenance facts. Handoff on
 * settle is delivered as a one-shot normal system-prompt section.
 */
import { HealthService } from '../domain/skills/health/health.ts'
import { MaintenanceService } from '../domain/ops/maintenance.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-maintenance'
export const inject = ['evolution']
export { maintenanceConfig as Config } from '../platform/config-schema.ts'

const HANDOFF_TTL_MS = 24 * 60 * 60 * 1000

interface SystemPromptLike {
  section(definition: {
    name: string
    order: number
    interpolate?: boolean
    text: () => string
  }): (() => void) | void
}

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const domain = domainHost(host)
  let pendingHandoff: { prompt: string; at: number } | null = null
  const service = new MaintenanceService(domain, {
    health: new HealthService(domain),
    onHandoff: (handoff) => { pendingHandoff = { prompt: handoff.prompt, at: host.now() } },
  })
  ctx.provide('evolutionMaintenance', service)
  ctx.inject?.(['systemPrompt'], (scope) => {
    const systemPrompt = scope.get('systemPrompt') as SystemPromptLike | undefined
    if (systemPrompt === undefined || typeof systemPrompt.section !== 'function') return
    let dispose: (() => void) | void
    try {
      dispose = systemPrompt.section({
        name: 'evolution-maintenance-handoff',
        order: 710,
        interpolate: false,
        text: () => {
          const pending = pendingHandoff
          pendingHandoff = null
          if (pending === null || host.now() - pending.at > HANDOFF_TTL_MS) return ''
          return pending.prompt
        },
      })
    } catch (error) {
      try {
        host.diagnostics.record('maintenance', { code: 'system-prompt-register-failed', detail: error instanceof Error ? error.message : String(error) })
      } catch { /* advisory */ }
      return
    }
    if (typeof dispose === 'function') scope.effect?.(() => dispose)
  })
}
