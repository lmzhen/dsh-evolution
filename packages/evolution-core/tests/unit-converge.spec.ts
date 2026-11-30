// @tier fast
import { describe, expect, it } from 'vitest'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { UnitKernel, type MutationRequest, type MutationSnapshot, type MutationSnapshotPort } from '@deepseek-ai/dsh-evolution-core/write'

class MemoryIo implements EvolutionIoLike {
  readonly files = new Map<string, string>()
  readonly writes: string[] = []
  async readText(path: string): Promise<string | null> { return this.files.get(path) ?? null }
  async writeText(path: string, content: string): Promise<void> { this.writes.push(path); this.files.set(path, content) }
  async remove(path: string): Promise<void> { this.files.delete(path) }
  async list(): Promise<string[]> { return [] }
  async exists(path: string): Promise<boolean> { return this.files.has(path) }
  async rename(from: string, to: string): Promise<void> { const value = this.files.get(from); if (value !== undefined) { this.files.delete(from); this.files.set(to, value) } }
  async copy(from: string, to: string): Promise<void> { const value = this.files.get(from); if (value !== undefined) this.files.set(to, value) }
}

const LIMITS = { maxSkillFileBytes: 1000, maxSkillContentChars: 1000 }

function request(overrides: Partial<MutationRequest> = {}): MutationRequest {
  return {
    name: 'source',
    roots: [{ name: 'source', protection: 'write' }],
    ops: [
      { kind: 'write', target: 'source/SKILL.md', content: 'after', expected: 'before', skill: 'source' },
    ],
    origin: 'foreground',
    auditAction: 'extract',
    auditSummary: 'demo',
    eventAction: 'extract',
    ...overrides,
  }
}

function snapshot(overrides: Partial<MutationSnapshot> = {}): MutationSnapshot {
  return {
    unitId: 'u1',
    state: 'committed',
    ops: [{ target: 'source/SKILL.md', before: 'before', after: 'after' }],
    createdAt: 1,
    ...overrides,
  }
}

class MemorySnapshots implements MutationSnapshotPort {
  readonly items = new Map<string, MutationSnapshot>()
  readonly writes: MutationSnapshot[] = []
  failWrite = false
  async write(value: MutationSnapshot): Promise<void> {
    if (this.failWrite) throw new Error('snapshot write failed')
    this.writes.push(value)
    this.items.set(value.unitId, value)
  }
  async read(unitId: string): Promise<MutationSnapshot | null> { return this.items.get(unitId) ?? null }
  async listPrepared(): Promise<MutationSnapshot[]> { return [...this.items.values()].filter(item => item.state === 'prepared') }
  async listUnsettled(): Promise<MutationSnapshot[]> { return [...this.items.values()].filter(item => item.state === 'prepared' || item.state === 'reverting') }
}

function unit(io: MemoryIo, snapshots: MemorySnapshots): UnitKernel {
  return new UnitKernel({ nested: true, io, limits: LIMITS, snapshots })
}

describe('UnitKernel convergence', () => {
  it('does not write any op when the prepared snapshot cannot be written', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'before')
    const snapshots = new MemorySnapshots(); snapshots.failWrite = true
    const result = await unit(io, snapshots).apply(request())
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('snapshot-unavailable')
    expect(io.files.get('source/SKILL.md')).toBe('before')
    expect(io.writes).toEqual([])
  })

  it('recover converges a prepared unit to before and writes undone', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'after')
    const snapshots = new MemorySnapshots(); snapshots.items.set('u1', snapshot({ state: 'prepared' }))
    const result = await unit(io, snapshots).recover('u1')
    expect(result.ok).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('before')
    expect(snapshots.items.get('u1')?.state).toBe('undone')
  })

  it('recoverPrepared scans reverting units through listUnsettled', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'before')
    const snapshots = new MemorySnapshots(); snapshots.items.set('u1', snapshot({ state: 'reverting' }))
    const results = await unit(io, snapshots).recoverPrepared()
    expect(results).toHaveLength(1)
    expect(results[0]?.ok).toBe(true)
    expect(snapshots.items.get('u1')?.state).toBe('undone')
  })

  it('recover resumes a reverting unit idempotently', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'before')
    const snapshots = new MemorySnapshots(); snapshots.items.set('u1', snapshot({ state: 'reverting' }))
    const result = await unit(io, snapshots).recover('u1')
    expect(result.ok).toBe(true)
    expect(io.writes).toEqual([])
    expect(snapshots.items.get('u1')?.state).toBe('undone')
  })

  it('re-reads the snapshot after the lock and refuses to roll back a committed unit', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'after')
    const snapshots = new MemorySnapshots(); snapshots.items.set('u1', snapshot({ state: 'prepared' }))
    const lock = { async acquire() { snapshots.items.set('u1', snapshot({ state: 'committed' })); return { async release() {} } } }
    const kernel = new UnitKernel({ io, limits: LIMITS, lock, snapshots })
    const result = await kernel.recover('u1')
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('recover-not-needed')
    expect(io.files.get('source/SKILL.md')).toBe('after')
  })

  it('refuses the whole convergence before writing on drift', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'after')
    io.files.set('source/OTHER.md', 'drift')
    const snapshots = new MemorySnapshots()
    snapshots.items.set('u1', snapshot({ state: 'prepared', ops: [
      { target: 'source/SKILL.md', before: 'before', after: 'after' },
      { target: 'source/OTHER.md', before: 'other-before', after: 'other-after' },
    ] }))
    const result = await unit(io, snapshots).recover('u1')
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('recover-drift')
    expect(io.files.get('source/SKILL.md')).toBe('after')
    expect(io.files.get('source/OTHER.md')).toBe('drift')
    expect(io.writes).toEqual([])
    expect(snapshots.writes).toEqual([])
  })

  it('undo writes reverting before restoring and finishes undone', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'after')
    const snapshots = new MemorySnapshots(); snapshots.items.set('u1', snapshot())
    const result = await unit(io, snapshots).undo('u1')
    expect(result.ok).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('before')
    expect(snapshots.writes.map(item => item.state)).toEqual(['reverting', 'undone'])
  })

  it('undo on a reverting snapshot resumes rather than restarting', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'before')
    const snapshots = new MemorySnapshots(); snapshots.items.set('u1', snapshot({ state: 'reverting' }))
    const result = await unit(io, snapshots).undo('u1')
    expect(result.ok).toBe(true)
    expect(io.writes).toEqual([])
    expect(snapshots.writes.map(item => item.state)).toEqual(['undone'])
  })

  it('returns a typed failure when the reverting snapshot cannot be written', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'after')
    const snapshots = new MemorySnapshots(); snapshots.items.set('u1', snapshot()); snapshots.failWrite = true
    const result = await unit(io, snapshots).undo('u1')
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('undo-failed')
    expect(io.files.get('source/SKILL.md')).toBe('after')
    expect(io.writes).toEqual([])
  })

  it('treats a journal failure after the undone snapshot as diagnostic', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'after')
    const snapshots = new MemorySnapshots(); snapshots.items.set('u1', snapshot())
    const kernel = new UnitKernel({ nested: true, io, limits: LIMITS, snapshots, journal: { async write() { throw new Error('journal down') } } })
    const result = await kernel.undo('u1')
    expect(result.ok).toBe(true)
    expect(snapshots.items.get('u1')?.state).toBe('undone')
  })
})
