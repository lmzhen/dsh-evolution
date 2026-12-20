import assert from 'node:assert/strict'
import test from 'node:test'
import { EvolutionError as E2Error, isEvolutionError as isE2Error } from '../../src/shared/error.ts'
import { EvolutionError as KernelError, isEvolutionError as isKernelError } from '../../src/shared/errors.ts'

test('WP5 single EvolutionError class: both import paths are identical and instanceof crosses layers', () => {
  assert.equal(E2Error, KernelError)
  const error = new KernelError('PLAN_INVALID', { path: 'skills/a/SKILL.md' })
  assert.equal(error instanceof E2Error, true)
  assert.equal(isE2Error(error), true)
  assert.equal(isKernelError(error), true)
  assert.deepEqual(error.toJSON(), { code: 'PLAN_INVALID', params: { path: 'skills/a/SKILL.md' } })
  const e2 = new E2Error('REQUEST_CONFLICT', { requestId: 'r1' })
  assert.equal(e2 instanceof KernelError, true)
})
