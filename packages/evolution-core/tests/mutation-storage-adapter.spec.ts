// @tier fast
import { describe, expect, it } from 'vitest'
import { sep } from 'node:path'
import { type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { pruneTreeChangeUnits, readUnitJournal, readUnitSnapshot, unitJournalPort, unitSnapshotPath, unitSnapshotPort, type MutationJournalRecord, type MutationSnapshot } from '@deepseek-ai/dsh-evolution-core/write'

class MemoryIo implements EvolutionIoLike {
  readonly files = new Map<string, string>()
  async readText(path: string): Promise<string | null> { return this.files.get(path) ?? null }
  async writeText(path: string, content: string): Promise<void> { this.files.set(path, content) }
  async remove(path: string): Promise<void> { this.files.delete(path) }
  async list(path: string): Promise<string[]> {
    const prefix = path.endsWith(sep) ? path : path + sep
    return [...this.files.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))
  }
  async exists(path: string): Promise<boolean> { return this.files.has(path) }
  async rename(from: string, to: string): Promise<void> { const value = this.files.get(from); if (value !== undefined) { this.files.delete(from); this.files.set(to, value) } }
  async copy(from: string, to: string): Promise<void> { const value = this.files.get(from); if (value !== undefined) this.files.set(to, value) }
}

const HOME = 'D:/home'
const SNAP: MutationSnapshot = {
  unitId: 'u-1',
  journalId: 'j-1',
  owner: 'foreground',
  runId: 'u-1',
  state: 'committed',
  createdAt: 1,
  ops: [
    { target: 'D:/skills/source/SKILL.md', before: 'old', after: 'new', skill: 'source' },
    { target: 'D:/skills/source/references/a.md', before: null, after: 'a', skill: 'source' },
  ],
}

describe('unit storage adapters', () => {
  it('round-trips a tree-change snapshot through UnitSnapshot', async () => {
    const io = new MemoryIo()
    const port = unitSnapshotPort(io, HOME)
    await port.write(SNAP)
    const read = await port.read('u-1')
    expect(read).toEqual(SNAP)
    expect(await readUnitSnapshot(io, HOME, 'u-1', 'skill')).not.toBeNull()
    expect(await readUnitSnapshot(io, HOME, 'u-1')).toBeNull()
  })

  it('writes the minimal tree-change schema and still reads legacy fake-merge bytes', async () => {
    const io = new MemoryIo()
    const port = unitSnapshotPort(io, HOME)
    await port.write(SNAP)
    const raw = io.files.get(unitSnapshotPath(HOME, 'u-1', 'skill')) ?? ''
    const parsed = JSON.parse(raw) as Record<string, unknown>
    expect(parsed).toMatchObject({ schemaVersion: 2, kind: 'tree-change', unitId: 'u-1' })
    expect(parsed).not.toHaveProperty('planDigest')
    expect(parsed).not.toHaveProperty('targetBefore')
    expect(parsed).not.toHaveProperty('summary')
    // bytes written by the previous adapter (fake merge fields) still read back.
    io.files.set(unitSnapshotPath(HOME, 'legacy-u', 'skill'), JSON.stringify({
      schemaVersion: 1, unitId: 'legacy-u', kind: 'tree-change', mutationState: 'committed', createdAt: 6,
      planDigest: 'old', runId: 'legacy-u', target: '', targetExists: true, targetBefore: null,
      supportBefore: [], supportAfter: [], sourceBefore: [], origin: 'foreground', summary: 'tree-change legacy-u',
      ops: [{ target: 'D:/skills/a/SKILL.md', before: 'b', after: 'a' }],
    }))
    expect(await port.read('legacy-u')).toMatchObject({ unitId: 'legacy-u', state: 'committed', ops: [{ target: 'D:/skills/a/SKILL.md' }] })
  })

  it('persists undone state', async () => {
    const io = new MemoryIo()
    const port = unitSnapshotPort(io, HOME)
    await port.write({ ...SNAP, state: 'undone' })
    expect((await port.read('u-1'))?.state).toBe('undone')
  })

  it('lists only prepared tree-change snapshots for boot recovery', async () => {
    const io = new MemoryIo()
    const port = unitSnapshotPort(io, HOME)
    await port.write({ ...SNAP, unitId: 'prepared', state: 'prepared' })
    await port.write({ ...SNAP, unitId: 'reverting', state: 'reverting' })
    await port.write({ ...SNAP, unitId: 'committed', state: 'committed' })
    const prepared = await port.listPrepared?.() ?? []
    expect(prepared.map(item => item.unitId)).toEqual(['prepared'])
    expect(prepared[0]?.journalId).toBe('j-1')
    const unsettled = await port.listUnsettled?.() ?? []
    expect(unsettled.map(item => item.unitId).sort()).toEqual(['prepared', 'reverting'])
  })

  it('writes the skill-owned unit journal', async () => {
    const io = new MemoryIo()
    const port = unitJournalPort(io, HOME)
    const record: MutationJournalRecord = { unitId: 'u-1', phase: 'committed', changed: ['D:/skills/source/SKILL.md'] }
    await port.write(record)
    const journal = await readUnitJournal(io, HOME, 'u-1', 'skill')
    expect(journal?.unitId).toBe('u-1')
    expect(journal?.phase).toBe('committed')
    expect(journal?.kind).toBe('tree-change')
    expect(await readUnitJournal(io, HOME, 'u-1')).toBeNull()
  })

  it('prunes only terminal tree-change snapshots past the retention cap', async () => {
    const io = new MemoryIo()
    const port = unitSnapshotPort(io, HOME)
    await port.write({ ...SNAP, unitId: 'old', journalId: 'j-old', createdAt: 1 })
    await unitJournalPort(io, HOME).write({ unitId: 'old', journalId: 'j-old', phase: 'committed', changed: [] })
    await port.write({ ...SNAP, unitId: 'new', createdAt: 2 })
    await port.write({ ...SNAP, unitId: 'prepared', state: 'prepared', createdAt: 3 })
    await port.write({ ...SNAP, unitId: 'reverting', state: 'reverting', createdAt: 4 })
    expect(await pruneTreeChangeUnits(io, HOME, 1)).toBe(1)
    expect(await readUnitSnapshot(io, HOME, 'old', 'skill')).toBeNull()
    expect(await readUnitJournal(io, HOME, 'j-old', 'skill')).toBeNull()
    expect(await readUnitSnapshot(io, HOME, 'new', 'skill')).not.toBeNull()
    expect(await readUnitSnapshot(io, HOME, 'prepared', 'skill')).not.toBeNull()
    expect(await readUnitSnapshot(io, HOME, 'reverting', 'skill')).not.toBeNull()
  })

  it('maps undone to the journal rolled-back phase', async () => {
    const io = new MemoryIo()
    const port = unitJournalPort(io, HOME)
    await port.write({ unitId: 'u-2', phase: 'undone', changed: [] })
    expect((await readUnitJournal(io, HOME, 'u-2', 'skill'))?.phase).toBe('rolled-back')
  })
})
