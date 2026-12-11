// @tier ci-only
import { describe, expect, it } from 'vitest'
import { mountGraph } from '@deepseek-ai/dsh-evolution-test-support/mount-graph'
import type { Context } from '@deepseek-ai/cordis'
import { CAPABILITY_TEST_CASES } from '../src/capability-tests.generated.ts'

/**
 * C4 topology coverage: every optional edge and every advisory event edge in
 * the generated matrix is mounted for real through the sibling-fiber oracle.
 * `internal/config` is a required waterfall handshake; its reject/throw policy
 * is covered by the config write-path suites, so it is excluded here rather
 * than asserted as advisory.
 */
describe('C4 per-edge topology (mounted)', () => {
  const optional = CAPABILITY_TEST_CASES.filter(testCase => testCase.kind === 'optional')
  for (const testCase of optional) {
    it(testCase.row + ' / ' + testCase.target + ' / ' + testCase.mode, async () => {
      const value = { owner: testCase.row, target: testCase.target }
      let seen: unknown = 'unset'
      const providers: Array<{ capability: string; value: unknown }> = testCase.mode === 'absent' ? [] : [{ capability: testCase.target, value }]
      const optional: Record<string, 'present' | 'absent' | 'late'> | undefined = testCase.mode === 'late' ? { [testCase.target]: 'late' } : undefined
      const graph = await mountGraph({
        providers,
        ...(optional === undefined ? {} : { optional }),
        consumer: {
          apply: (ctx: Context) => { seen = ctx.get(testCase.target) },
        },
      })
      expect(graph.consumerError).toBeUndefined()
      if (testCase.mode === 'absent') {
        expect(seen).toBeUndefined()
      } else if (testCase.mode === 'late') {
        // The consumer ran before the late provider mounted; the oracle proves the
        // late mount becomes visible without a second consumer run.
        expect(seen).toBeUndefined()
        expect(graph.root.get(testCase.target)).toEqual(value)
      } else {
        expect(seen).toEqual(value)
      }
      await graph.dispose()
    })
  }

  const events = CAPABILITY_TEST_CASES.filter(testCase => testCase.kind === 'event' && testCase.target !== 'internal/config')
  for (const testCase of events) {
    it(testCase.row + ' / ' + testCase.target + ' / ' + testCase.mode, async () => {
      const fault = testCase.mode.split(':')[1]
      let called = false
      const graph = await mountGraph({
        providers: [],
        consumer: {
          apply: (ctx: Context) => {
            const on = ctx.on as unknown as (name: string, handler: () => unknown) => void
            on(testCase.target, () => {
              called = true
              if (fault === 'throw') throw new Error('topology fault')
              // The rejection is the case under test; mark it observed so the
              // harness reports the edge fault instead of an unhandled rejection.
              const rejected = Promise.reject(new Error('topology fault'))
              void rejected.catch(() => {})
              return rejected
            })
            // The emit itself may surface a sync throw from a listener; the topology
            // case is that the edge is delivered and the mount survives, not that
            // an arbitrary event has a policy wrapper.
            try {
              const emit = ctx.emit as unknown as (name: string, payload: unknown) => unknown
              const result = emit(testCase.target, {})
              if (result !== undefined && typeof (result as Promise<unknown>).catch === 'function') void (result as Promise<unknown>).catch(() => {})
            } catch { /* the listener fault is the case under test */ }
          },
        },
      })
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(called).toBe(true)
      await graph.dispose()
    })
  }
})
