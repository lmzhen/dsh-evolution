// @tier pre-tag
import { expect, it } from 'vitest'
import { auxReviewAdmission } from '../src/index.ts'
import { reviewWriteResource } from '../src/review-executor.ts'
import { ReviewWriteLocks } from '../src/review-write-locks.ts'

const call = (name: string, args: unknown = {}): never => ({ id: 'call-1', name, arguments: JSON.stringify(args) }) as never

it('R1-05: PTC run_code takes one opaque program lock', () => {
  expect(reviewWriteResource(call('run_code', { source: 'skill_manage(...)' }))).toBe('ptc-review-program')
  const locks = new ReviewWriteLocks()
  const release = locks.tryAcquire('ptc-review-program', 'review-a')
  expect(release).toBeTypeOf('function')
  expect(locks.tryAcquire('ptc-review-program', 'review-b')).toBeUndefined()
  release?.()
  expect(locks.tryAcquire('ptc-review-program', 'review-b')).toBeTypeOf('function')
})

it('R1b-02: the plugin-wide aux review admission is bounded, not queued', () => {
  expect(auxReviewAdmission(7)).toBe(true)
  expect(auxReviewAdmission(8)).toBe(false)
})

it('R1-05: native writes still lock their own resource', () => {
  expect(reviewWriteResource(call('skill_manage', { name: 'alpha', action: 'patch' }))).toBe('skill:alpha')
  expect(reviewWriteResource(call('memory', { target: 'notes' }))).toBe('memory:notes')
  expect(reviewWriteResource(call('read', {}))).toBeUndefined()
})
