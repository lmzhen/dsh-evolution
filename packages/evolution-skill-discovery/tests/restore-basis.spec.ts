// @tier fast
import { describe, expect, it } from 'vitest'
import type { CatalogCapture } from '../src/catalog-codec.ts'
import { resolveRestoreBase, type RestoreBases } from '../src/projection-runtime.ts'

/**
 * SYS-G7-PROJECTION: the restore base is one transition table. These cases pin
 * EVERY row, including the middle fallbacks — the order used to be two nested
 * ternaries whose branches no test named.
 */
const capture = (text: string): CatalogCapture => ({ text, source: { kind: 'skill-catalog', form: 'catalog', entries: [] }, entries: [], update: false })
const journal = capture('journal')
const session = capture('session')
const current = capture('current')

const pick = (bases: Omit<RestoreBases, 'journal' | 'session' | 'current'> & Partial<RestoreBases>): CatalogCapture | undefined =>
  resolveRestoreBase({ journal: undefined, session: undefined, current: undefined, ...bases })

describe('SYS-G7-PROJECTION: restore-base transition table', () => {
  it('projected current: journal wins, then session, then current', () => {
    expect(pick({ currentProjected: true, journal, session, current })).toBe(journal)
    expect(pick({ currentProjected: true, session, current })).toBe(session)
    expect(pick({ currentProjected: true, current })).toBe(current)
    expect(pick({ currentProjected: true })).toBeUndefined()
  })

  it('full current: current wins, then session, then journal', () => {
    expect(pick({ currentProjected: false, journal, session, current })).toBe(current)
    expect(pick({ currentProjected: false, journal, session })).toBe(session)
    expect(pick({ currentProjected: false, journal })).toBe(journal)
    expect(pick({ currentProjected: false })).toBeUndefined()
  })

  it('keeps one missing source from blanking the restore (the fallback half of every row)', () => {
    // projected, journal missing → session (not current: the older full catalog is the better base)
    expect(pick({ currentProjected: true, session, current })).toBe(session)
    // full, current missing → session
    expect(pick({ currentProjected: false, journal, session })).toBe(session)
    // only the journal exists → same base under both shapes
    expect(pick({ currentProjected: true, journal })).toBe(journal)
    expect(pick({ currentProjected: false, journal })).toBe(journal)
  })
})
