// @tier fast
import { describe, expect, it } from 'vitest'
import { INJECT_COMPLETION_SKILL_REVIEW_PROMPT, reviewPrompt } from '@deepseek-ai/dsh-evolution-core'
import { COMPLETION_REVIEW_SUMMARY, cadenceSummary, planDelivery } from '../src/delivery.ts'

const both = { memory: true, skill: true }
const memoryOnly = { memory: true, skill: false }
const skillOnly = { memory: false, skill: true }

describe('SYS-G11-DELIVERY: one plan table for the four turn-end delivery paths', () => {
  it('aux cadence plans one independent task per due domain, in memory→skill order', () => {
    const plan = planDelivery({ mode: 'aux', trigger: 'cadence', debt: both })
    expect(plan).toMatchObject({
      mode: 'aux',
      trigger: 'cadence',
      kind: 'combined',
      tasks: ['memory', 'skill'],
      channel: 'aux',
      oneShot: 'cadence-debt',
      prompt: '',
      summary: '',
    })
    expect(planDelivery({ mode: 'aux', trigger: 'cadence', debt: skillOnly })?.tasks).toEqual(['skill'])
    expect(planDelivery({ mode: 'aux', trigger: 'cadence', debt: memoryOnly })?.tasks).toEqual(['memory'])
  })

  it('inject cadence plans the kind-specific foreground prompt and queue summary', () => {
    const combined = planDelivery({ mode: 'inject', trigger: 'cadence', debt: both })
    expect(combined).toMatchObject({
      mode: 'inject',
      trigger: 'cadence',
      kind: 'combined',
      prompt: reviewPrompt('combined'),
      summary: cadenceSummary('combined'),
      channel: 'inject',
      oneShot: 'cadence-debt',
    })
    expect(cadenceSummary('combined')).toBe('auto-review:combined')
    expect(planDelivery({ mode: 'inject', trigger: 'cadence', debt: memoryOnly }))
      .toMatchObject({ kind: 'memory', prompt: reviewPrompt('memory'), summary: 'auto-review:memory' })
    expect(planDelivery({ mode: 'inject', trigger: 'cadence', debt: skillOnly }))
      .toMatchObject({ kind: 'skill', prompt: reviewPrompt('skill'), summary: 'auto-review:skill' })
  })

  it('inject completion plans the one completion prompt with its historical summary', () => {
    const plan = planDelivery({ mode: 'inject', trigger: 'completion', debt: null })
    expect(plan).toMatchObject({
      mode: 'inject',
      trigger: 'completion',
      kind: 'skill',
      prompt: INJECT_COMPLETION_SKILL_REVIEW_PROMPT,
      summary: COMPLETION_REVIEW_SUMMARY,
      channel: 'completion',
      oneShot: 'completion',
    })
    expect(COMPLETION_REVIEW_SUMMARY).toBe('completion review')
    // The completion row is independent of the cadence debt value.
    expect(planDelivery({ mode: 'inject', trigger: 'completion', debt: both })?.prompt).toBe(INJECT_COMPLETION_SKILL_REVIEW_PROMPT)
  })

  it('aux completion plans the single skill task and keeps the completion one-shot for rollback', () => {
    const plan = planDelivery({ mode: 'aux', trigger: 'completion', debt: null })
    expect(plan).toMatchObject({
      mode: 'aux',
      trigger: 'completion',
      kind: 'skill',
      tasks: ['skill'],
      channel: 'aux',
      prompt: '',
      summary: '',
      oneShot: 'completion',
    })
  })

  it('no due debt means no cadence plan (an empty boundary must not deliver)', () => {
    expect(planDelivery({ mode: 'aux', trigger: 'cadence', debt: undefined })).toBeUndefined()
    expect(planDelivery({ mode: 'inject', trigger: 'cadence', debt: { memory: false, skill: false } })).toBeUndefined()
    expect(planDelivery({ mode: 'inject', trigger: 'cadence', debt: null })).toBeUndefined()
  })
})
