// @tier fast
import { expect, it } from 'vitest'
import { presetsPort } from '../src/presets.ts'

it('API-4-02: a missing composedPreset throws like the other missing methods', () => {
  const port = presetsPort({ get: () => ({}) } as never)
  expect(port).toBeDefined()
  expect(() => port!.composedPreset({} as never)).toThrow('agentPresets service has no composedPreset()')
})

it('API-4-02: a present composedPreset is forwarded', () => {
  const port = presetsPort({ get: () => ({ composedPreset: () => 'web' }) } as never)
  expect(port!.composedPreset({} as never)).toBe('web')
})
