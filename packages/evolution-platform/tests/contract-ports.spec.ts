// @tier fast
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { agentDefaultModelPort } from '../src/agent-default-model.ts'

const script = fileURLToPath(new URL('../../scripts/gen-contract-ports.mjs', import.meta.url))

describe('generated platform ports', () => {
  it('is current with contract-ports.json', () => {
    const out = execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' })
    expect(out).toContain('up to date')
  })
})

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
