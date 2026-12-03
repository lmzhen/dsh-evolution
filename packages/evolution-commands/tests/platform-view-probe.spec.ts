// @tier fast
import { afterEach, expect, it, vi } from 'vitest'
import { PLATFORM_PROBE_TIMEOUT_MS, probePlatformWithin } from '../src/platform-view.ts'

afterEach(() => { vi.useRealTimers() })

it('K1-03: a blocked platform probe becomes "did not answer" at the timeout', async () => {
  vi.useFakeTimers()
  const pending = probePlatformWithin(() => new Promise<never>(() => {}))
  await vi.advanceTimersByTimeAsync(PLATFORM_PROBE_TIMEOUT_MS)
  expect(await pending).toBeUndefined()
})

it('K1-03: a probe that throws is the same absent answer', async () => {
  expect(await probePlatformWithin(() => { throw new Error('broken') })).toBeUndefined()
  expect(await probePlatformWithin(() => 42)).toBe(42)
})
