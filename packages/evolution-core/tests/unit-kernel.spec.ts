// @tier fast
import { describe, expect, it } from 'vitest'
import { type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { UnitKernel, type MutationRequest, type MutationLockPort, type MutationJournalRecord, type MutationSnapshotPort, type UnitKernelHooks, type PreparedMutation } from '@deepseek-ai/dsh-evolution-core/write'

class MemoryIo implements EvolutionIoLike {
  readonly files = new Map<string, string>()
  failWrite: string | undefined
  failedOnce = false
  async readText(path: string): Promise<string | null> { return this.files.get(path) ?? null }
  async writeText(path: string, content: string): Promise<void> {
    if (!this.failedOnce && this.failWrite !== undefined && path.includes(this.failWrite)) {
      this.failedOnce = true
      throw new Error('injected write failure')
    }
    this.files.set(path, content)
  }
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
      { kind: 'write', target: 'source/SKILL.md', content: 'new', expected: 'old', skill: 'source' },
    ],
    origin: 'foreground',
    auditAction: 'extract',
    auditSummary: 'demo',
    eventAction: 'extract',
    ...overrides,
  }
}

function unit(io: MemoryIo, overrides: { lock?: MutationLockPort; serial?: <T>(task: () => Promise<T>) => Promise<T>; targetKeys?: readonly string[]; journal?: { write(record: MutationJournalRecord): Promise<void> }; snapshots?: MutationSnapshotPort; hooks?: UnitKernelHooks; context?: { owner: 'foreground' | 'background_review'; runId: string; leaseId: string } } = {}) {
  return new UnitKernel({ io, limits: LIMITS, ...(overrides.lock === undefined ? { nested: true } : {}), ...overrides })
}

class MemorySnapshots implements MutationSnapshotPort {
  readonly items = new Map<string, Parameters<MutationSnapshotPort['write']>[0]>()
  async write(snapshot: Parameters<MutationSnapshotPort['write']>[0]): Promise<void> { this.items.set(snapshot.unitId, snapshot) }
  async read(unitId: string): Promise<Parameters<MutationSnapshotPort['write']>[0] | null> { return this.items.get(unitId) ?? null }
  async listPrepared(): Promise<Array<Parameters<MutationSnapshotPort['write']>[0]>> { return [...this.items.values()].filter(item => item.state === 'prepared') }
}

class CommittedWarningIo extends MemoryIo {
  override async writeText(path: string, content: string): Promise<void> {
    this.files.set(path, content)
    throw Object.assign(new Error('simulated dir-fsync failure'), { committed: true })
  }
}

