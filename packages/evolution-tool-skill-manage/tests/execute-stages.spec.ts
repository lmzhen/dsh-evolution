// @tier fast
import { describe, expect, it } from 'vitest'
import { SKILL_EXECUTE_STAGE_IDS } from '../src/index.ts'

/**
 * SYS-G7-EXECUTECORE: the executor is a DTO + ONE ordered stage table.
 *
 * The ids are exported so the order is a checked fact, not a comment: the stage
 * table is keyed by them (`Record<id, stage>`), so an id without an implementation
 * fails to compile. The per-stage behavior is pinned by the tool's existing
 * refusal tests; this file pins the SEQUENCE itself.
 */
describe('SYS-G7-EXECUTECORE: the executor stage table', () => {
  it('has one named stage per concern, in the historical order', () => {
    expect(SKILL_EXECUTE_STAGE_IDS).toEqual(['caps', 'summary', 'action-shape', 'read-only-actions', 'execution-gates', 'protection', 'authoring', 'dispatch', 'stale', 'usage'])
  })

  it('names every stage exactly once', () => {
    expect(new Set(SKILL_EXECUTE_STAGE_IDS).size).toBe(SKILL_EXECUTE_STAGE_IDS.length)
  })
})
