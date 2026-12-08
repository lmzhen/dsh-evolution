// @tier pre-tag
// E2 (NFR-05 / GAP-P0-03): startup loads the run index first, then recovery settles a
// committed unit through the controlled orphan upgrade — a committed run can never stay
// failed(orphan), and a genuinely live/terminal run is never rewritten.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { newRunRegistry, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { type UnitEvidenceRecord, type UnitJournal } from '@deepseek-ai/dsh-evolution-core/write'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import type { UnitTransaction } from '../src/unit-protocol.ts'
import { recoverCommitUnits } from '../src/recovery-coordinator.ts'
import { projectRecoveredUnit } from '../src/recovery-projection.ts'
import { readRunMeta } from '../src/domain/run-coordinator.ts'
import { writeCommitReceipt } from './support/legacy-receipt.ts'
import { writeUndoReceipt } from '../src/domain/undo-receipt.ts'

const evidence: UnitEvidenceRecord = { schemaVersion: 1, unitId: 'u-1', runId: 'run-1', planDigest: 'd', state: 'complete', target: { before: 'old', after: 'new', supportDigest: '', created: false }, sources: [{ name: 'b', before: 'b', after: null, archived: true, absorbedInto: 'new' }], mutations: 1, at: 1 }
const journal: UnitJournal = { schemaVersion: 1, unitId: 'u-1', runId: 'run-1', planDigest: 'd', target: 'new', sources: ['b'], phase: 'committed', storageKey: 'k', snapshotSha256: 's', updatedAt: 1 }

function fakeUnit(overrides: Partial<UnitTransaction> = {}): UnitTransaction {
  return {
    async prepare() { throw new Error('not used') }, async commit() { throw new Error('not used') }, async verify() { return evidence },
    async rollback() { return { ok: false as const, code: 'unit-committed' as const, message: 'no' } },
    async finalize() { return { ok: true as const, evidence } },
    async rollForward() { return { ok: true as const, evidence } },
    async cancel() { return { ok: false, phase: 'none' } },
    ...overrides,
  }
}

async function homeWithJournal(phase: UnitJournal['phase']): Promise<string> {
  const home = await tempRoot('dsh-recovery-branch-b-')
  await mkdir(join(home, 'merge', 'unit-journals'), { recursive: true })
  await writeFile(join(home, 'merge', 'unit-journals', 'u.json'), JSON.stringify({ ...journal, phase }))
  return home
}

async function homeWithRun(row: Record<string, unknown>): Promise<string> {
  const home = await tempRoot('dsh-recovery-settle-')
  await mkdir(join(home, 'merge', 'unit-journals'), { recursive: true })
  await writeFile(join(home, 'merge', 'unit-journals', 'u.json'), JSON.stringify(journal))
  await writeFile(join(home, 'runs.json'), JSON.stringify({ schemaVersion: 2, runs: [row] }))
  return home
}

it('load() materializes the orphan verdict, then recovery upgrades it to succeeded', async () => {
  const home = await homeWithRun({ id: 'run-1', kind: 'merge', state: 'running', startedAt: 1, pid: 999_999 })
  const io = nodeEvolutionIo()
  const registry = newRunRegistry({ io, home, now: () => 5 })
  expect((await registry.load()).ok).toBe(true)
  expect(registry.find('run-1')?.state).toBe('failed')

  const reports = await recoverCommitUnits({ io, home, unit: fakeUnit(), now: () => 6, runs: registry })
  expect(reports[0]).toMatchObject({ action: 'finalize', ok: true, state: 'interrupted' })
  expect(registry.find('run-1')).toMatchObject({ state: 'interrupted' })
  const disk = JSON.parse(await readFile(join(home, 'runs.json'), 'utf8')) as { runs: { id: string; state: string }[] }
  expect(disk.runs.find(row => row.id === 'run-1')?.state).toBe('interrupted')
  expect(await readRunMeta(io, home, 'run-1')).toMatchObject({ phase: 'settled', stopReason: 'interrupted' })
})

