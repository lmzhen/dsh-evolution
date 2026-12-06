// @tier ci-only
import { describe, expect, it } from 'vitest'
import { evaluateDomainQuality, nextMapVersion, refreshAgedDescriptions, type DomainMapStore, type DomainNode, type SkillDomainEdge } from '../src/index.ts'

function node(id: string, purpose = 'distinct purpose', triggers: string[] = ['alpha']): DomainNode {
  return { id, name: id, purpose, description: 'old', inScope: ['alpha', 'beta'], outOfScope: ['gamma'], triggers, parentIds: [], status: 'active', version: 1, createdAt: 0, updatedAt: 0, descriptionHash: 'old', descriptionVersion: 1, descriptionStatus: 'fresh', provenance: {}, quality: {} }
}

describe('P2-14: one version advance for the description pass', () => {
  it('uses descriptionUpdatedAt, commits once, and never writes NaN', async () => {
    const now = 10 * 24 * 3_600_000
    const edited = { ...node('edited'), updatedAt: now, descriptionUpdatedAt: now - 2 * 24 * 3_600_000 }
    let snapshot = { mapVersion: '7', domains: [edited], edges: [] as SkillDomainEdge[] }
    const commits: string[] = []
    const store = {
      read: async () => snapshot,
      commit: async (_expected: string, next: typeof snapshot) => { commits.push(next.mapVersion); snapshot = next; return next },
      rollback: async () => snapshot,
    } as DomainMapStore
    expect(await refreshAgedDescriptions(store, 24, now)).toEqual({ marked: 1, refreshed: 1 })
    expect(commits).toEqual(['8'])
    expect(snapshot.domains[0]!.descriptionUpdatedAt).toBe(now)
    expect(snapshot.domains[0]!.updatedAt).toBe(now)
    expect(nextMapVersion('custom')).toBe('custom.1')
  })
})

describe('quality gate', () => {
  it('rejects empty, vague, overlapping and indistinguishable domains', () => {
    expect(evaluateDomainQuality(node('d', ''), []).passed).toBe(false)
    expect(evaluateDomainQuality(node('d', 'p', []), []).issues).toContain('empty-triggers')
    const peer = node('p')
    expect(evaluateDomainQuality(node('p', 'distinct purpose', ['alpha']), [peer]).issues).toContain('indistinguishable')
    expect(evaluateDomainQuality(node('d', 'another purpose', ['alpha', 'beta']), [peer]).issues).toContain('overlaps-peer')
  })
})