describe('UnitKernel executor', () => {
  it('refuses construction without a lock or an explicit nested mark', () => {
    expect(() => new UnitKernel({ io: new MemoryIo(), limits: LIMITS })).toThrow(/lock.*nested/i)
  })

  it('aborts a multi-target unit without partial writes when one target is stale', async () => {
    const io = new MemoryIo()
    io.files.set('source/A.md', 'oldA')
    io.files.set('source/B.md', 'changedB')
    const result = await unit(io).apply(request({
      ops: [
        { kind: 'write', target: 'source/A.md', content: 'newA', expected: 'oldA', skill: 'source' },
        { kind: 'write', target: 'source/B.md', content: 'newB', expected: 'oldB', skill: 'source' },
      ],
    }))
    expect(result.ok).toBe(false)
    expect(io.files.get('source/A.md')).toBe('oldA')
    expect(io.files.get('source/B.md')).toBe('changedB')
  })

  it('apply goes through the serial ordering gate', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'old')
    const order: string[] = []
    const serial = async <T>(task: () => Promise<T>): Promise<T> => {
      order.push('enter')
      const result = await task()
      order.push('exit')
      return result
    }
    const result = await unit(io, { serial }).apply(request())
    expect(result.ok).toBe(true)
    expect(order).toEqual(['enter', 'exit'])
  })

  it('prepare is side-effect free and commit is the only writer', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'old')
    const snapshots = new MemorySnapshots()
    const journals: MutationJournalRecord[] = []
    const unitKernel = unit(io, { snapshots, journal: { async write(record) { journals.push(record) } } })
    const prepared = await unitKernel.prepare(request())
    expect(prepared).toMatchObject({ kind: 'prepared' })
    expect(io.files.get('source/SKILL.md')).toBe('old')
    expect(snapshots.items.size).toBe(0)
    expect(journals).toHaveLength(0)
    const result = await unitKernel.commit(prepared as PreparedMutation)
    expect(result.ok).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('new')
    expect([...snapshots.items.values()]).toHaveLength(1)
    expect([...snapshots.items.values()][0]).toMatchObject({ state: 'committed' })
  })

  it('a prepared handle can be released without committing', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'old')
    const unitKernel = unit(io)
    const prepared = await unitKernel.prepare(request())
    expect(prepared).toMatchObject({ kind: 'prepared' })
    await (prepared as PreparedMutation).release()
    // Re-acquiring proves the lease/claim was released.
    const again = await unitKernel.prepare(request())
    expect(again).toMatchObject({ kind: 'prepared' })
    await (again as PreparedMutation).release()
    expect(io.files.get('source/SKILL.md')).toBe('old')
  })

  it('consumes a prepared handle once and keeps release idempotent', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'old')
    const unitKernel = unit(io, { snapshots: new MemorySnapshots() })
    const prepared = await unitKernel.prepare(request())
    expect((await unitKernel.commit(prepared as PreparedMutation)).ok).toBe(true)
    const second = await unitKernel.commit(prepared as PreparedMutation)
    expect(second.ok).toBe(false)
    expect(second.errors[0]?.code).toBe('unit-handle-consumed')
    await (prepared as PreparedMutation).release()
    await (prepared as PreparedMutation).release()
    expect(io.files.get('source/SKILL.md')).toBe('new')
  })

  it('treats a journal committed failure as a warning, never as a rollback after the snapshot committed', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'old')
    const snapshots = new MemorySnapshots()
    const journal = { async write(record: MutationJournalRecord) { if (record.phase === 'committed') throw new Error('journal disk full') } }
    const result = await unit(io, { snapshots, journal }).apply(request())
    expect(result.ok).toBe(true)
    expect(result.warnings?.join(' ')).toContain('journal committed write failed')
    expect(io.files.get('source/SKILL.md')).toBe('new')
    expect([...snapshots.items.values()][0]).toMatchObject({ state: 'committed' })
  })

  it('keeps the structured failure when the journal failed record also throws', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'old')
    io.failWrite = 'source/SKILL.md'
    const journal = { async write(record: MutationJournalRecord) { if (record.phase === 'failed') throw new Error('journal unavailable') } }
    const result = await unit(io, { journal }).apply(request({ ops: [{ kind: 'write', target: 'source/SKILL.md', content: 'new', expected: 'old' }] }))
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('write-failed')
  })

  it('derives recovery lock keys from the snapshot', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'new')
    const seen: Array<readonly string[] | undefined> = []
    const lock = {
      async acquire(keys?: readonly string[]): Promise<{ release(): Promise<void> }> {
        seen.push(keys)
        return { async release() {} }
      },
    }
    const snapshot = {
      unitId: 'recover-1',
      state: 'prepared' as const,
      ops: [{ kind: 'write' as const, target: 'source/SKILL.md', before: 'old', after: 'new', skill: 'source' }],
    }
    const unit = new UnitKernel({
      io,
      limits: LIMITS,
      lock,
      targetKeysForSnapshot: () => ['skill::source'],
      snapshots: {
        async read() { return snapshot },
        async write() {},
        async listPrepared() { return [snapshot] },
      },
    })
    await unit.recover('recover-1')
    expect(seen[0]).toEqual(['skill::source'])
  })

  it('passes canonical target keys to a keyed lock port', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const seen: Array<readonly string[] | undefined> = []
    const lock = {
      async acquire(keys?: readonly string[]): Promise<{ release(): Promise<void> }> {
        seen.push(keys)
        return { async release() {} }
      },
    }
    const result = await unit(io, { lock, targetKeys: ['skill::source'] }).apply(request())
    expect(result.ok).toBe(true)
    expect(seen).toEqual([['skill::source']])
  })

  it('passes undefined when no target keys are configured', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const seen: Array<readonly string[] | undefined> = []
    const lock = {
      async acquire(keys?: readonly string[]): Promise<{ release(): Promise<void> }> {
        seen.push(keys)
        return { async release() {} }
      },
    }
    await unit(io, { lock }).apply(request())
    expect(seen).toEqual([undefined])
  })

  it('writes the plan and journals committed', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const events: string[] = []
    const result = await unit(io, { journal: { async write(record) { events.push(record.phase) } } }).apply(request())
    expect(result.ok).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('new')
    expect(events).toEqual(['prepared', 'unit-written', 'committed'])
  })

  it('stamps the mutation context on snapshots', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const snapshots = new MemorySnapshots()
    const result = await unit(io, { snapshots, context: { owner: 'background_review', runId: 'review-1', leaseId: 'lease-1' } }).apply(request())
    expect(result.ok).toBe(true)
    expect([...snapshots.items.values()][0]).toMatchObject({ owner: 'background_review', runId: 'review-1', leaseId: 'lease-1', state: 'committed' })
  })

  it('stamps the run id onto journal records when a context is present', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const records: MutationJournalRecord[] = []
    await unit(io, { journal: { async write(record) { records.push(record) } }, context: { owner: 'background_review', runId: 'review-2', leaseId: 'lease-2' } }).apply(request())
    expect(records[0]?.runId).toBe('review-2')
    expect(records.every(record => record.runId === 'review-2')).toBe(true)
  })

  it('acquires and releases an optional target claim around the write', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    let acquired = 0
    let released = 0
    const unitWithClaim = new UnitKernel({ io, limits: LIMITS, nested: true, claimRunId: 'run-1', claim: { async acquire(target, runId) { acquired += 1; expect(target).toBe('source'); expect(runId).toBe('run-1'); return { async release() { released += 1 } } } } })
    const result = await unitWithClaim.apply(request())
    expect(result.ok).toBe(true)
    expect(acquired).toBe(1)
    expect(released).toBe(1)
  })

  it('refuses the write when the target claim cannot be acquired', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const unitWithClaim = new UnitKernel({ io, limits: LIMITS, nested: true, claimRunId: 'run-1', claim: { async acquire() { throw new Error('claim busy') } } })
    const result = await unitWithClaim.apply(request())
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('claim-failed')
    expect(io.files.get('source/SKILL.md')).toBe('old')
  })

  it('keeps a committed-only write as success with a warning', async () => {
    const io = new CommittedWarningIo(); io.files.set('source/SKILL.md', 'old')
    const result = await unit(io).apply(request())
    expect(result.ok).toBe(true)
    expect(result.warnings?.[0]).toContain('dir-fsync')
    expect(io.files.get('source/SKILL.md')).toBe('new')
  })

  it('refuses a CAS drift before any write', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'other')
    const result = await unit(io).apply(request())
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('cas-drift')
    expect(io.files.get('source/SKILL.md')).toBe('other')
  })

  it('P1-1: re-checks the baseline inside the bound transact', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    let mutated = false
    const transact = (async (backend: EvolutionIoLike, path: string, task: (current: string | null) => string | null | Promise<string | null>) => {
      const memory = backend as MemoryIo
      if (!mutated) { mutated = true; memory.files.set(path, 'CONCURRENT') }
      const next = await task(await memory.readText(path))
      if (next === null) memory.files.delete(path)
      else memory.files.set(path, next)
    }) as never
    const result = await new UnitKernel({ io, limits: LIMITS, nested: true, transact }).apply(request())
    expect(result.ok).toBe(false)
    expect(io.files.get('source/SKILL.md')).toBe('CONCURRENT')
  })

  it('P1-2: a conflict inside io.transact does not roll stale bytes back over the concurrent write', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    ;(io as unknown as { transact: (path: string, task: (current: string | null) => string | null | Promise<string | null>) => Promise<void> }).transact = async (path, task) => {
      io.files.set(path, 'CONCURRENT')
      const next = await task(await io.readText(path))
      if (next === null) io.files.delete(path)
      else io.files.set(path, next)
    }
    const result = await unit(io).apply(request())
    expect(result.ok).toBe(false)
    expect(io.files.get('source/SKILL.md')).toBe('CONCURRENT')
  })

  it('P2-1: writes the committed snapshot before the committed journal', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const order: string[] = []
    const snapshots: MutationSnapshotPort = {
      async write(snapshot) { order.push('snapshot:' + snapshot.state) },
      async read() { return null },
      async listPrepared() { return [] },
    }
    const result = await unit(io, {
      snapshots,
      journal: { async write(record) { order.push('journal:' + record.phase) } },
    }).apply(request())
    expect(result.ok).toBe(true)
    expect(order.indexOf('snapshot:committed')).toBeGreaterThan(-1)
    expect(order.indexOf('journal:committed')).toBeGreaterThan(order.indexOf('snapshot:committed'))
  })

