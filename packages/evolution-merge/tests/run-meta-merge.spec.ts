// @tier fast
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { readRunMeta, writeRunMeta, type MergeRunMeta } from '../src/domain/run-coordinator.ts'

const base = (phase: MergeRunMeta['phase']): MergeRunMeta => ({
  version: 1, runId: 'run-1', phase, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})

it('preserves degraded and terminal phase across overlapping run-meta writes', async () => {
  const home = await tempRoot('dsh-run-meta-merge-')
  const io = nodeEvolutionIo()
  await writeRunMeta(io, home, base('running'))
  await writeRunMeta(io, home, { ...base('running'), degraded: true, stopReason: 'degraded' })
  await writeRunMeta(io, home, { ...base('settled'), stopReason: 'completed' })
  await writeRunMeta(io, home, { ...base('running'), degraded: true })
  const meta = await readRunMeta(io, home, 'run-1')
  expect(meta).toMatchObject({ phase: 'settled', degraded: true, stopReason: 'completed' })
})

it('rejects a stale run-meta revision', async () => {
  const home = await tempRoot('dsh-run-meta-cas-')
  const io = nodeEvolutionIo()
  await writeRunMeta(io, home, base('running'))
  const first = await readRunMeta(io, home, 'run-1')
  if (first?.revision === undefined) throw new Error('missing revision')
  await writeRunMeta(io, home, { ...base('settled'), revision: first.revision })
  await expect(writeRunMeta(io, home, { ...base('cancelled'), revision: first.revision })).rejects.toThrow('revision conflict')
})

it('does not swallow a revision conflict raised inside the transaction (M3-03)', async () => {
  const home = await tempRoot('dsh-run-meta-cas-race-')
  const io = nodeEvolutionIo()
  await writeRunMeta(io, home, base('running'))
  const first = await readRunMeta(io, home, 'run-1')
  if (first?.revision === undefined) throw new Error('missing revision')
  const outcomes = await Promise.allSettled([
    writeRunMeta(io, home, { ...base('settled'), revision: first.revision }),
    writeRunMeta(io, home, { ...base('cancelled'), revision: first.revision }),
  ])
  expect(outcomes.filter(outcome => outcome.status === 'rejected')).toHaveLength(1)
  const meta = await readRunMeta(io, home, 'run-1')
  expect(meta?.revision).toBe(2)
  expect(['settled', 'cancelled']).toContain(meta?.phase)
})
