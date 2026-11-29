import { describe, expect, it } from 'vitest'
import { MemoryFs, MemoryKernel } from '../src/kernel/index.ts'
import { SkillService } from '../src/domains/skills/index.ts'
import { MergeService } from '../src/domains/merge/index.ts'
import { CurationService } from '../src/domains/curation/index.ts'
import { ActivityService } from '../src/domains/activity/index.ts'
import { importLegacyHome, legacyImportCounts } from '../src/migrate/legacy-home.ts'

describe('legacy home import', () => {
  it('imports all supported families from one root and is idempotent', async () => {
    const fs = new MemoryFs()
    await fs.writeTextAtomic('/legacy/skills/alpha/SKILL.md', '---\ndescription: Alpha\n---\n# Alpha\n')
    await fs.writeTextAtomic('/legacy/evolution/runs.json', JSON.stringify({
      schemaVersion: 2,
      runs: [{ id: 'r1', state: 'succeeded', command: 'scan', stage: 'screening', startedAt: 1_000 }],
    }))
    await fs.writeTextAtomic('/legacy/evolution/merge/merge-state.json', JSON.stringify({
      schemaVersion: 4,
      rows: [{ id: 'q1', pairKey: 'a::b', a: 'a', b: 'b', state: 'pending', attempts: 0, updatedAt: '2026-11-29T12:00:00.000Z' }],
    }))
    await fs.writeTextAtomic('/legacy/evolution/pending-state.json', JSON.stringify({
      c1: { id: 'c1', kind: 'skill', summary: 'review alpha', status: 'approved', createdAt: '2026-11-01T00:00:00.000Z' },
    }))
    const kernel = new MemoryKernel({ now: () => 1_000 })
    await kernel.bootstrap()
    const services = {
      skills: new SkillService(kernel, () => 1_000),
      merge: new MergeService(kernel, { now: () => 1_000 }),
      curation: new CurationService(kernel, { now: () => 1_000 }),
      activity: new ActivityService(kernel, { now: () => 1_000, newId: () => 'marker' }),
    }
    const first = await importLegacyHome(services, fs, '/legacy')
    expect(legacyImportCounts(first)).toEqual({ imported: 4, skipped: 0, failed: 0 })
    expect(first.marker.recorded).toBe(true)
    expect((await services.activity.list({ kind: 'legacy.import' })).length).toBe(1)
    expect((await services.skills.list()).map(skill => skill.name)).toEqual(['alpha'])
    expect((await services.merge.list()).map(run => run.id)).toEqual(['r1'])
    expect((await services.merge.queue()).map(entry => entry.id)).toEqual(['q1'])
    expect((await services.curation.list()).map(item => item.id)).toEqual(['c1'])

    const second = await importLegacyHome(services, fs, '/legacy')
    expect(legacyImportCounts(second)).toEqual({ imported: 0, skipped: 4, failed: 0 })
    expect(second.marker.recorded).toBe(false)
    expect((await services.activity.list({ kind: 'legacy.import' })).length).toBe(1)
  })
})
