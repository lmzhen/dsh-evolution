// @tier pre-tag
import { expect, it } from 'vitest'
import { DEFAULT_SKILL_LIMITS, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { MergeUnitTransactions } from '../src/unit-protocol.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { unitFor } from '../src/runtime.ts'

it('constructs MergeUnitTransactions for a real SkillLibrary and skips fakes', async () => {
  const home = await tempRoot('dsh-runtime-unit-')
  const io = nodeEvolutionIo()
  const real = new SkillLibrary(home, io, DEFAULT_SKILL_LIMITS)
  expect(unitFor({ io, home, skills: real, now: () => 1 } as never)).toBeInstanceOf(MergeUnitTransactions)
  expect(unitFor({ io, home, skills: {} as never, now: () => 1 } as never)).toBeUndefined()
  const injected = { marker: true } as unknown as MergeUnitTransactions
  expect(unitFor({ io, home, skills: {} as never, unit: injected, now: () => 1 } as never)).toBe(injected)
})
