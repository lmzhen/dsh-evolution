// @tier pre-tag
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { readUnitEvidence, readUnitIndex, readUnitSnapshot, unitEvidencePath, unitIndexPath, unitSnapshotPath, unitStorageKey, upsertUnitIndex, writeUnitEvidence, writeUnitSnapshot, type UnitEvidenceRecord, type UnitSnapshot } from '../src/unit-storage.ts'

it('maps opaque unitId to a Windows-safe storage key without path separators', () => {
  const unitId = 'run-1/pairs/abc:deadbeef'
  const key = unitStorageKey(unitId)
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  expect(unitSnapshotPath('C:/home', unitId)).not.toContain(':deadbeef')
  expect(unitEvidencePath('C:/home', unitId)).not.toContain('run-1/pairs')
})

it('persists snapshot, evidence and index atomically enough for replay', async () => {
  const home = await tempRoot('dsh-unit-storage-')
  const io = nodeEvolutionIo()
  const unitId = 'run-1/pairs/abc:deadbeef'
  const snapshot: UnitSnapshot = { schemaVersion: 1, unitId, planDigest: 'd1', runId: 'run-1', target: 'alpha', targetExists: true, targetBefore: 'old', supportBefore: [{ path: 'references/a.md', content: null }], supportAfter: [{ path: 'references/a.md', content: 'new' }], sourceBefore: [{ name: 'beta', body: 'beta' }], origin: 'foreground', summary: 's', createdAt: 1 }
  await writeUnitSnapshot(io, home, snapshot)
  expect(await readUnitSnapshot(io, home, unitId)).toEqual(snapshot)
  const evidence: UnitEvidenceRecord = { schemaVersion: 1, unitId, runId: 'run-1', planDigest: 'd1', state: 'complete', target: { before: 'old', after: 'new', supportDigest: 'sd', created: false }, sources: [{ name: 'beta', before: 'beta', after: null, archived: true, absorbedInto: 'alpha' }], mutations: 2, at: 2 }
  await writeUnitEvidence(io, home, evidence)
  expect(await readUnitEvidence(io, home, unitId)).toEqual(evidence)
  expect((await readUnitIndex(io, home)).find(item => item.unitId === unitId)?.storageKey).toBe(unitStorageKey(unitId))
})

it('C6-07: corrupt unit-store files fail loud instead of reading as absent', async () => {
  const home = await tempRoot('dsh-unit-storage-corrupt-')
  const io = nodeEvolutionIo()
  const unitId = 'run-corrupt/pairs/x:1'
  await io.writeText(unitSnapshotPath(home, unitId), '{not json')
  await io.writeText(unitEvidencePath(home, unitId), '{not json')
  await io.writeText(unitIndexPath(home), '{not json')
  await expect(readUnitSnapshot(io, home, unitId)).rejects.toMatchObject({ code: 'unit-storage-corrupt' })
  await expect(readUnitEvidence(io, home, unitId)).rejects.toMatchObject({ code: 'unit-storage-corrupt' })
  await expect(readUnitIndex(io, home)).rejects.toMatchObject({ code: 'unit-storage-corrupt' })
})

it('C6-07: a corrupt index also refuses the upsert instead of rebuilding it empty', async () => {
  const home = await tempRoot('dsh-unit-index-corrupt-')
  const io = nodeEvolutionIo()
  const path = unitIndexPath(home)
  await io.writeText(path, '{not json')
  await expect(upsertUnitIndex(io, home, { unitId: 'u-1', storageKey: unitStorageKey('u-1'), runId: 'r-1', planDigest: 'd', state: 'complete', updatedAt: 1 })).rejects.toMatchObject({ code: 'unit-storage-corrupt' })
  expect(await io.readText(path)).toBe('{not json')
})