it('ignores a legacy tree-change journal left in the merge directory (P1-4)', async () => {
  const home = await tempRoot('dsh-recovery-skill-unit-')
  const io = nodeEvolutionIo()
  await mkdir(join(home, 'merge', 'unit-journals'), { recursive: true })
  await writeFile(join(home, 'merge', 'unit-journals', 'u.json'), JSON.stringify({ ...journal, kind: 'tree-change', phase: 'prepared' }))
  const reports = await recoverCommitUnits({ io, home, unit: fakeUnit(), now: () => 6 })
  expect(reports).toHaveLength(1)
  expect(reports[0]).toMatchObject({ action: 'none', ok: true, code: 'skill-unit-skipped' })
})

it('C1: a failed branch-B rollForward falls back to rollback', async () => {
  const home = await homeWithJournal('target-written')
  const io = nodeEvolutionIo()
  const reports = await recoverCommitUnits({ io, home, now: () => 6, unit: fakeUnit({
    async rollForward() { return { ok: false as const, code: 'unit-rollback-blocked' as const, message: 'source checkpoint missing' } },
    async rollback() { return { ok: true as const, evidence } },
  }) })
  expect(reports[0]).toMatchObject({ branch: 'B', action: 'rollback', ok: true })
})

it('M2-09: a recovered journal is removed so a later boot does not repeat it', async () => {
  const home = await homeWithRun({ id: 'run-1', kind: 'merge', state: 'running', startedAt: 1, pid: 999_999 })
  const io = nodeEvolutionIo()
  const registry = newRunRegistry({ io, home, now: () => 5 })
  expect((await registry.load()).ok).toBe(true)
  const reports = await recoverCommitUnits({ io, home, unit: fakeUnit(), now: () => 6, runs: registry })
  expect(reports[0]).toMatchObject({ action: 'finalize', ok: true })
  await expect(readFile(join(home, 'merge', 'unit-journals', 'u.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('M2-09: one faulting unit does not abort the rest of startup recovery', async () => {
  const home = await tempRoot('dsh-recovery-isolate-')
  await mkdir(join(home, 'merge', 'unit-journals'), { recursive: true })
  await writeFile(join(home, 'merge', 'unit-journals', 'a.json'), JSON.stringify({ ...journal, unitId: 'u-a', phase: 'prepared' }))
  await writeFile(join(home, 'merge', 'unit-journals', 'b.json'), JSON.stringify({ ...journal, unitId: 'u-b', phase: 'prepared' }))
  const io = nodeEvolutionIo()
  const reports = await recoverCommitUnits({ io, home, now: () => 6, unit: fakeUnit({
    async rollback() { throw new Error('boom') },
  }) })
  expect(reports).toHaveLength(2)
  expect(reports[0]).toMatchObject({ code: 'recovery-threw', ok: false })
  expect(reports[1]).toMatchObject({ code: 'recovery-threw', ok: false })
})

it('C1: branch-B rollback failure is reported with both causes', async () => {
  const home = await homeWithJournal('target-written')
  const io = nodeEvolutionIo()
  const reports = await recoverCommitUnits({ io, home, now: () => 6, unit: fakeUnit({
    async rollForward() { return { ok: false as const, code: 'unit-rollback-blocked' as const, message: 'forward blocked' } },
    async rollback() { return { ok: false as const, code: 'unit-rollback-blocked' as const, message: 'rollback blocked' } },
  }) })
  expect(reports[0]).toMatchObject({ branch: 'B', action: 'blocked', ok: false })
  expect(reports[0]?.message).toContain('rollback blocked')
  expect(reports[0]?.message).toContain('forward blocked')
})

it('does not re-project a committed unit that already has an undo receipt', async () => {
  const home = await homeWithRun({ id: 'run-1', kind: 'merge', state: 'running', startedAt: 1, pid: 999_999 })
  const io = nodeEvolutionIo()
  await writeCommitReceipt(io, home, { runId: 'run-1', unitId: 'u-1', target: 'new', create: false, sources: ['b'], archived: ['b'], at: 1, pairKey: 'p1' })
  await writeUndoReceipt(io, home, { version: 1, runId: 'run-1', pairKey: 'p1', unitId: 'u-1', evidenceSha256: 'e', target: 'new', sources: ['b'], restoredTargetHash: 'h', restoredSourceHashes: { b: 'h' }, at: 2 })
  const reports = await recoverCommitUnits({ io, home, unit: fakeUnit(), now: () => 6 })
  expect(reports[0]).toMatchObject({ action: 'none', ok: true, code: 'undo-recorded' })
})

it('finds an undo receipt keyed by the parent run when the journal uses a stage run id', async () => {
  const home = await tempRoot('dsh-recovery-stage-undo-')
  const io = nodeEvolutionIo()
  await mkdir(join(home, 'merge', 'unit-journals'), { recursive: true })
  await writeFile(join(home, 'merge', 'unit-journals', 'u.json'), JSON.stringify({ ...journal, runId: 'run-1/pairs/abc' }))
  await writeCommitReceipt(io, home, { runId: 'run-1/pairs/abc', parentRunId: 'run-1', unitId: 'u-1', target: 'new', create: false, sources: ['b'], archived: ['b'], at: 1, pairKey: 'p1' })
  await writeUndoReceipt(io, home, { version: 1, runId: 'run-1', pairKey: 'p1', unitId: 'u-1', evidenceSha256: 'e', target: 'new', sources: ['b'], restoredTargetHash: 'h', restoredSourceHashes: { b: 'h' }, at: 2 })
  const reports = await recoverCommitUnits({ io, home, unit: fakeUnit(), now: () => 6 })
  expect(reports[0]).toMatchObject({ action: 'none', ok: true, code: 'undo-recorded' })
})

it('a run owned by a live process is never upgraded', async () => {
  const home = await homeWithRun({ id: 'run-1', kind: 'merge', state: 'running', startedAt: 1, pid: process.pid })
  const io = nodeEvolutionIo()
  const registry = newRunRegistry({ io, home, now: () => 5 })
  expect((await registry.load()).ok).toBe(true)
  expect(registry.find('run-1')?.state).toBe('running')
  expect(await registry.settleRecovered('run-1', { state: 'succeeded' })).toBe(false)
  expect(registry.find('run-1')?.state).toBe('running')
})

it('a genuine terminal verdict is terminal-once', async () => {
  const home = await homeWithRun({ id: 'run-1', kind: 'merge', state: 'failed', failure: 'merge failed', startedAt: 1, endedAt: 2, pid: 999_999 })
  const io = nodeEvolutionIo()
  const registry = newRunRegistry({ io, home, now: () => 5 })
  expect((await registry.load()).ok).toBe(true)
  expect(await registry.settleRecovered('run-1', { state: 'succeeded' })).toBe(false)
  expect(registry.find('run-1')).toMatchObject({ state: 'failed', failure: 'merge failed' })
})

it('the projection settles through settleRecovered, not the owner-only settle', async () => {
  const home = await tempRoot('dsh-recovery-projection-')
  const io = nodeEvolutionIo()
  const calls: string[] = []
  const result = await projectRecoveredUnit({
    io, home, runId: 'run-1', unitId: 'u-1', evidence, now: () => 5,
    runs: {
      async settle() { calls.push('settle') },
      async settleRecovered(id, outcome) { calls.push('settleRecovered:' + id + ':' + outcome.state); return true },
    },
  })
  expect(result).toMatchObject({ ok: true, action: 'projected' })
  expect(calls).toEqual(['settleRecovered:run-1:succeeded'])
})

it('ignores a pre-marker tree-change journal (runId === unitId) as well (P1-4 legacy)', async () => {
  const home = await tempRoot('dsh-recovery-skill-unit-legacy-')
  const io = nodeEvolutionIo()
  await mkdir(join(home, 'merge', 'unit-journals'), { recursive: true })
  await writeFile(join(home, 'merge', 'unit-journals', 'u.json'), JSON.stringify({ ...journal, kind: undefined, unitId: 'u-skill', runId: 'u-skill', phase: 'prepared' }))
  const reports = await recoverCommitUnits({ io, home, unit: fakeUnit(), now: () => 6 })
  expect(reports[0]).toMatchObject({ action: 'none', ok: true, code: 'skill-unit-skipped' })
})
