import { describe, expect, it } from 'vitest'
import { MemoryFs, MemoryKernel } from '../src/kernel/index.ts'
import { MergeService } from '../src/domains/merge/index.ts'
import { importLegacyMerge, importLegacyMergeQueue } from '../src/migrate/legacy-merge.ts'

describe('legacy merge import', () => {
  it('imports terminal and stale runs with reports, then skips on rerun', async () => {
    const fs = new MemoryFs()
    const runs = {
      schemaVersion: 2,
      runs: [
        {
          id: 'r1',
          kind: 'merge',
          state: 'succeeded',
          command: 'scan',
          stage: 'screening',
          startedAt: 1_000,
          endedAt: 2_000,
          progress: { done: 1, total: 2 },
        },
        { id: 'r2', kind: 'merge', state: 'running', command: 'pair', startedAt: 3_000 },
      ],
    }
    await fs.writeTextAtomic('/legacy/evolution/runs.json', JSON.stringify(runs))
    await fs.writeTextAtomic('/legacy/evolution/reports/merge-r1.json', JSON.stringify({
      totals: { merged: 1, kept: 0, pending: 1, failed: 0 },
      pairs: [{ id: 'p1' }],
    }))
    const kernel = new MemoryKernel()
    await kernel.bootstrap()
    const merge = new MergeService(kernel, { now: () => 1_000 })

    const first = await importLegacyMerge(merge, fs, '/legacy')
    expect(first).toEqual({ imported: ['r1', 'r2'], skipped: [], failed: [] })
    expect(await merge.get('r1')).toMatchObject({ state: 'succeeded', progress: { done: 1, total: 2 } })
    expect((await merge.report('r1'))?.totals).toEqual({ merged: 1, kept: 0, pending: 1, failed: 0 })
    expect(await merge.readReportBody('r1')).toMatchObject({ pairs: [{ id: 'p1' }] })
    expect(await merge.get('r2')).toMatchObject({ state: 'failed', kind: 'pair', stopReason: 'legacy run was not terminal' })

    const second = await importLegacyMerge(merge, fs, '/legacy')
    expect(second).toEqual({ imported: [], skipped: ['r1', 'r2'], failed: [] })
  })

  it('imports queue rows and maps legacy decision/failure states', async () => {
    const fs = new MemoryFs()
    await fs.writeTextAtomic('/legacy/evolution/merge/merge-state.json', JSON.stringify({
      schemaVersion: 4,
      rows: [
        {
          id: 'q1',
          pairKey: 'a::b',
          a: 'a',
          b: 'b',
          state: 'fuse',
          decision: { shouldMerge: true },
          attempts: 1,
          updatedAt: '2026-11-29T12:00:00.000Z',
        },
        {
          id: 'q2',
          pairKey: 'c::d',
          a: 'c',
          b: 'd',
          state: 'verify',
          failure: { message: 'staging missing' },
          attempts: 2,
          updatedAt: '2026-11-29T12:01:00.000Z',
        },
      ],
    }))
    const kernel = new MemoryKernel()
    await kernel.bootstrap()
    const merge = new MergeService(kernel, { now: () => 1_000 })

    expect(await importLegacyMergeQueue(merge, fs, '/legacy')).toEqual({ imported: ['q1', 'q2'], skipped: [], failed: [] })
    expect(await merge.queue('merge')).toEqual([expect.objectContaining({ id: 'q1' })])
    expect(await merge.queue('failed')).toEqual([
      expect.objectContaining({ id: 'q2', attempts: 2, lastError: 'staging missing' }),
    ])
    expect(await importLegacyMergeQueue(merge, fs, '/legacy')).toEqual({ imported: [], skipped: ['q1', 'q2'], failed: [] })
  })
})
