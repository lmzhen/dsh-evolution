// @tier ci-only
import { describe, expect, it } from 'vitest'
import { projectCatalog, type CatalogEntry, type DomainCard } from '../src/index.ts'

const card: DomainCard = {
  id: 'domain-a',
  title: 'Domain A',
  purpose: 'covers alpha',
  triggers: ['alpha'],
  descriptionStatus: 'fresh',
  managedModelInvocableCount: 1,
  externalCatalogCount: 1,
  managedCount: 1,
  externalCount: 1,
  pendingCount: 0,
  state: 'active',
  asOf: '2026-10-30T00:00:00Z',
  mapVersion: 'm1',
  mapStale: false,
}

const entries: CatalogEntry[] = [
  { name: 'alpha', description: 'a' },
  { name: 'beta', description: 'b' },
  { name: 'gamma', description: 'g' },
]

function input(complete = true) {
  return {
    entries,
    cards: [card],
    viewKey: 'view',
    scope: 'agent',
    mapVersion: 'm1',
    policyDigest: 'p1',
    viewCatalogDigest: 'c1',
    adapterVersion: 'a1',
    projectionSchemaVersion: 's1',
    discoveryMode: 'on',
    complete,
  }
}

describe('projectCatalog', () => {
  it('renders cards over the full catalog (S1-05: no hidden managed branch)', () => {
    const result = projectCatalog(input())
    expect(result.catalogEntries.map(entry => entry.name)).toEqual(['alpha', 'beta', 'gamma'])
    expect(result.context).toContain('Domain A')
    expect(result.context).not.toContain('beta')
    expect(result.context).not.toContain('<available_skills>')
    expect(result.complete).toBe(true)
  })

  it('fails open on incomplete input', () => {
    const result = projectCatalog(input(false))
    expect(result.complete).toBe(false)
    expect(result.catalogEntries).toEqual(entries)
    expect(result.context).toBe('')
  })

  it('is deterministic and changes digest with identity', () => {
    const a = projectCatalog(input())
    const b = projectCatalog(input())
    expect(a).toEqual(b)
    const c = projectCatalog({ ...input(), mapVersion: 'm2' })
    expect(a.digest).not.toBe(c.digest)
  })
})
