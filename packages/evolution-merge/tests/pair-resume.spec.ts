import { seedRow } from './support/seed-row.ts'
// @tier pre-tag
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import {
  loadMergeState,
  pairKey,
  rowIdOf,
  runPairCommand,
  runResumeCommand,
  type MergeDecision,
  type MergeRegistryPort,
  type MergeRow,
  type ScanPorts,
} from '../src/index.ts'

const AT = '2026-10-20T00:00:00.000Z'
const DECISION: MergeDecision = { shouldMerge: true, mode: 'merge-into-existing', target: 'a', sources: ['a', 'b'], rationale: 'same', targetRevisionRef: { kind: 'present', sha256: 'target-before' }, sourceRevisionRef: { kind: 'present', sha256: 'sources-before' }, sourceRevisions: { a: { kind: 'present', sha256: 'a-before' }, b: { kind: 'present', sha256: 'b-before' } }, supportDigest: 'support-before' }

function registry(): MergeRegistryPort {
  return {
    async begin() { return { id: 'run-1', signal: new AbortController().signal, startedAt: 100 } },
    async stage() {},
    async settle() {},
  }
}

function ports(): ScanPorts {
  return {
    async screening() { return [{ a: 'a', b: 'b' }] },
    async round1() { return { kind: 'keep' } },
    async round2() { return { kind: 'merged', unitId: 'u-1', archived: ['b'] } },
  }
}

it('runs an explicit pair through the scan shell', async () => {
  const home = await tempRoot('dsh-merge-pair-command-')
  const io = nodeEvolutionIo()
  const result = await runPairCommand({
    io, home, registry: registry(), ports: ports(), a: 'a', b: 'b',
    approval: false, platformWrite: true, now: () => 200,
  })
  expect(result.ok).toBe(true)
  expect((await loadMergeState(io, home)).state.rows.map(row => row.state)).toEqual(['skipped'])
})

it('P1-04: refuses to resume a persisted decision without revision anchors (revisions-missing)', async () => {
  const home = await tempRoot('dsh-merge-resume-anchors-')
  const io = nodeEvolutionIo()
  const key = pairKey('a', 'b')
  const legacy = { ...DECISION } as Partial<MergeDecision>
  delete legacy.targetRevisionRef
  delete legacy.sourceRevisionRef
  delete legacy.sourceRevisions
  const row: MergeRow = {
    id: rowIdOf(key), pairKey: key, a: 'a', b: 'b', state: 'fuse', queue: 'fuse',
    decision: legacy as MergeDecision, runId: 'parent-run', createdAt: AT, updatedAt: AT,
  }
  await seedRow(io, home, row)
  const result = await runResumeCommand({
    approval: true, io, home, registry: registry(), ports: ports(), rowId: row.id,
    platformWrite: true, now: () => 200,
  })
  expect(result.ok).toBe(false)
  expect((result as { error?: { code?: string } }).error?.code).toBe('revisions-missing')
})

it('resumes a fuse row with its persisted decision', async () => {
  const home = await tempRoot('dsh-merge-resume-command-')
  const io = nodeEvolutionIo()
  const key = pairKey('a', 'b')
  const row: MergeRow = {
    id: rowIdOf(key), pairKey: key, a: 'a', b: 'b', state: 'fuse', queue: 'fuse',
    decision: DECISION, runId: 'parent-run', createdAt: AT, updatedAt: AT,
  }
  await seedRow(io, home, row)
  const result = await runResumeCommand({
    approval: true,    io, home, registry: registry(), ports: ports(), rowId: row.id,
    platformWrite: true, now: () => 200,
  })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  if (!result.ok) return
  if (!('report' in result)) return
  expect(result.report.totals.merged).toBe(1)
  expect((await loadMergeState(io, home)).state.rows).toEqual([])
})
