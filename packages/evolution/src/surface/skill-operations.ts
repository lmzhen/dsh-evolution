/** Skill operations: command/tool/route/UI descriptors over SkillService. */

import type { SkillService } from '../domains/skills/index.ts'
import { StoreFailure, type CommitId } from '../kernel/index.ts'
import type { EvolutionContext } from './context.ts'
import { defineOperation, type OperationDefinition } from './registry.ts'
import { parseJsonCommandInput } from './command-input.ts'
import { arraySchema, emptyParameters, integerSchema, nullableObjectSchema, objectSchema, stringSchema } from './schemas.ts'

export interface SkillListOutput {
  readonly skills: Awaited<ReturnType<SkillService['list']>>
}

export interface SkillGetInput {
  readonly name: string
}

export interface SkillGetOutput {
  readonly skill: Awaited<ReturnType<SkillService['get']>>
}

export interface SkillCreateInput {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly files: readonly { readonly path: string; readonly text: string }[]
  readonly opId: string
  readonly expectedHead?: CommitId
}

export interface SkillUpdateInput {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly files: readonly { readonly path: string; readonly text: string }[]
  readonly opId: string
  readonly expectedHead?: CommitId
}

export interface SkillUndoInput {
  readonly name: string
  readonly toRevision?: number
  readonly opId: string
  readonly expectedHead?: CommitId
}

export interface SkillWriteOutput {
  readonly skill: Awaited<ReturnType<SkillService['create']>>
}

const skillFiles = arraySchema(objectSchema({ path: stringSchema(), text: stringSchema() }, ['path', 'text']))

export function skillOperations(): readonly OperationDefinition<EvolutionContext, unknown, unknown>[] {
  return [
    defineOperation<EvolutionContext, Record<string, never>, SkillListOutput>({
      id: 'skills.list',
      titleKey: 'skills.list.title',
      surfaces: {
        command: { name: '/evolution skills list', fallback: true },
        tool: {
          name: 'evolution_skills_list',
      group: 'core',
      access: 'read',
          parameters: emptyParameters(),
          output: objectSchema({ skills: arraySchema({ type: 'object' }) }, ['skills']),
        },
        route: { method: 'GET', path: '/skills' },
        ui: { panel: 'skills', action: 'list', labelKey: 'skills.list.label' },
      },
      async run(context) {
        return { skills: await context.skills.list() }
      },
    }),
    defineOperation<EvolutionContext, SkillGetInput, SkillGetOutput>({
      id: 'skills.get',
      titleKey: 'skills.get.title',
      surfaces: {
        command: { name: '/evolution skills show', fallback: true },
        tool: {
          name: 'evolution_skills_get',
      group: 'core',
      access: 'read',
          parameters: objectSchema({ name: stringSchema() }, ['name']),
          output: objectSchema({ skill: nullableObjectSchema() }, ['skill']),
        },
        route: { method: 'GET', path: '/skills/get' },
        ui: { panel: 'skills', action: 'get', labelKey: 'skills.get.label' },
      },
      parseCommand(args) {
        const name = args[0]
        if (args.length !== 1 || name === undefined) {
          throw new StoreFailure('store-invalid-value', 'user', 'usage: evolution skills show <name>')
        }
        return { name }
      },
      parseRoute(request) {
        const name = request.query?.name
        if (name === undefined || name.length === 0) {
          throw new StoreFailure('store-invalid-value', 'user', 'query parameter name is required')
        }
        return { name }
      },
      async run(context, input) {
        return { skill: await context.skills.get(input.name) }
      },
    }),
    defineOperation<EvolutionContext, SkillCreateInput, SkillWriteOutput>({
      id: 'skills.create',
      titleKey: 'skills.create.title',
      surfaces: {
        command: { name: '/evolution skills create', fallback: true },
        tool: {
          name: 'evolution_skills_create',
      group: 'core',
          parameters: objectSchema({
            name: stringSchema(),
            description: stringSchema(),
            whenToUse: stringSchema(),
            files: skillFiles,
            opId: stringSchema(),
            expectedHead: stringSchema(),
          }, ['name', 'description', 'files', 'opId']),
          output: objectSchema({ skill: nullableObjectSchema() }, ['skill']),
        },
        route: { method: 'POST', path: '/skills/create' },
        ui: { panel: 'skills', action: 'create', labelKey: 'skills.create.label' },
      },
      parseCommand(args, raw) {
        return parseJsonCommandInput(args, raw) as unknown as SkillCreateInput
      },
      async run(context, input) {
        return {
          skill: await context.skills.create({
            name: input.name,
            description: input.description,
            ...(input.whenToUse === undefined ? {} : { whenToUse: input.whenToUse }),
            files: input.files,
          }, { opId: input.opId, ...(input.expectedHead === undefined ? {} : { expectedHead: input.expectedHead }) }),
        }
      },
    }),
    defineOperation<EvolutionContext, SkillUpdateInput, SkillWriteOutput>({
      id: 'skills.update',
      titleKey: 'skills.update.title',
      surfaces: {
        command: { name: '/evolution skills update', fallback: true },
        tool: {
          name: 'evolution_skills_update',
      group: 'core',
          parameters: objectSchema({
            name: stringSchema(),
            description: stringSchema(),
            whenToUse: stringSchema(),
            files: skillFiles,
            opId: stringSchema(),
            expectedHead: stringSchema(),
          }, ['name', 'description', 'files', 'opId']),
          output: objectSchema({ skill: nullableObjectSchema() }, ['skill']),
        },
        route: { method: 'POST', path: '/skills/update' },
        ui: { panel: 'skills', action: 'update', labelKey: 'skills.update.label' },
      },
      parseCommand(args, raw) {
        return parseJsonCommandInput(args, raw) as unknown as SkillUpdateInput
      },
      async run(context, input) {
        return {
          skill: await context.skills.update(input.name, {
            description: input.description,
            ...(input.whenToUse === undefined ? {} : { whenToUse: input.whenToUse }),
            files: input.files,
          }, { opId: input.opId, ...(input.expectedHead === undefined ? {} : { expectedHead: input.expectedHead }) }),
        }
      },
    }),
    defineOperation<EvolutionContext, SkillUndoInput, SkillWriteOutput>({
      id: 'skills.undo',
      titleKey: 'skills.undo.title',
      surfaces: {
        command: { name: '/evolution skills undo', fallback: true },
        tool: {
          name: 'evolution_skills_undo',
      group: 'core',
          parameters: objectSchema({
            name: stringSchema(),
            toRevision: integerSchema(),
            opId: stringSchema(),
            expectedHead: stringSchema(),
          }, ['name', 'opId']),
          output: objectSchema({ skill: nullableObjectSchema() }, ['skill']),
        },
        route: { method: 'POST', path: '/skills/undo' },
        ui: { panel: 'skills', action: 'undo', labelKey: 'skills.undo.label' },
      },
      parseCommand(args, raw) {
        return parseJsonCommandInput(args, raw) as unknown as SkillUndoInput
      },
      async run(context, input) {
        return {
          skill: await context.skills.undo(input.name, input.toRevision, {
            opId: input.opId,
            ...(input.expectedHead === undefined ? {} : { expectedHead: input.expectedHead }),
          }),
        }
      },
    }),
  ]
}
