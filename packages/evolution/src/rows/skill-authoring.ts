/**
 * `skill-authoring` capability row (all-only): SkillWriteService — the real 13 `skill_manage` actions
 * (review/list/create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin)
 * through TxPlan/Proposal + WritePolicy, with Archive/Extract services attached. The `skill_manage` tool
 * registration and confirmation port are G3 (platform tools/userQuestions); `evolutionSkillAuthoring`
 * exposes the executable service now.
 */
import { SkillWriteService } from '../domain/skills/skill-write-service.ts'
import { domainHost, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-skill-authoring'
export const inject = ['evolution']

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  ctx.provide('evolutionSkillAuthoring', new SkillWriteService(domainHost(host)))
}
