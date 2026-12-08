// @tier pre-tag
import { expect, it } from 'vitest'
import { contentHash, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { type SkillVersion } from '@deepseek-ai/dsh-evolution-core/skills'
import { type UnitEvidenceRecord } from '@deepseek-ai/dsh-evolution-core/write'
import { writeUnitEvidence, writeUnitReceipt } from '@deepseek-ai/dsh-evolution-core/write'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { writeCommitReceipt } from '../support/legacy-receipt.ts'
import { runUndoOperation } from '../../src/undo-operation.ts'
import { evidenceSha256 } from '../../src/domain/evidence-hash.ts'
import { readRunMeta, writeRunMeta } from '../../src/domain/run-coordinator.ts'
import { readUndoReceipt } from '../../src/domain/undo-receipt.ts'
import type { MergeUndoPort } from '../../src/undo-merge.ts'

const AT = '2026-10-20T00:00:00.000Z'
const version = (v: number, action: string, hash: string, beforeHash?: string): SkillVersion => ({ v, at: AT, unitId: 'u-1', action, hash, chars: 1, ...(beforeHash === undefined ? {} : { beforeHash }) })
const evidence: UnitEvidenceRecord = { schemaVersion: 1, unitId: 'u-1', runId: 'run-1', planDigest: 'd', state: 'complete', target: { before: 'body-0', after: 'body-1', supportDigest: '', created: false }, sources: [{ name: 'source', before: 'src', after: null, archived: true, absorbedInto: 'target' }], mutations: 1, at: 1 }

function port(state: { target: string | null; source: string | null; calls: string[] }): MergeUndoPort {
  return {
    async listVersions(skill) { return skill === 'target' ? [version(1, 'baseline', contentHash('body-0')), version(2, 'merge', contentHash('body-1'), contentHash('body-0'))] : [version(3, 'archive', contentHash('src'))] },
    async readSkill(skill) { return skill === 'target' ? state.target : state.source },
    async readObservation(skill, path) {
      if (path !== '') return { kind: 'absent' as const }
      const body = skill === 'target' ? state.target : state.source
      return body === null ? { kind: 'absent' as const } : { kind: 'present' as const, bytes: body }
    },
    async readBlob(hash) {
      if (hash === contentHash('body-0')) return 'body-0'
      if (hash === contentHash('src')) return 'src'
      return null
    },
    async hasArchived() { return state.source === null },
    async restoreFromArchive() { state.source = 'src'; state.calls.push('restore-source'); return { ok: true, message: 'restored' } },
    async archive(skill) { state.target = null; state.calls.push('archive:' + skill); return { ok: true, message: 'archived' } },
    async applyWrites(writes) {
      for (const write of writes) {
        if (write.path !== '') continue
        state.target = write.bytes
        state.calls.push('update-target')
      }
      return { ok: true, message: 'updated' }
    },
  }
}
async function setup(create = false): Promise<{ home: string; io: ReturnType<typeof nodeEvolutionIo>; state: { target: string | null; source: string | null; calls: string[] } }> {
  const home = await tempRoot('dsh-rg2b-undo-')
  const io = nodeEvolutionIo()
  const ev = { ...evidence, ...(create ? { target: { ...evidence.target, before: null, created: true } } : {}) }
  await writeUnitEvidence(io, home, ev)
  // DCR-36: the unit receipt (not a merge commit receipt) is the durable pair fact.
  await writeUnitReceipt(io, home, { schemaVersion: 1, unitId: 'u-1', runId: 'run-1', planDigest: 'd', target: 'target', pairKey: 'a\u0000b', archived: ['source'], at: 1, evidenceSha256: evidenceSha256(ev) })
  await writeRunMeta(io, home, { version: 1, runId: 'run-1', phase: 'settled', pairCount: 1, createdAt: AT, updatedAt: AT })
  return { home, io, state: { target: create ? 'body-1' : 'body-1', source: null, calls: [] } }
}

it('undoes a committed pair, writes undo receipt and marks the run undone', async () => {
  const { home, io, state } = await setup()
  const result = await runUndoOperation({ io, home, runId: 'run-1', port: port(state), now: () => 2 })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  expect(state.target).toBe('body-0')
  expect(state.source).toBe('src')
  expect(await readUndoReceipt(io, home, 'run-1', 'a\u0000b')).toMatchObject({ restoredTargetHash: contentHash('body-0') })
  expect((await readRunMeta(io, home, 'run-1'))?.phase).toBe('undone')
})

it('refuses a body-already-restored target whose support bytes still differ (P1-03)', async () => {
  const home = await tempRoot('dsh-rg2b-undo-support-')
  const io = nodeEvolutionIo()
  const ev: UnitEvidenceRecord = { ...evidence, target: { ...evidence.target, supportDigest: 'unit-support' } }
  await writeUnitEvidence(io, home, ev)
  await writeUnitReceipt(io, home, { schemaVersion: 1, unitId: 'u-1', runId: 'run-1', planDigest: 'd', target: 'target', pairKey: 'a\u0000b', archived: ['source'], at: 1, evidenceSha256: evidenceSha256(ev) })
  await writeRunMeta(io, home, { version: 1, runId: 'run-1', phase: 'settled', pairCount: 1, createdAt: AT, updatedAt: AT })
  const state = { target: 'body-0', source: 'src', calls: [] as string[] }
  const supportPort: MergeUndoPort = {
    ...port(state),
    async readSupportDigest() { return { kind: 'present' as const, value: 'different-support' } },
  }
  const result = await runUndoOperation({ io, home, runId: 'run-1', port: supportPort, now: () => 2 })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.code).toBe('undo-support-drift')
  expect(state.target).toBe('body-0')
  expect(await readUndoReceipt(io, home, 'run-1', 'a\u0000b')).toBeNull()
})

