// @tier fast
/**
 * SYS-G11-SETTINGS (review side): ONE resolver for the review knobs, resolved
 * once per turn-end.
 *
 * The old pipeline had three clamp layers (`clampReviewConfig` at assembly,
 * `resolveReviewRowSettings` per row read, `params()` per user/policy pick) and
 * the turn-end handler called `params()` up to eleven times. The cases below
 * pin the single resolver's semantics and the source shape that makes the
 * turn-level snapshot possible.
 */
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import * as Review from '../src/index.ts'
import { mutableVol } from '@deepseek-ai/dsh-evolution-test-support/volatile-config'
import { DEFAULT_REVIEW_MEMORY_INTERVAL, DEFAULT_REVIEW_SKILL_INTERVAL } from '@deepseek-ai/dsh-evolution-core'

const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')

describe('SYS-G11-SETTINGS: one resolution, user > policy > row, clamped once', () => {
  it('picks the policy carrier only for keys the user did not set', () => {
    const interval = mutableVol(30)
    const warn = vi.fn()
    const snapshot = { reviewMemoryInterval: 5, reviewSkillInterval: 7, reviewMode: 'inject' as const }
    const settings = Review.resolveReviewSettings(
      { reviewMemoryInterval: interval.ref, reviewMode: 'aux' as never },
      snapshot as never,
      new Set<string>(),
      warn,
    )
    expect(settings.reviewMemoryInterval).toBe(5)
    expect(settings.reviewSkillInterval).toBe(7)
    expect(settings.reviewMode).toBe('inject')
    // The user set memory interval: the row's live value wins over the policy.
    const userWins = Review.resolveReviewSettings(
      { reviewMemoryInterval: interval.ref, reviewMode: 'aux' as never },
      snapshot as never,
      new Set(['reviewMemoryInterval']),
      warn,
    )
    expect(userWins.reviewMemoryInterval).toBe(30)
    expect(userWins.reviewSkillInterval).toBe(7)
  })

  it('clamps a malformed picked value once and warns once per key', () => {
    const warn = vi.fn()
    const warned = new Set<string>()
    const raw = { reviewMemoryInterval: mutableVol(Number.NaN).ref }
    const settings = Review.resolveReviewSettings(raw, undefined, new Set<string>(), warn, warned)
    expect(settings.reviewMemoryInterval).toBe(DEFAULT_REVIEW_MEMORY_INTERVAL)
    // A second resolution does not repeat the warning.
    Review.resolveReviewSettings(raw, undefined, new Set<string>(), warn, warned)
    expect(warn.mock.calls.filter(call => String(call[0]).includes('reviewMemoryInterval'))).toHaveLength(1)
  })

  it('keeps the schema defaults for every untouched knob', () => {
    const settings = Review.resolveReviewSettings({}, undefined, new Set<string>(), () => {})
    expect(settings.reviewMemoryInterval).toBe(DEFAULT_REVIEW_MEMORY_INTERVAL)
    expect(settings.reviewSkillInterval).toBe(DEFAULT_REVIEW_SKILL_INTERVAL)
    expect(settings.reviewMode).toBe('aux')
    expect(settings.reviewNotice).toBe(true)
    expect(settings.reviewWakeInject).toBe(true)
    expect(settings.reviewEnabled).toBe(true)
    expect(settings.skillReviewTrigger).toBe('cadence')
  })
})

describe('SYS-G11-SETTINGS: the turn-end pipeline resolves ONCE per boundary', () => {
  const bodyOf = (symbol: string): string => {
    const open = source.indexOf(symbol)
    expect(open, symbol + ' exists').toBeGreaterThan(-1)
    const next = source.indexOf('\n  }\n', open)
    expect(next, symbol + ' closes').toBeGreaterThan(open)
    return source.slice(open, next)
  }

  it('runOnTurnEnd captures ONE settings snapshot and never re-resolves per knob', () => {
    const body = bodyOf('async function runOnTurnEnd(')
    // One snapshot, captured at the top and passed down to the plan executor.
    expect(body.match(/readSettings\(\)/g) ?? []).toHaveLength(1)
    // The old per-read resolver is gone from the pipeline.
    expect(body).not.toContain('params()')
    // The executor takes the snapshot instead of resolving again.
    expect(body).not.toContain('resolveReviewSettings(')
  })

  it('the old row-only resolver is gone (one resolver owns the knobs)', () => {
    expect(source).not.toContain('export function resolveReviewRowSettings')
    expect((source.match(/export function resolveReviewSettings\(/g) ?? [])).toHaveLength(1)
  })
})
