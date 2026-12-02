// @tier pre-tag
import { expect, it } from 'vitest'
import { journalFaceOf, recoveryBranchOf } from '../src/phase-view.ts'

it('maps each journal phase to one recovery branch and one doctor face', () => {
  expect(recoveryBranchOf('prepared')).toBe('A')
  expect(recoveryBranchOf('target-pending')).toBe('A')
  expect(recoveryBranchOf('target-written')).toBe('B')
  expect(recoveryBranchOf('support-pending')).toBe('B')
  expect(recoveryBranchOf('source-archiving')).toBe('B')
  expect(recoveryBranchOf('sources-archived')).toBe('C')
  expect(recoveryBranchOf('unit-written')).toBe('C')
  expect(recoveryBranchOf('committed')).toBe('D')
  expect(journalFaceOf('prepared')).toBe('prepared')
  expect(journalFaceOf('source-archiving')).toBe('committing')
  expect(journalFaceOf('unit-written')).toBe('committing')
  expect(journalFaceOf('committed')).toBe('committed')
  expect(journalFaceOf('rolled-back')).toBe('rolled-back')
  expect(journalFaceOf('failed')).toBe('failed')
})
