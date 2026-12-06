// @tier fast
import { expect, it, vi } from 'vitest'
import { SkillModel, type SkillModelProvider, type SkillSummary } from '@deepseek-ai/dsh-evolution-core/skills'

const alpha: SkillSummary = {
  name: 'alpha',
  description: 'Alpha skill.',
  path: 'D:/skills/alpha',
  protectedBy: null,
  protectionUnknown: false,
  managed: true,
  whenToUse: 'When alpha is needed.',
  frontmatter: { name: 'alpha', description: 'Alpha skill.', whenToUse: 'When alpha is needed.' },
}

function provider(overrides: Partial<SkillModelProvider> = {}): SkillModelProvider {
  return {
    list: vi.fn(async () => [alpha]),
    ...overrides,
  }
}

it('forwards list query', async () => {
  const list = vi.fn(async () => [alpha])
  const model = new SkillModel(provider({ list }))
  expect(await model.list({ withFrontmatter: true })).toEqual([alpha])
  expect(list).toHaveBeenCalledWith({ withFrontmatter: true })
})
