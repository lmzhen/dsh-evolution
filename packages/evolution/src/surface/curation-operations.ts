/** Curation operations over CurationService. */

import type { CurationState } from '../domains/curation/index.ts'
import type { EvolutionContext } from './context.ts'
import { defineOperation, type OperationDefinition } from './registry.ts'
import { parseJsonCommandInput } from './command-input.ts'
import { arraySchema, enumSchema, objectSchema, stringSchema } from './schemas.ts'

export interface CurationListInput {
  readonly state?: CurationState
}

export interface CurationCreateInput {
  readonly kind: string
  readonly title: string
  readonly payload?: unknown
  readonly opId: string
}

export interface CurationDecideInput {
  readonly id: string
  readonly state: 'approved' | 'rejected' | 'expired'
  readonly reason?: string
  readonly opId: string
}

export interface CurationApplyInput {
  readonly id: string
  readonly opId: string
}

export function curationOperations(): readonly OperationDefinition<EvolutionContext, unknown, unknown>[] {
  return [
    defineOperation<EvolutionContext, CurationListInput, { items: unknown }>({
      id: 'curation.list',
      titleKey: 'curation.list.title',
      surfaces: {
        command: { name: '/evolution curation list', fallback: true },
        tool: {
          name: 'evolution_curation_list',
      group: 'maintenance',
      access: 'read',
          parameters: objectSchema({ state: enumSchema(['pending', 'approved', 'rejected', 'expired', 'applied']) }),
          output: objectSchema({ items: arraySchema({ type: 'object' }) }, ['items']),
        },
        route: { method: 'GET', path: '/curation' },
        ui: { panel: 'curation', action: 'list', labelKey: 'curation.list.label' },
      },
      parseRoute(request) {
        const state = request.query?.state
        return state === undefined ? {} : { state: state as CurationState }
      },
      async run(context, input) {
        return { items: await context.curation.list(input.state) }
      },
    }),
    defineOperation<EvolutionContext, CurationCreateInput, { item: unknown }>({
      id: 'curation.create',
      titleKey: 'curation.create.title',
      surfaces: {
        command: { name: '/evolution curation create', fallback: true },
        tool: {
          name: 'evolution_curation_create',
      group: 'maintenance',
          parameters: objectSchema({
            kind: stringSchema(),
            title: stringSchema(),
            payload: { type: 'object', additionalProperties: true },
            opId: stringSchema(),
          }, ['kind', 'title', 'opId']),
          output: objectSchema({ item: { type: 'object' } }, ['item']),
        },
        route: { method: 'POST', path: '/curation/create' },
        ui: { panel: 'curation', action: 'create', labelKey: 'curation.create.label' },
      },
      parseCommand(args, raw) {
        return parseJsonCommandInput(args, raw) as unknown as CurationCreateInput
      },
      async run(context, input) {
        return {
          item: await context.curation.create({
            kind: input.kind,
            title: input.title,
            ...(input.payload === undefined ? {} : { payload: input.payload }),
          }, { opId: input.opId }),
        }
      },
    }),
    defineOperation<EvolutionContext, CurationDecideInput, { item: unknown }>({
      id: 'curation.decide',
      titleKey: 'curation.decide.title',
      surfaces: {
        command: { name: '/evolution curation decide', fallback: true },
        tool: {
          name: 'evolution_curation_decide',
      group: 'maintenance',
          parameters: objectSchema({
            id: stringSchema(),
            state: enumSchema(['approved', 'rejected', 'expired']),
            reason: stringSchema(),
            opId: stringSchema(),
          }, ['id', 'state', 'opId']),
          output: objectSchema({ item: { type: 'object' } }, ['item']),
        },
        route: { method: 'POST', path: '/curation/decide' },
        ui: { panel: 'curation', action: 'decide', labelKey: 'curation.decide.label' },
      },
      parseCommand(args, raw) {
        return parseJsonCommandInput(args, raw) as unknown as CurationDecideInput
      },
      async run(context, input) {
        return { item: await context.curation.decide(input.id, input.state, input.reason, { opId: input.opId }) }
      },
    }),
    defineOperation<EvolutionContext, CurationApplyInput, { item: unknown }>({
      id: 'curation.apply',
      titleKey: 'curation.apply.title',
      surfaces: {
        command: { name: '/evolution curation apply', fallback: true },
        tool: {
          name: 'evolution_curation_apply',
      group: 'maintenance',
          parameters: objectSchema({ id: stringSchema(), opId: stringSchema() }, ['id', 'opId']),
          output: objectSchema({ item: { type: 'object' } }, ['item']),
        },
        route: { method: 'POST', path: '/curation/apply' },
        ui: { panel: 'curation', action: 'apply', labelKey: 'curation.apply.label' },
      },
      parseCommand(args, raw) {
        return parseJsonCommandInput(args, raw) as unknown as CurationApplyInput
      },
      async run(context, input) {
        return { item: await context.curation.apply(input.id, { opId: input.opId }) }
      },
    }),
  ]
}
