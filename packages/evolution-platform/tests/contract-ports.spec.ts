// @tier fast
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { agentDefaultModelPort } from '../src/agent-default-model.ts'

describe('agentDefaultModel port', () => {
  it('API-4-01: adapts the seat, keeps an absent seat optional, and tolerates an undefined selection', () => {
    const present = { get: (name: string) => name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'probe', model: 'probe' }) } : undefined } as unknown as Context
    expect(agentDefaultModelPort(present)?.currentSelection()).toEqual({ provider: 'probe', model: 'probe' })
    const absent = { get: () => undefined } as unknown as Context
    expect(agentDefaultModelPort(absent)).toBeUndefined()
    const empty = { get: () => ({ currentSelection: () => undefined }) } as unknown as Context
    expect(agentDefaultModelPort(empty)?.currentSelection()).toBeUndefined()
  })
})
