/** Skill operations: command/tool/route/UI descriptors over SkillService. */

import type { SkillService } from '../domains/skills/index.ts'
import type { SkillRuntimeContext } from './context.ts'
import { defineOperation, type OperationDefinition } from './registry.ts'

export interface SkillListOutput {
  readonly skills: Awaited<ReturnType<SkillService['list']>>
}

export interface SkillGetInput {
  readonly name: string
}

export interface SkillGetOutput {
  readonly skill: Awaited<ReturnType<SkillService['get']>>
}

export function skillOperations(): readonly OperationDefinition<SkillRuntimeContext, unknown, unknown>[] {
  return [
    defineOperation<SkillRuntimeContext, Record<string, never>, SkillListOutput>({
      id: 'skills.list',
      titleKey: 'skills.list.title',
      surfaces: {
        command: { name: '/evolution skills list', fallback: true },
        tool: { name: 'evolution_skills_list' },
        route: { method: 'GET', path: '/skills' },
        ui: { panel: 'skills', action: 'list', labelKey: 'skills.list.label' },
      },
      async run(context) {
        return { skills: await context.skills.list() }
      },
    }),
    defineOperation<SkillRuntimeContext, SkillGetInput, SkillGetOutput>({
      id: 'skills.get',
      titleKey: 'skills.get.title',
      surfaces: {
        command: { name: '/evolution skills show', fallback: true },
        tool: { name: 'evolution_skills_get' },
        route: { method: 'GET', path: '/skills/get' },
        ui: { panel: 'skills', action: 'get', labelKey: 'skills.get.label' },
      },
      async run(context, input) {
        return { skill: await context.skills.get(input.name) }
      },
    }),
  ]
}
