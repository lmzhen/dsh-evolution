// @tier fast
import { expect, it } from 'vitest'
import { emitEvolution } from '../src/events.ts'

it('API-3-05: a throwing event listener does not unwind the producer and is logged', () => {
  const warnings: string[] = []
  const ctx = {
    emit() { throw new Error('listener exploded') },
    logger: { warn: (line: string) => { warnings.push(line) } },
  }
  expect(() => emitEvolution(ctx, 'evolution/review-completed', { ok: true })).not.toThrow()
  expect(warnings).toEqual(['evolution: listener for evolution/review-completed threw: listener exploded'])
})
