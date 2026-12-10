// @tier ci-only
import { describe, expect, it } from 'vitest'
import { CAPABILITY_TEST_CASES } from '../src/capability-tests.generated.ts'

describe('C4 generated failure matrix', () => {
  it('covers every optional edge with present/absent/late', () => {
    const optional = CAPABILITY_TEST_CASES.filter(entry => entry.kind === 'optional')
    expect(optional.length).toBeGreaterThan(0)
    const modes = new Set(optional.map(entry => entry.mode))
    expect([...modes].sort()).toEqual(['absent', 'late', 'present'])
    const keys = new Set(optional.map(entry => entry.row + '|' + entry.target))
    for (const key of keys) {
      const rows = optional.filter(entry => entry.row + '|' + entry.target === key)
      expect(rows.map(entry => entry.mode).sort()).toEqual(['absent', 'late', 'present'])
    }
  })

  it('covers every consumed event with throw/reject', () => {
    const events = CAPABILITY_TEST_CASES.filter(entry => entry.kind === 'event')
    expect(events.length).toBeGreaterThan(0)
    const keys = new Set(events.map(entry => entry.row + '|' + entry.target))
    for (const key of keys) {
      const rows = events.filter(entry => entry.row + '|' + entry.target === key)
      const modes = rows.map(entry => entry.mode.split(':')[1]).sort()
      expect(modes).toEqual(['reject', 'throw'])
    }
  })

  it('has no duplicate cases', () => {
    const seen = new Set(CAPABILITY_TEST_CASES.map(entry => [entry.row, entry.kind, entry.target, entry.mode].join('|')))
    expect(seen.size).toBe(CAPABILITY_TEST_CASES.length)
  })
})
