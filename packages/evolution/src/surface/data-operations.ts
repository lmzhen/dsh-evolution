/** Read operations for activity/memory/usage domains. */

import type { ActivityEvent } from '../domains/activity/index.ts'
import type { DiscoveryCandidate, DiscoverySession, DiscoveryState } from '../domains/discovery/index.ts'
import type { MemoryRecord } from '../domains/memory/index.ts'
import type { UsageRecord } from '../domains/usage/index.ts'
import type { EvolutionContext } from './context.ts'
import { defineOperation, type OperationDefinition } from './registry.ts'
import { arraySchema, emptyParameters, enumSchema, integerSchema, objectSchema, stringSchema } from './schemas.ts'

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

export interface ActivityAppendInput {
  readonly kind: string
  readonly message?: string
  readonly data?: unknown
  readonly opId: string
}

export interface DiscoveryStartInput {
  readonly opId: string
}

export interface DiscoveryFinishInput {
  readonly id: string
  readonly state: 'succeeded' | 'failed' | 'cancelled'
  readonly candidates?: readonly DiscoveryCandidate[]
  readonly error?: string
  readonly opId: string
}

export interface MemoryCreateInput {
  readonly title: string
  readonly body: string
  readonly tags?: readonly string[]
  readonly opId: string
}

export interface UsageIncrementInput {
  readonly key: string
  readonly delta: number
  readonly opId: string
}

