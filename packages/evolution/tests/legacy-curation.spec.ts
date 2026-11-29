import { describe, expect, it } from 'vitest'
import { MemoryFs, MemoryKernel } from '../src/kernel/index.ts'
import { CurationService } from '../src/domains/curation/index.ts'
import { importLegacyCuration } from '../src/migrate/legacy-curation.ts'

describe('legacy curation import', () => {
  it('imports pending-state records with status mapping and idempotent rerun', async () => {
    const fs = new MemoryFs()
    await fs.writeTextAtomic('/legacy/evolution/pending-state.json', JSON.stringify({
      a: { id: 'a', kind: 'skill', summary: 'skill create alpha', status: 'approved', createdAt: '2026-10-01T00:00:00.000Z', resolvedAt: '2026-10-02T00:00:00.000Z', origin: 'foreground', sessionId: 's1' },
      b: { id: 'b', kind: 'memory', summary: 'memory 1 ops', status: 'rejected', createdAt: '2026-10-03T00:00:00.000Z' },
      c: { id: 'c', kind: 'skill', summary: 'pending item' },
    }))
    const kernel = new MemoryKernel()
    await kernel.bootstrap()
    const curation = new CurationService(kernel, { now: () => 1_000 })

    const first = await importLegacyCuration(curation, fs, '/legacy')
    expect(first).toEqual({ imported: ['a', 'b', 'c'], skipped: [], failed: [] })
    expect(await curation.list('approved')).toEqual([expect.objectContaining({ id: 'a', title: 'skill create alpha' })])
    expect(await curation.list('rejected')).toEqual([expect.objectContaining({ id: 'b' })])
    expect(await curation.list('pending')).toEqual([expect.objectContaining({ id: 'c' })])
    expect((await curation.get('a'))?.payload).toEqual({ origin: 'foreground', sessionId: 's1' })

    const second = await importLegacyCuration(curation, fs, '/legacy')
    expect(second).toEqual({ imported: [], skipped: ['a', 'b', 'c'], failed: [] })
  })
})