it('undoes all pairs of one run and target in reverse order', async () => {
  const home = await tempRoot('dsh-rg2b-undo-multi-')
  const io = nodeEvolutionIo()
  const ev1: UnitEvidenceRecord = { ...evidence, unitId: 'u-1', runId: 'run-1', target: { before: 'body-0', after: 'body-1', supportDigest: '', created: false }, sources: [{ name: 'source-1', before: 'src-1', after: null, archived: true, absorbedInto: 'target' }] }
  const ev2: UnitEvidenceRecord = { ...evidence, unitId: 'u-2', runId: 'run-1', target: { before: 'body-1', after: 'body-2', supportDigest: '', created: false }, sources: [{ name: 'source-2', before: 'src-2', after: null, archived: true, absorbedInto: 'target' }] }
  await writeUnitEvidence(io, home, ev1)
  await writeUnitEvidence(io, home, ev2)
  await writeUnitReceipt(io, home, { schemaVersion: 1, unitId: 'u-1', runId: 'run-1', planDigest: 'd', target: 'target', pairKey: 'p1', archived: ['source-1'], at: 1, evidenceSha256: evidenceSha256(ev1) })
  await writeUnitReceipt(io, home, { schemaVersion: 1, unitId: 'u-2', runId: 'run-1', planDigest: 'd', target: 'target', pairKey: 'p2', archived: ['source-2'], at: 2, evidenceSha256: evidenceSha256(ev2) })
  await writeRunMeta(io, home, { version: 1, runId: 'run-1', phase: 'settled', pairCount: 2, createdAt: AT, updatedAt: AT })
  const live = new Map<string, string | null>([['target', 'body-2'], ['source-1', null], ['source-2', null]])
  const versions = [version(1, 'baseline', contentHash('body-0')), version(2, 'merge', contentHash('body-1'), contentHash('body-0')), { ...version(3, 'merge', contentHash('body-2'), contentHash('body-1')), unitId: 'u-2' }]
  const multiPort: MergeUndoPort = {
    async listVersions(skill) { return skill === 'target' ? versions : [] },
    async readSkill(skill) { return live.get(skill) ?? null },
    async readObservation(skill, path) {
      if (path !== '') return { kind: 'absent' as const }
      const body = live.get(skill) ?? null
      return body === null ? { kind: 'absent' as const } : { kind: 'present' as const, bytes: body }
    },
    async readBlob(hash) { return hash === contentHash('body-0') ? 'body-0' : hash === contentHash('body-1') ? 'body-1' : null },
    async hasArchived() { return true },
    async restoreFromArchive(skill) { live.set(skill, skill === 'source-1' ? 'src-1' : 'src-2'); return { ok: true, message: 'restored' } },
    async archive(skill) { live.set(skill, null); return { ok: true, message: 'archived' } },
    async applyWrites(writes) {
      for (const write of writes) live.set(write.skill, write.bytes)
      return { ok: true, message: 'updated' }
    },
  }
  const result = await runUndoOperation({ io, home, runId: 'run-1', target: 'target', port: multiPort, now: () => 3 })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  expect(live.get('target')).toBe('body-0')
  expect(live.get('source-1')).toBe('src-1')
  expect(live.get('source-2')).toBe('src-2')
  expect([...result.undone].sort()).toEqual(['p1', 'p2'])
})

