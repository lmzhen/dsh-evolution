import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { CurationService } from '../src/domains/curation/index.ts'

function service(): { kernel: MemoryKernel; curation: CurationService } {
  const kernel = new MemoryKernel()
  return { kernel, curation: new CurationService(kernel, { now: () => 1_000, newId: () => 'c1' }) }
}

describe('CurationService', () => {
  it('creates pending items, approves, applies and filters', async () => {
    const { kernel, curation } = service()
    await kernel.bootstrap()
    const created = await curation.create({ kind: 'skill', title: 'Review alpha', payload: { skill: 'alpha' } }, { opId: 'create' })
    expect(created).toMatchObject({ id: 'c1', state: 'pending', kind: 'skill' })
    expect(await curation.list('pending')).toHaveLength(1)
    expect(await curation.list('approved')).toEqual([])
    const approved = await curation.decide('c1', 'approved', 'looks good', { opId: 'approve' })
    expect(approved).toMatchObject({ state: 'approved', reason: 'looks good' })
    const applied = await curation.apply('c1', { opId: 'apply' })
    expect(applied.state).toBe('applied')
    expect(await curation.list('applied')).toHaveLength(1)
  })

  it('rejects invalid transitions and missing items', async () => {
    const { kernel, curation } = service()
    await kernel.bootstrap()
    await curation.create({ kind: 'merge', title: 'Pair' }, { opId: 'create' })
    await curation.decide('c1', 'rejected', 'no', { opId: 'reject' })
    await expect(curation.decide('c1', 'approved', undefined, { opId: 'approve-again' })).rejects.toThrow(/already rejected/)
    await expect(curation.apply('c1', { opId: 'apply' })).rejects.toThrow(/rejected, not approved/)
    await expect(curation.get('missing')).resolves.toBeUndefined()
  })

  it('does not reuse one opId across different write operations', async () => {
    const { kernel, curation } = service()
    await kernel.bootstrap()
    const item = await curation.create({ kind: 'skill', title: 'Shared' }, { opId: 'shared' })
    const decided = await curation.decide(item.id, 'approved', 'ok', { opId: 'shared' })
    expect(decided.state).toBe('approved')
    expect((await curation.get(item.id))?.state).toBe('approved')
  })
})