class BumpAfterWriteIo extends MemoryIo {
  override async writeText(path: string, content: string): Promise<void> {
    await super.writeText(path, content)
    if (path.endsWith('b.md')) this.files.set(path, 'external')
  }
}

  it('A5: continues compensation past a blocked target', async () => {
    const io = new BumpAfterWriteIo()
    io.files.set('source/a.md', 'oldA')
    io.files.set('source/b.md', 'oldB')
    io.files.set('source/c.md', 'oldC')
    io.failWrite = 'c.md'
    const result = await unit(io).apply(request({
      ops: [
        { kind: 'write', target: 'source/a.md', content: 'newA', expected: 'oldA', skill: 'source' },
        { kind: 'write', target: 'source/b.md', content: 'newB', expected: 'oldB', skill: 'source' },
        { kind: 'write', target: 'source/c.md', content: 'newC', expected: 'oldC', skill: 'source' },
      ],
    }))
    expect(result.ok).toBe(false)
    expect(io.files.get('source/a.md')).toBe('oldA')
    expect(io.files.get('source/b.md')).toBe('external')
    expect(result.errors[0]?.message).toContain('rollback incomplete')
  })

  it('rolls back a later write failure', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'old-a')
    io.files.set('source/references/b.md', 'old-b')
    io.failWrite = 'b.md'
    const result = await unit(io).apply(request({ ops: [
      { kind: 'write', target: 'source/SKILL.md', content: 'new-a', expected: 'old-a', skill: 'source' },
      { kind: 'write', target: 'source/references/b.md', content: 'new-b', expected: 'old-b', skill: 'source' },
    ] }))
    expect(result.ok).toBe(false)
    expect(io.files.get('source/SKILL.md')).toBe('old-a')
    expect(io.files.get('source/references/b.md')).toBe('old-b')
  })

  it('dry-run writes nothing', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const result = await unit(io).apply(request({ dryRun: true }))
    expect(result.ok).toBe(true)
    expect(result.dryRun).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('old')
  })

  it('undo restores the previous bytes and marks the snapshot undone', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const snapshots = new MemorySnapshots()
    const result = await unit(io, { snapshots }).apply(request())
    expect(result.ok).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('new')
    const undo = await unit(io, { snapshots }).undo(result.unitId)
    expect(undo.ok).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('old')
    expect(snapshots.items.get(result.unitId)?.state).toBe('undone')
  })

  it('recovers a prepared unit to before bytes', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const snapshots = new MemorySnapshots()
    await snapshots.write({ unitId: 'prepared-1', state: 'prepared', createdAt: 1, ops: [{ target: 'source/SKILL.md', before: 'old', after: 'new', skill: 'source' }] })
    io.files.set('source/SKILL.md', 'new')
    const result = await unit(io, { snapshots }).recover('prepared-1')
    expect(result.ok).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('old')
    expect(snapshots.items.get('prepared-1')?.state).toBe('undone')
  })

  it('recoverPrepared processes every prepared snapshot', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'new')
    const snapshots = new MemorySnapshots()
    await snapshots.write({ unitId: 'boot-1', state: 'prepared', createdAt: 1, ops: [{ target: 'source/SKILL.md', before: 'old', after: 'new', skill: 'source' }] })
    const results = await unit(io, { snapshots }).recoverPrepared()
    expect(results).toHaveLength(1)
    expect(results[0]?.ok).toBe(true)
    expect(io.files.get('source/SKILL.md')).toBe('old')
  })

  it('refuses recovery when a prepared target drifted', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'other')
    const snapshots = new MemorySnapshots()
    await snapshots.write({ unitId: 'prepared-2', state: 'prepared', createdAt: 1, ops: [{ target: 'source/SKILL.md', before: 'old', after: 'new', skill: 'source' }] })
    const result = await unit(io, { snapshots }).recover('prepared-2')
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('recover-drift')
    expect(io.files.get('source/SKILL.md')).toBe('other')
  })

  it('refuses undo after target drift', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const snapshots = new MemorySnapshots()
    const result = await unit(io, { snapshots }).apply(request())
    io.files.set('source/SKILL.md', 'other')
    const undo = await unit(io, { snapshots }).undo(result.unitId)
    expect(undo.ok).toBe(false)
    expect(undo.errors[0]?.code).toBe('undo-preflight')
    expect(io.files.get('source/SKILL.md')).toBe('other')
    expect(snapshots.items.get(result.unitId)?.state).toBe('committed')
  })

  it('calls committed hook with the unit ops', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const events: string[] = []
    const result = await unit(io, { hooks: { committed(event) { events.push(event.unitId + ':' + event.ops.length) } } }).apply(request())
    expect(result.ok).toBe(true)
    expect(events).toEqual([result.unitId + ':1'])
  })

  it('C6-06: a throwing committed hook stays a warning, not a silent loss', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const result = await unit(io, { hooks: { committed() { throw new Error('hook down') } } }).apply(request())
    expect(result.ok).toBe(true)
    expect(result.warnings?.join('\n')).toContain('committed hook failed: hook down')
  })

  it('calls rolledBack hook after a rollback', async () => {
    const io = new MemoryIo()
    io.files.set('source/SKILL.md', 'old-a')
    io.files.set('source/references/b.md', 'old-b')
    io.failWrite = 'b.md'
    const events: string[] = []
    const result = await unit(io, { hooks: { rolledBack(event) { events.push(event.unitId) } } }).apply(request({ ops: [
      { kind: 'write', target: 'source/SKILL.md', content: 'new-a', expected: 'old-a', skill: 'source' },
      { kind: 'write', target: 'source/references/b.md', content: 'new-b', expected: 'old-b', skill: 'source' },
    ] }))
    expect(result.ok).toBe(false)
    expect(events).toEqual([result.unitId])
  })

  it('returns a structured lock failure', async () => {
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    const lock: MutationLockPort = { async acquire() { throw new Error('busy') } }
    const result = await unit(io, { lock }).apply(request())
    expect(result.ok).toBe(false)
    expect(result.errors[0]?.code).toBe('unit-fence-failed')
  })

  it('releases the lock after success and failure', async () => {
    let releases = 0
    const lock: MutationLockPort = { async acquire() { return { async release() { releases += 1 } } } }
    const io = new MemoryIo(); io.files.set('source/SKILL.md', 'old')
    await unit(io, { lock }).apply(request())
    await unit(io, { lock }).apply(request({ ops: [{ kind: 'write', target: 'source/SKILL.md', content: 'x', expected: 'wrong', skill: 'source' }] }))
    expect(releases).toBe(2)
  })
})
