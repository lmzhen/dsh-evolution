// @tier fast
/** G3a: newestUnitId is the curator's only unit query; the planner lives in core. */
import { expect, it } from 'vitest'
import type { SkillVersion } from '@deepseek-ai/dsh-evolution-core/skills'
import { newestUnitId } from '../src/unit-undo-plan.ts'

const entry = (over: Partial<SkillVersion>): SkillVersion => ({ v: 1, at: 't', action: 'restructure', hash: 'h', chars: 1, ...over })

it('取最新单元：尾部向前找第一条带 unitId 的条目', () => {
  const versions = [entry({ v: 1 }), entry({ v: 2, unitId: 'u-a' }), entry({ v: 3 }), entry({ v: 4, unitId: 'u-b' })]
  expect(newestUnitId(versions)).toBe('u-b')
  expect(newestUnitId([entry({ v: 1 })])).toBeUndefined()
})
