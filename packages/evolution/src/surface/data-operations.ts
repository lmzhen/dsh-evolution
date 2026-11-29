/** Read operations for activity/memory/usage domains. */

import type { DiscoveryState } from '../domains/discovery/index.ts'
import type { EvolutionContext } from './context.ts'
import { defineOperation, type OperationDefinition } from './registry.ts'
import { emptyParameters, enumSchema, integerSchema, objectSchema, stringSchema } from './schemas.ts'

export interface MemoryListInput {
  readonly tag?: string
}

export interface ActivityListInput {
  readonly kind?: string
  readonly limit?: number
}

export interface DiscoveryListInput {
  readonly state?: DiscoveryState
}

export function dataOperations(): readonly OperationDefinition<EvolutionContext, unknown, unknown>[] {
  return [
    defineOperation<EvolutionContext, MemoryListInput, { records: unknown }>({
      id: 'memory.list',
      titleKey: 'memory.list.title',
      surfaces: {
        command: { name: '/evolution memory list', fallback: true },
        tool: { name: 'evolution_memory_list', parameters: objectSchema({ tag: stringSchema() }), output: { type: 'object' } },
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
        tool: {
          name: 'evolution_activity_list',
          parameters: objectSchema({ kind: stringSchema(), limit: integerSchema() }),
          output: { type: 'object' },
        },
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
    defineOperation<EvolutionContext, DiscoveryListInput, { sessions: unknown }>({
      id: 'discovery.list',
      titleKey: 'discovery.list.title',
      surfaces: {
        command: { name: '/evolution discovery list', fallback: true },
        tool: {
          name: 'evolution_discovery_list',
          parameters: objectSchema({ state: enumSchema(['running', 'succeeded', 'failed', 'cancelled']) }),
          output: { type: 'object' },
        },
        route: { method: 'GET', path: '/discovery' },
        ui: { panel: 'discovery', action: 'list', labelKey: 'discovery.list.label' },
      },
      async run(context, input) {
        return { sessions: await context.discovery.list(input.state) }
      },
    }),
    defineOperation<EvolutionContext, Record<string, never>, { records: unknown }>({
      id: 'usage.list',
      titleKey: 'usage.list.title',
      surfaces: {
        command: { name: '/evolution usage list', fallback: true },
        tool: { name: 'evolution_usage_list', parameters: emptyParameters(), output: { type: 'object' } },
        route: { method: 'GET', path: '/usage' },
        ui: { panel: 'usage', action: 'list', labelKey: 'usage.list.label' },
      },
      async run(context) {
        return { records: await context.usage.list() }
      },
    }),
  ]
}
