/** Merge operations over MergeService: status/start/report. */

import type { MergeQueueState, MergeRunKind } from '../domains/merge/index.ts'
import { StoreFailure } from '../kernel/index.ts'
import type { EvolutionContext } from './context.ts'
import { defineOperation, type OperationDefinition } from './registry.ts'
import { parseJsonCommandInput } from './command-input.ts'
import { arraySchema, emptyParameters, enumSchema, nullableObjectSchema, objectSchema, stringSchema } from './schemas.ts'

export interface MergeStatusInput {
  readonly id?: string
}

export interface MergeStatusOutput {
  readonly latest: Awaited<ReturnType<EvolutionContext['merge']['latest']>>
  readonly runs: Awaited<ReturnType<EvolutionContext['merge']['list']>>
}

export interface MergeStartInput {
  readonly kind: MergeRunKind
  readonly opId: string
}

export interface MergeStartOutput {
  readonly run: Awaited<ReturnType<EvolutionContext['merge']['startRun']>>
}

export interface MergeReportInput {
  readonly id: string
}

export interface MergeReportOutput {
  readonly report: Awaited<ReturnType<EvolutionContext['merge']['report']>>
  readonly body: unknown
}

export interface MergeQueueInput {
  readonly state?: MergeQueueState
}

export interface MergeQueueOutput {
  readonly entries: Awaited<ReturnType<EvolutionContext['merge']['queue']>>
}

export function mergeOperations(): readonly OperationDefinition<EvolutionContext, unknown, unknown>[] {
  return [
    defineOperation<EvolutionContext, MergeStatusInput, MergeStatusOutput>({
      id: 'merge.status',
      titleKey: 'merge.status.title',
      surfaces: {
        command: { name: '/evolution merge status', fallback: true },
        tool: {
          name: 'evolution_merge_status',
      group: 'maintenance',
      access: 'read',
          parameters: emptyParameters(),
          output: objectSchema({
            latest: nullableObjectSchema(),
            runs: arraySchema({ type: 'object' }),
          }, ['latest', 'runs']),
        },
        route: { method: 'GET', path: '/merge/status' },
        ui: { panel: 'merge', action: 'status', labelKey: 'merge.status.label' },
      },
      async run(context) {
        return { latest: await context.merge.latest(), runs: await context.merge.list() }
      },
    }),
    defineOperation<EvolutionContext, MergeStartInput, MergeStartOutput>({
      id: 'merge.start',
      titleKey: 'merge.start.title',
      surfaces: {
        command: { name: '/evolution merge start', fallback: true },
        tool: {
          name: 'evolution_merge_start',
      group: 'maintenance',
          parameters: objectSchema({
            kind: enumSchema(['scan', 'pair', 'resume']),
            opId: stringSchema(),
          }, ['kind', 'opId']),
          output: objectSchema({ run: { type: 'object' } }, ['run']),
        },
        route: { method: 'POST', path: '/merge/start' },
        ui: { panel: 'merge', action: 'start', labelKey: 'merge.start.label' },
      },
      parseCommand(args, raw) {
        return parseJsonCommandInput(args, raw) as unknown as MergeStartInput
      },
      async run(context, input) {
        return { run: await context.merge.startRun({ kind: input.kind }, { opId: input.opId }) }
      },
    }),
    defineOperation<EvolutionContext, MergeQueueInput, MergeQueueOutput>({
      id: 'merge.queue',
      titleKey: 'merge.queue.title',
      surfaces: {
        command: { name: '/evolution merge queue', fallback: true },
        tool: {
          name: 'evolution_merge_queue',
      group: 'maintenance',
      access: 'read',
          parameters: objectSchema({ state: enumSchema(['pending', 'merge', 'keep', 'failed']) }),
          output: objectSchema({ entries: arraySchema({ type: 'object' }) }, ['entries']),
        },
        route: { method: 'GET', path: '/merge/queue' },
        ui: { panel: 'merge', action: 'queue', labelKey: 'merge.queue.label' },
      },
      parseRoute(request) {
        const state = request.query?.state
        return state === undefined ? {} : { state: state as MergeQueueState }
      },
      async run(context, input) {
        return { entries: await context.merge.queue(input.state) }
      },
    }),
    defineOperation<EvolutionContext, MergeReportInput, MergeReportOutput>({
      id: 'merge.report',
      titleKey: 'merge.report.title',
      surfaces: {
        command: { name: '/evolution merge report', fallback: true },
        tool: {
          name: 'evolution_merge_report',
      group: 'maintenance',
      access: 'read',
          parameters: objectSchema({ id: stringSchema() }, ['id']),
          output: objectSchema({
            report: nullableObjectSchema(),
            body: {},
          }, ['report', 'body']),
        },
        route: { method: 'GET', path: '/merge/report' },
        ui: { panel: 'merge', action: 'report', labelKey: 'merge.report.label' },
      },
      parseCommand(args) {
        const id = args[0]
        if (args.length !== 1 || id === undefined) throw new StoreFailure('store-invalid-value', 'user', 'usage: evolution merge report <runId>')
        return { id }
      },
      parseRoute(request) {
        const id = request.query?.id
        if (id === undefined || id.length === 0) throw new StoreFailure('store-invalid-value', 'user', 'query parameter id is required')
        return { id }
      },
      async run(context, input) {
        return { report: await context.merge.report(input.id), body: await context.merge.readReportBody(input.id) }
      },
    }),
  ]
}
