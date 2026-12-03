// @tier pre-tag
import { expect, it } from 'vitest'
import { clearReviewChannel, markReviewChannel } from '@deepseek-ai/dsh-evolution-core'
import { resolveExecOrigins } from '@deepseek-ai/dsh-evolution-core/skills'

it('R1-03: a marked PTC review child resolves to background_review, not foreground/subagent', () => {
  const childId = 'review-child:task-1:0'
  expect(resolveExecOrigins({ agent: { session: { id: childId } } }).library).toBe('foreground')
  markReviewChannel(childId)
  const resolved = resolveExecOrigins({ agent: { session: { id: childId } } })
  expect(resolved.library).toBe('background_review')
  expect(resolved.approval).toBe('background_review')
  clearReviewChannel(childId)
  expect(resolveExecOrigins({ agent: { session: { id: childId } } }).library).toBe('foreground')
})
