import type { DomainMapSnapshot, DomainNode } from './domain-map.ts'
import type { EffectiveDomainPolicy } from './domain-policy.ts'
import type { SkillIndexRow, SkillKey } from './identity.ts'
import { evaluateDomainQuality } from './domain-quality.ts'
import { projectCatalog, type CatalogEntry, type DomainCard, type ProjectionResult } from './projection.ts'

/** Input for one view's domain/catalog projection. */
export interface DomainProjectionInput {
  readonly entries: readonly CatalogEntry[]
  readonly rows: readonly SkillIndexRow[]
  readonly complete: boolean
  readonly mapStale?: boolean | undefined
  readonly searchAvailable?: boolean | undefined
  readonly mode?: 'off' | 'on' | undefined
  readonly snapshot: DomainMapSnapshot
  readonly policy: EffectiveDomainPolicy
  readonly viewKey: string
  readonly scope: string
  readonly mapVersion: string
  readonly policyDigest: string
  readonly viewCatalogDigest: string
  readonly adapterVersion: string
  readonly projectionSchemaVersion: string
  readonly discoveryMode: string
  readonly maxCards?: number | undefined
  readonly tokenBudget?: number | undefined
  readonly now?: number | undefined
  readonly staleAfterHours?: number | undefined
  readonly descriptionStaleAfterHours?: number | undefined
}

function qualityPasses(node: DomainNode, domains: readonly DomainNode[]): boolean {
  return evaluateDomainQuality(node, domains.filter(peer => peer.id !== node.id)).passed
}

export function buildDomainProjection(input: DomainProjectionInput): ProjectionResult {
  const mode = input.mode ?? 'on'
  if (mode === 'off') return projectCatalog({ entries: input.entries,  cards: [], viewKey: input.viewKey, scope: input.scope, mapVersion: input.mapVersion, policyDigest: input.policyDigest, viewCatalogDigest: input.viewCatalogDigest, adapterVersion: input.adapterVersion, projectionSchemaVersion: input.projectionSchemaVersion, discoveryMode: input.discoveryMode, complete: false })
  const staleByAge = input.staleAfterHours !== undefined && input.snapshot.domains.some(node => input.now !== undefined && input.now - node.updatedAt > input.staleAfterHours! * 3_600_000)
  const mapStale = input.mapStale === true || staleByAge
  const structurallyComplete = input.complete
  if (!structurallyComplete) {
    return projectCatalog({
      entries: input.entries,
      
      cards: [],
      viewKey: input.viewKey,
      scope: input.scope,
      mapVersion: input.mapVersion,
      policyDigest: input.policyDigest,
      viewCatalogDigest: input.viewCatalogDigest,
      adapterVersion: input.adapterVersion,
      projectionSchemaVersion: input.projectionSchemaVersion,
      discoveryMode: input.discoveryMode,
      complete: false,
    })
  }
  const rowByKey = new Map<SkillKey, SkillIndexRow>(input.rows.map(row => [row.skillKey, row]))
  // ONE edge pass: linked keys, stale-primary domains, and the per-domain card counts.
  const staleEdgeDomains = new Set<string>()
  const linkedKeys = new Set<SkillKey>()
  const domainCounts = new Map<string, { managed: number; external: number; pending: number }>()
  for (const edge of input.snapshot.edges) {
    const linked = edge.status === 'active' || edge.status === 'pending'
    if (linked) linkedKeys.add(edge.skillKey)
    const row = rowByKey.get(edge.skillKey)
    if (edge.status === 'active' && edge.role === 'primary' && row !== undefined && edge.skillHash !== row.threeFieldHash) staleEdgeDomains.add(edge.domainId)
    if (row === undefined) continue
    const counts = domainCounts.get(edge.domainId) ?? { managed: 0, external: 0, pending: 0 }
    if (edge.status === 'pending') counts.pending += 1
    else if (edge.status === 'active' && row.managed && row.modelInvocable && !row.protected && !row.pinned) counts.managed += 1
    else if (edge.status === 'active' && !row.managed) counts.external += 1
    domainCounts.set(edge.domainId, counts)
  }
  const unclassifiedCount = input.rows.filter(row => row.modelInvocable && !linkedKeys.has(row.skillKey)).length
  const domains = input.snapshot.domains.filter(node => node.status === 'active' || node.status === 'provisional')
  const cardDomains = domains
    .filter(node => node.parentIds.length === 0)
    .filter(node => !input.policy.disabled.has(node.id))
    .filter(node => input.policy.pinned.has(node.id) || qualityPasses(node, domains))
    .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
    .slice(0, Math.max(1, input.maxCards ?? 12))
  const cards: DomainCard[] = cardDomains.map(node => {
    const counts = domainCounts.get(node.id) ?? { managed: 0, external: 0, pending: 0 }
    const managedModelInvocableCount = counts.managed
    const externalCatalogCount = counts.external
    const pendingCount = counts.pending
    return {
      id: node.id,
      title: node.name,
      purpose: node.purpose.slice(0, 80),
      descriptionStatus: node.descriptionStatus === 'fresh' && input.descriptionStaleAfterHours !== undefined && input.now !== undefined && input.now - (node.descriptionUpdatedAt ?? node.updatedAt) > input.descriptionStaleAfterHours * 3_600_000 ? 'stale' : node.descriptionStatus,
      triggers: node.triggers.slice(0, 3),
      managedModelInvocableCount,
      externalCatalogCount,
      managedCount: managedModelInvocableCount,
      externalCount: externalCatalogCount,
      pendingCount,
      unclassifiedCount,
      state: node.status === 'provisional' ? 'provisional' : 'active',
      asOf: new Date(node.updatedAt).toISOString(),
      mapVersion: input.mapVersion,
      mapStale: mapStale || staleEdgeDomains.has(node.id),
    }
  })
  const budget = input.tokenBudget
  if (budget !== undefined && budget > 0) {
    while (cards.length > 1 && Math.ceil(JSON.stringify(cards).length / 4) > budget) cards.pop()
  }
  const projected = projectCatalog({
    entries: input.entries,
    
    cards,
    viewKey: input.viewKey,
    scope: input.scope,
    mapVersion: input.mapVersion,
    policyDigest: input.policyDigest,
    viewCatalogDigest: input.viewCatalogDigest,
    adapterVersion: input.adapterVersion,
    projectionSchemaVersion: input.projectionSchemaVersion,
    discoveryMode: input.discoveryMode,
    complete: true,
  })
  return projected
}

