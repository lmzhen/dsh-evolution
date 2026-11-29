/** Read operations for activity/memory/usage domains. */

import type { EvolutionContext } from './context.ts'
import { defineOperation, type OperationDefinition } from './registry.ts'

export interface MemoryListInput {
  readonly tag?: string
}

export interface ActivityListInput {
  readonly kind?: string
  readonly limit?: number
}

export function dataOperations(): readonly OperationDefinition<EvolutionContext, unknown, unknown>[] {
  return [
    defineOperation<EvolutionContext, MemoryListInput, { records: unknown }>({
      id: 'memory.list',
      titleKey: 'memory.list.title',
      surfaces: {
        command: { name: '/evolution memory list', fallback: true },
        tool: { name: 'evolution_memory_list' },
        route: { method: 'GET', path: '/memory' },
        ui: { panel: 'memory', action: 'list', labelKey: 'memory.list.label' },
      },
      async run(context, input) {
        return { records: await context.memory.list({ ...(input.tag === undefined ? {} : { tag: input.tag }) }) }
      },
    }),
    defineOperation<EvolutionContext, ActivityListInput, { events: unknown }>({
      id: 'activity.list',
      titleKey: 'activity.list.title',
      surfaces: {
        command: { name: '/evolution activity list', fallback: true },
        tool: { name: 'evolution_activity_list' },
        route: { method: 'GET', path: '/activity' },
        ui: { panel: 'activity', action: 'list', labelKey: 'activity.list.label' },
      },
      async run(context, input) {
        return {
          events: await context.activity.list({
            ...(input.kind === undefined ? {} : { kind: input.kind }),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          }),
        }
      },
    }),
    defineOperation<EvolutionContext, Record<string, never>, { records: unknown }>({
      id: 'usage.list',
      titleKey: 'usage.list.title',
      surfaces: {
        command: { name: '/evolution usage list', fallback: true },
        tool: { name: 'evolution_usage_list' },
        route: { method: 'GET', path: '/usage' },
        ui: { panel: 'usage', action: 'list', labelKey: 'usage.list.label' },
      },
      async run(context) {
        return { records: await context.usage.list() }
      },
    }),
  ]
}
