import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { MergeService } from '../src/domains/merge/index.ts'

function service(): { kernel: MemoryKernel; merge: MergeService } {
  const kernel = new MemoryKernel()
  return { kernel, merge: new MergeService(kernel, { now: () => 1_000, newId: () => 'run-1' }) }
}

describe('MergeService', () => {
  it('keeps run, progress, terminal state and report in one domain', async () => {
    const { kernel, merge } = service()
    await kernel.bootstrap()
    const started = await merge.startRun({ kind: 'scan' }, { opId: 'start' })
    expect(started).toMatchObject({ id: 'run-1', state: 'running', progress: { done: 0, total: 0 } })
    const progressed = await merge.progress('run-1', { done: 1, total: 2 }, 'decide', { opId: 'progress' })
    expect(progressed.stage).toBe('decide')
    const finished = await merge.finish('run-1', {
      state: 'succeeded',
      totals: { merged: 1, kept: 0, pending: 0, failed: 0 },
      body: { pairs: [{ id: 'p1' }] },
    }, { opId: 'finish' })
    expect(finished).toMatchObject({ state: 'succeeded', endedAt: new Date(1_000).toISOString() })
    expect(finished.resultRef).toBe('report/run-1')
    expect(await merge.latest()).toMatchObject({ id: 'run-1', state: 'succeeded' })
    expect(await merge.list()).toHaveLength(1)
    expect((await merge.report('run-1'))?.totals).toEqual({ merged: 1, kept: 0, pending: 0, failed: 0 })
    expect(await merge.readReportBody('run-1')).toEqual({ pairs: [{ id: 'p1' }] })
    const snapshot = await kernel.snapshot()
    expect(snapshot.query({ id: 'merge', version: 1, encode: value => value, decode: raw => raw }, 'run/run-1')).toBeDefined()
  })

  it('rejects a second terminal transition and supports cancel', async () => {
    const { kernel, merge } = service()
    await kernel.bootstrap()
    await merge.startRun({ kind: 'pair' }, { opId: 'start' })
    await merge.cancel('run-1', 'user cancelled', { opId: 'cancel' })
    expect(await merge.get('run-1')).toMatchObject({ state: 'cancelled', stopReason: 'user cancelled' })
    await expect(merge.finish('run-1', { state: 'succeeded' }, { opId: 'finish-again' })).rejects.toThrow(/already cancelled/)
    await expect(merge.progress('run-1', { done: 1, total: 1 }, 'decide', { opId: 'progress-again' })).rejects.toThrow(/already cancelled/)
  })

  it('queues candidate pairs and records decisions/failures', async () => {
    const { kernel, merge } = service()
    await kernel.bootstrap()
    const entry = await merge.enqueue({ id: 'q1', pairKey: 'a::b', names: ['a', 'b'] }, { opId: 'enqueue' })
    expect(entry).toMatchObject({ state: 'pending', attempts: 0, pairKey: 'a::b' })
    expect(await merge.queue()).toHaveLength(1)
    expect(await merge.queue('merge')).toEqual([])
    await merge.failQueueEntry('q1', 'engine timeout', { opId: 'fail' })
    expect(await merge.queue('failed')).toEqual([
      expect.objectContaining({ id: 'q1', attempts: 1, lastError: 'engine timeout' }),
    ])
    await merge.decide('q1', 'keep', { opId: 'keep' })
    expect((await merge.queue('keep'))[0]).toMatchObject({ id: 'q1', state: 'keep' })
    await expect(merge.enqueue({ id: 'q1', pairKey: 'a::b', names: ['a', 'b'] }, { opId: 'enqueue-again' }))
      .rejects.toThrow(/already exists/)
    await expect(merge.decide('q1', 'merge', { opId: 'decide-terminal' })).rejects.toThrow(/already keep/)
    await expect(merge.failQueueEntry('q1', 'late failure', { opId: 'fail-terminal' })).rejects.toThrow(/already keep/)
  })

  it('keeps report bodies alive through GC', async () => {
    const { kernel, merge } = service()
    await kernel.bootstrap()
    await merge.startRun({ kind: 'scan' }, { opId: 'start' })
    await merge.finish('run-1', { state: 'succeeded', totals: { merged: 1, kept: 0, pending: 0, failed: 0 }, body: { pairs: [] } }, { opId: 'finish' })
    const gc = await kernel.collectGarbage(1)
    expect(gc.removedCommits).toBeGreaterThan(0)
    expect(await merge.readReportBody('run-1')).toEqual({ pairs: [] })
  })
})
