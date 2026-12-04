// @tier fast
import { expect, it } from 'vitest'
import { bootstrapDomainMapWithFacts } from '../src/domain-bootstrap.ts'
import type { DomainMapStore, DomainMapSnapshot } from '../src/domain-map.ts'
import type { DomainGenerationProposal } from '../src/domain-generation.ts'

it('S1-06: repeated evidence names in one proposal domain do not become duplicate edges', async () => {
  const facts = [{ name: 'alpha', description: 'alpha description', whenToUse: 'use alpha', skillKey: 'skill:alpha', threeFieldHash: 'hash' }] as never
  const domains = Array.from({ length: 8 }, (_, index) => ({
    title: 'Domain ' + String(index), purpose: 'purpose ' + String(index), inScope: ['in'], outOfScope: ['out'], triggers: ['trigger'],
    evidenceSkillKeys: index === 0 ? ['alpha', 'alpha'] : ['alpha'],
  }))
  const proposal = { domains } as unknown as DomainGenerationProposal
  let committed: DomainMapSnapshot | undefined
  const store = {
    async commit(_version: string, snapshot: DomainMapSnapshot) { committed = snapshot; return snapshot },
  } as unknown as DomainMapStore
  await bootstrapDomainMapWithFacts(store, proposal, facts, '0', { promptVersion: 'p1', sourceDigest: 'd', model: 'm', runId: 'r' })
  expect(committed?.edges).toHaveLength(8)
  expect(committed?.edges.filter(edge => edge.domainId === committed?.domains[0]?.id)).toHaveLength(1)
})