it('target create undo archives the target and records null restored hash', async () => {
  const { home, io, state } = await setup(true)
  const result = await runUndoOperation({ io, home, runId: 'run-1', port: port(state), now: () => 2 })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  expect(state.target).toBeNull()
  expect(await readUndoReceipt(io, home, 'run-1', 'a\u0000b')).toMatchObject({ restoredTargetHash: null })
})

it('legacy receipt without evidence is typed unavailable', async () => {
  const home = await tempRoot('dsh-rg2b-legacy-')
  const io = nodeEvolutionIo()
  await writeCommitReceipt(io, home, { runId: 'run-1', unitId: 'u-legacy', target: 'target', create: false, sources: ['source'], archived: ['source'], at: 1 })
  const result = await runUndoOperation({ io, home, runId: 'run-1', port: port({ target: 'body-1', source: null, calls: [] }), now: () => 2 })
  expect(result.ok).toBe(false)
  expect(result.code).toBe('undo-unavailable-legacy-receipt')
})

it('resumes idempotently after a crash at the undo receipt point', async () => {
  const { home, io, state } = await setup()
  let crashedOk = true
  try { await runUndoOperation({ io, home, runId: 'run-1', port: port(state), now: () => 2, onPhase: async phase => { if (phase === 'receipt') throw new Error('kill-before-receipt') } }) } catch { crashedOk = false }
  expect(crashedOk).toBe(false)
  const retried = await runUndoOperation({ io, home, runId: 'run-1', port: port(state), now: () => 3 })
  expect(retried.ok, retried.ok ? '' : retried.message).toBe(true)
  expect(await readUndoReceipt(io, home, 'run-1', 'a\u0000b')).toMatchObject({ restoredTargetHash: contentHash('body-0') })
  expect((await readRunMeta(io, home, 'run-1'))?.phase).toBe('undone')
})


it('completes a partially applied undo by planning the missing side only', async () => {
  // W9-commit-protocol §3.2: a partial state used to be refused with "manual retry required",
  // which was the one action the pass then rejected. A resumed pass now plans from the missing side.
  const { home, io, state } = await setup()
  state.target = 'body-0'
  const first = await runUndoOperation({ io, home, runId: 'run-1', port: port(state), now: () => 2 })
  expect(first.ok, first.ok ? '' : first.message).toBe(true)
  expect(await readUndoReceipt(io, home, 'run-1', 'a\u0000b')).toMatchObject({ restoredTargetHash: contentHash('body-0') })
  expect((await readRunMeta(io, home, 'run-1'))?.phase).toBe('undone')
})
