/**
 * `maintenance` capability row (all + host): the real MaintenanceService (deterministic facts,
 * health snapshot/drift, the three DB reachability readings, report artifact/event/run,
 * single-flight/cooldown, handoff payload, cancel) and the `maintenance_probe` model tool
 * (13 signals; same calculators as the facts block; read-only).
 *
 * `evolutionMaintenance` is the service itself: `probe/facts/run/status/report/latestReport/
 * cancel/handoff/reachability/settings`.
 * The `maintenance_probe` tool is registered through `ctx.inject(['tools'], ...)` like the other
 * rows: rows never import platform packages or Node builtins — they call the public
 * `tools.register(definition)` structural surface and bind the disposer to the row effect
 * (HMR-safe). Reachability is DB-measured only: history content, report artifacts and archive
 * packages (rows cannot read the filesystem; the old backup-tree reading has no 1.0 analogue).
 */
import { HealthService } from '../domain/skills/health/health.ts'
import { PROBE_SIGNALS } from '../domain/skills/health/health-model.ts'
import { MaintenanceService } from '../domain/ops/maintenance.ts'
import { domainHost, registerToolSafely, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-maintenance'
export const inject = ['evolution']
export { maintenanceConfig as Config } from '../platform/config-schema.ts'

interface ToolRegistryLike {
  register(tool: unknown): (() => void) | void
}

const MAINTENANCE_PROBE_DESCRIPTION = 'Read-only deep-dive into maintenance scan signals: library-level group/cluster membership or per-skill detail (line numbers, pointer gaps, narrow shapes, stamp samples). Machine-derived from the same calculators as the facts block — never introduces new evidence ids. Output is JSON detail.'

const MAINTENANCE_PROBE_PARAMETERS = {
  type: 'object',
  properties: {
    signal: {
      type: 'string',
      enum: [...PROBE_SIGNALS],
      description: 'Maintenance signal to explain (one of the 13 probe signals).',
    },
    target: {
      type: 'string',
      description: 'Skill name for skill-level signals (required for stamp_density/body_size/dup_heading/overlong_line/pointer_missing/citation_resolution/demand/narrow_name/description_chars/quality_low).',
    },
  },
  required: ['signal'],
  additionalProperties: false,
} as const

const MAINTENANCE_PROBE_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    signal: { type: 'string' },
    target: { type: 'string' },
    detail: { type: 'array', items: { type: 'string' } },
  },
  required: ['signal', 'detail'],
} as const

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const domain = domainHost(host)
  const service = new MaintenanceService(domain, { health: new HealthService(domain) })
  ctx.provide('evolutionMaintenance', service)
  ctx.inject?.(['tools'], (scope) => {
    const registry = scope.get('tools') as ToolRegistryLike | undefined
    if (registry === undefined || typeof registry.register !== 'function') return
    const tool = {
      name: 'maintenance_probe',
      timeoutMs: service.settings().probeTimeoutMs,
      description: MAINTENANCE_PROBE_DESCRIPTION,
      parameters: MAINTENANCE_PROBE_PARAMETERS,
      output: {
        schema: MAINTENANCE_PROBE_OUTPUT,
        render: (args: unknown, value: unknown): Array<{ type: 'text'; text: string }> => {
          const detail = (value as { detail?: unknown } | null | undefined)?.detail
          const lines = Array.isArray(detail) ? detail.filter((item): item is string => typeof item === 'string') : []
          const signal = (args as { signal?: unknown } | null | undefined)?.signal
          return [{ type: 'text', text: lines.length > 0 ? lines.join('\n') : `no detail for signal ${typeof signal === 'string' && signal !== '' ? signal : '(unknown)'}` }]
        },
      },
      isConcurrencySafe: (): boolean => true,
      execute: async (args: unknown): Promise<{ signal: string; target?: string; detail: string[] }> => {
        const input = (typeof args === 'object' && args !== null ? args : {}) as { signal?: unknown; target?: unknown }
        const signal = typeof input.signal === 'string' ? input.signal : ''
        const target = typeof input.target === 'string' && input.target !== '' ? input.target : undefined
        const result = service.probe(signal, target)
        return { signal: result.signal, ...(result.target === undefined ? {} : { target: result.target }), detail: result.detail }
      },
    }
    registerToolSafely(scope, host.diagnostics, 'maintenance_probe', () => tool, (registered) => registry.register(registered))
  })
}