export function dataOperations(): readonly OperationDefinition<EvolutionContext, unknown, unknown>[] {
  return [
    defineOperation<EvolutionContext, MemoryListInput, { records: unknown }>({
      id: 'memory.list',
      titleKey: 'memory.list.title',
      surfaces: {
        command: { name: '/evolution memory list', fallback: true },
        tool: {
          name: 'evolution_memory_list',
      group: 'core',
      access: 'read',
          parameters: objectSchema({ tag: stringSchema() }),
          output: objectSchema({ records: arraySchema({ type: 'object' }) }, ['records']),
        },
        route: { method: 'GET', path: '/memory' },
        ui: { panel: 'memory', action: 'list', labelKey: 'memory.list.label' },
      },
      parseRoute(request) {
        const tag = request.query?.tag
        return tag === undefined ? {} : { tag }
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
      group: 'telemetry',
      access: 'read',
          parameters: objectSchema({ kind: stringSchema(), limit: integerSchema() }),
          output: objectSchema({ events: arraySchema({ type: 'object' }) }, ['events']),
        },
        route: { method: 'GET', path: '/activity' },
        ui: { panel: 'activity', action: 'list', labelKey: 'activity.list.label' },
      },
      parseRoute(request) {
        const kind = request.query?.kind
        const limitText = request.query?.limit
        const limit = limitText === undefined ? undefined : Number(limitText)
        return {
          ...(kind === undefined ? {} : { kind }),
          ...(limit === undefined ? {} : { limit }),
        }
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
      group: 'discovery',
      access: 'read',
          parameters: objectSchema({ state: enumSchema(['running', 'succeeded', 'failed', 'cancelled']) }),
          output: objectSchema({ sessions: arraySchema({ type: 'object' }) }, ['sessions']),
        },
        route: { method: 'GET', path: '/discovery' },
        ui: { panel: 'discovery', action: 'list', labelKey: 'discovery.list.label' },
      },
      parseRoute(request) {
        const state = request.query?.state
        return state === undefined ? {} : { state: state as DiscoveryState }
      },
      async run(context, input) {
        return { sessions: await context.discovery.list(input.state) }
      },
    }),
    defineOperation<EvolutionContext, ActivityAppendInput, { event: ActivityEvent }>({
      id: 'activity.append',
      titleKey: 'activity.append.title',
      surfaces: {
        tool: {
          name: 'evolution_activity_append',
      group: 'telemetry',
          parameters: objectSchema({
            kind: stringSchema(),
            message: stringSchema(),
            data: { type: 'object', additionalProperties: true },
            opId: stringSchema(),
          }, ['kind', 'opId']),
          output: objectSchema({ event: { type: 'object' } }, ['event']),
        },
        route: { method: 'POST', path: '/activity/append' },
        ui: { panel: 'activity', action: 'append', labelKey: 'activity.append.label' },
      },
      async run(context, input) {
        return {
          event: await context.activity.append({
            kind: input.kind,
            ...(input.message === undefined ? {} : { message: input.message }),
            ...(input.data === undefined ? {} : { data: input.data }),
          }, { opId: input.opId }),
        }
      },
    }),
    defineOperation<EvolutionContext, DiscoveryStartInput, { session: DiscoverySession }>({
      id: 'discovery.start',
      titleKey: 'discovery.start.title',
      surfaces: {
        tool: {
          name: 'evolution_discovery_start',
      group: 'discovery',
          parameters: objectSchema({ opId: stringSchema() }, ['opId']),
          output: objectSchema({ session: { type: 'object' } }, ['session']),
        },
        route: { method: 'POST', path: '/discovery/start' },
        ui: { panel: 'discovery', action: 'start', labelKey: 'discovery.start.label' },
      },
      async run(context, input) {
        return { session: await context.discovery.start({ opId: input.opId }) }
      },
    }),
    defineOperation<EvolutionContext, DiscoveryFinishInput, { session: DiscoverySession }>({
      id: 'discovery.finish',
      titleKey: 'discovery.finish.title',
      surfaces: {
        tool: {
          name: 'evolution_discovery_finish',
      group: 'discovery',
          parameters: objectSchema({
            id: stringSchema(),
            state: enumSchema(['succeeded', 'failed', 'cancelled']),
            candidates: arraySchema(objectSchema({
              key: stringSchema(),
              name: stringSchema(),
              sessions: integerSchema(),
              score: { type: 'number' },
            }, ['key', 'name', 'sessions'])),
            error: stringSchema(),
            opId: stringSchema(),
          }, ['id', 'state', 'opId']),
          output: objectSchema({ session: { type: 'object' } }, ['session']),
        },
        route: { method: 'POST', path: '/discovery/finish' },
        ui: { panel: 'discovery', action: 'finish', labelKey: 'discovery.finish.label' },
      },
      async run(context, input) {
        return {
          session: await context.discovery.finish(input.id, {
            state: input.state,
            ...(input.candidates === undefined ? {} : { candidates: input.candidates }),
            ...(input.error === undefined ? {} : { error: input.error }),
          }, { opId: input.opId }),
        }
      },
    }),
    defineOperation<EvolutionContext, MemoryCreateInput, { record: MemoryRecord }>({
      id: 'memory.create',
      titleKey: 'memory.create.title',
      surfaces: {
        tool: {
          name: 'evolution_memory_create',
      group: 'core',
          parameters: objectSchema({
            title: stringSchema(),
            body: stringSchema(),
            tags: arraySchema(stringSchema()),
            opId: stringSchema(),
          }, ['title', 'body', 'opId']),
          output: objectSchema({ record: { type: 'object' } }, ['record']),
        },
        route: { method: 'POST', path: '/memory/create' },
        ui: { panel: 'memory', action: 'create', labelKey: 'memory.create.label' },
      },
      async run(context, input) {
        return {
          record: await context.memory.create({
            title: input.title,
            body: input.body,
            ...(input.tags === undefined ? {} : { tags: input.tags }),
          }, { opId: input.opId }),
        }
      },
    }),
    defineOperation<EvolutionContext, UsageIncrementInput, { record: UsageRecord }>({
      id: 'usage.increment',
      titleKey: 'usage.increment.title',
      surfaces: {
        tool: {
          name: 'evolution_usage_increment',
      group: 'telemetry',
          parameters: objectSchema({
            key: stringSchema(),
            delta: integerSchema(),
            opId: stringSchema(),
          }, ['key', 'delta', 'opId']),
          output: objectSchema({ record: { type: 'object' } }, ['record']),
        },
        route: { method: 'POST', path: '/usage/increment' },
        ui: { panel: 'usage', action: 'increment', labelKey: 'usage.increment.label' },
      },
      async run(context, input) {
        return { record: await context.usage.increment(input.key, input.delta, { opId: input.opId }) }
      },
    }),
    defineOperation<EvolutionContext, Record<string, never>, { records: unknown }>({
      id: 'usage.list',
      titleKey: 'usage.list.title',
      surfaces: {
        command: { name: '/evolution usage list', fallback: true },
        tool: {
          name: 'evolution_usage_list',
      group: 'telemetry',
      access: 'read',
          parameters: emptyParameters(),
          output: objectSchema({ records: arraySchema({ type: 'object' }) }, ['records']),
        },
        route: { method: 'GET', path: '/usage' },
        ui: { panel: 'usage', action: 'list', labelKey: 'usage.list.label' },
      },
      async run(context) {
        return { records: await context.usage.list() }
      },
    }),
  ]
}
