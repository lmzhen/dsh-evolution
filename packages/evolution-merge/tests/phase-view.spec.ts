// @tier pre-tag
import { expect, it } from 'vitest'
import { UNIT_JOURNAL_PHASES } from '@deepseek-ai/dsh-evolution-core/write'
import { journalFaceOf, recoveryBranchOf } from '../src/phase-view.ts'

it('maps every journal phase defined by core to one recovery branch and one doctor face', () => {
  const branches = {
    prepared: 'A',
    'target-pending': 'A',
    'target-written': 'B',
    'support-pending': 'B',
    'source-archiving': 'B',
    'sources-archived': 'C',
    'unit-written': 'C',
    committed: 'D',
    failed: 'A',
    'rolled-back': 'A',
  } as const
  const faces = {
    prepared: 'prepared',
    'target-pending': 'prepared',
    'target-written': 'committing',
    'support-pending': 'committing',
    'source-archiving': 'committing',
    'sources-archived': 'committing',
    'unit-written': 'committing',
    committed: 'committed',
    failed: 'failed',
    'rolled-back': 'rolled-back',
  } as const
  for (const phase of UNIT_JOURNAL_PHASES) {
    expect(recoveryBranchOf(phase), phase).toBe(branches[phase])
    expect(journalFaceOf(phase), phase).toBe(faces[phase])
  }
})
