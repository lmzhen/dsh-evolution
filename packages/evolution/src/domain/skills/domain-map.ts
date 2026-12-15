/**
 * Domain map read model and effective domain policy (28 §6.3/§1.1; old
 * `domain-map-store.ts` / `domain-policy.ts` / `domain-policy-store.ts`).
 *
 * The map is a DB artifact: `artifact(kind='domain.map')` whose text is JSON
 * `{schemaVersion:1, mapVersion, updatedAt?, domains:[{id,...}], edges:[{skillKey,
 * domainId, status, role?}]}`, with `meta('domain.map.current')` naming the
 * current artifact id (a plain id or JSON `{"artifactId":"..."}` / `{"id":"..."}`;
 * the newest `domain.map` artifact is the fallback when the meta key is absent).
 * Writers use `home.state({kind:'artifact.put'|'artifact.putMany', ...})` (G3/G4);
 * this module is read-only. Missing or unreadable map → `read()` returns null;
 * callers degrade to modelInvocable-only filtering and never block search.
 *
 * `mergeDomainPolicy` keeps the old layer order global → workspace → scope:
 * unknown domain ids are reported in `degraded` (not applied); disable wins over
 * pin (`disabled` = all disableDomains layers; `pinned` = all pinDomains layers
 * minus disabled). `pinDomains` gives priority in projections and never disables.
 */
import type { HomeKernel } from '../../kernel/home.ts'
import type { ArtifactView, HomeReader } from '../../kernel/read.ts'
import type { DiagnosticsSink } from '../policy/ports.ts'
import { policyDigestOf } from './search-identity.ts'

export const DOMAIN_MAP_KIND = 'domain.map'
export const DOMAIN_MAP_CURRENT_META_KEY = 'domain.map.current'
export const DOMAIN_MAP_SCHEMA_VERSION = 1
const MAP_UNREADABLE_CODE = 'search.map-unreadable'

/** One domain node: `id` is required; other old snapshot fields are preserved verbatim. */
export type DomainMapNode = Readonly<Record<string, unknown>> & { readonly id: string }

/** One active/stale/pending skill→domain edge (`status` is validated). */
export interface DomainMapEdge {
  readonly skillKey: string
  readonly domainId: string
  readonly status: 'active' | 'stale' | 'pending'
  readonly role?: 'primary' | 'secondary' | undefined
}

/** Tolerant, read-only domain map view (28 §6.3). */
export interface DomainMapSnapshot {
  readonly mapVersion: string
  readonly updatedAt: number | null
  readonly domains: readonly DomainMapNode[]
  readonly edges: readonly DomainMapEdge[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseNode(value: unknown): DomainMapNode | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '') return null
  return { ...value, id: value.id }
}

function parseEdge(value: unknown): DomainMapEdge | null {
  if (!isRecord(value)) return null
  const { skillKey, domainId, status, role } = value
  if (typeof skillKey !== 'string' || skillKey === '') return null
  if (typeof domainId !== 'string' || domainId === '') return null
  if (status !== 'active' && status !== 'stale' && status !== 'pending') return null
  return {
    skillKey,
    domainId,
    status,
    ...(role === 'primary' || role === 'secondary' ? { role } : {}),
  }
}

/**
 * Parse one persisted map document. Malformed JSON / wrong schema / missing
 * `domains` or `edges` arrays → null (map treated as unreadable); individual
 * invalid nodes/edges are skipped so one bad edge cannot hide the rest.
 * @param text - artifact text.
 * @returns the parsed snapshot, or null when unusable.
 */
export function parseDomainMapSnapshot(text: string): DomainMapSnapshot | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  if (value.schemaVersion !== undefined && value.schemaVersion !== DOMAIN_MAP_SCHEMA_VERSION) return null
  if (!Array.isArray(value.domains) || !Array.isArray(value.edges)) return null
  const domains: DomainMapNode[] = []
  for (const entry of value.domains) {
    const node = parseNode(entry)
    if (node !== null) domains.push(node)
  }
  const edges: DomainMapEdge[] = []
  for (const entry of value.edges) {
    const edge = parseEdge(entry)
    if (edge !== null) edges.push(edge)
  }
  const mapVersion = typeof value.mapVersion === 'string' && value.mapVersion !== '' ? value.mapVersion : '0'
  const updatedAt = typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt) ? value.updatedAt : null
  return { mapVersion, updatedAt, domains, edges }
}

/** Read-only access to the current domain map artifact (never takes the write lock). */
export class DomainMapReadModel {
  readonly #home: Pick<HomeKernel, 'read'>
  readonly #diagnostics: DiagnosticsSink | undefined

  constructor(home: Pick<HomeKernel, 'read'>, diagnostics?: DiagnosticsSink) {
    this.#home = home
    this.#diagnostics = diagnostics
  }

  /**
   * Current map snapshot, or null when absent/unreadable. DB read failures are
   * contained here (search then degrades to modelInvocable-only filtering).
   * @returns the snapshot or null.
   */
  read(): DomainMapSnapshot | null {
    try {
      return this.#home.read((reader) => this.#readSnapshot(reader))
    } catch {
      this.#unreadable('read-failed')
      return null
    }
  }

  #readSnapshot(reader: HomeReader): DomainMapSnapshot | null {
    const current = reader.getMeta(DOMAIN_MAP_CURRENT_META_KEY)
    let artifact: ArtifactView | null = current === null ? null : this.#artifactFor(reader, current)
    if (artifact === null) artifact = reader.listArtifacts({ kind: DOMAIN_MAP_KIND, limit: 1 })[0] ?? null
    if (artifact === null) return null
    if (artifact.kind !== DOMAIN_MAP_KIND) {
      this.#unreadable('kind-mismatch')
      return null
    }
    const text = reader.getContent(artifact.contentHash)?.text ?? null
    if (text === null) {
      this.#unreadable('content-missing')
      return null
    }
    const snapshot = parseDomainMapSnapshot(text)
    if (snapshot === null) {
      this.#unreadable('invalid-map')
      return null
    }
    return snapshot
  }

  #artifactFor(reader: HomeReader, current: string): ArtifactView | null {
    const direct = reader.getArtifact(current)
    if (direct !== null) return direct
    try {
      const parsed: unknown = JSON.parse(current)
      if (typeof parsed === 'string') return reader.getArtifact(parsed)
      if (isRecord(parsed)) {
        for (const key of ['artifactId', 'id']) {
          const id = parsed[key]
          if (typeof id === 'string' && id !== '') {
            const found = reader.getArtifact(id)
            if (found !== null) return found
          }
        }
      }
    } catch {
      // Not JSON: `current` was already used as the literal artifact id above.
    }
    return null
  }

  #unreadable(reason: string): void {
    try {
      this.#diagnostics?.record('search', { code: MAP_UNREADABLE_CODE, detail: reason })
    } catch {
      // Diagnostics never affect reads.
    }
  }
}

/** One policy overlay (`skill-search.pinDomains`/`disableDomains`, workspace/scope policy objects). */
export interface DomainPolicyLayer {
  readonly mode?: 'off' | 'on' | undefined
  readonly pinDomains?: readonly unknown[] | undefined
  readonly disableDomains?: readonly unknown[] | undefined
  readonly revision?: string | number | undefined
}

/** Effective domain policy: layer merge result plus a stable digest for the search cache key. */
export interface EffectiveDomainPolicy {
  readonly mode: 'off' | 'on'
  readonly pinned: ReadonlySet<string>
  readonly disabled: ReadonlySet<string>
  /** Configured ids unknown to the current map (ignored, sorted). */
  readonly degraded: readonly string[]
  readonly globalRevision?: string | number | undefined
  readonly workspaceRevision?: string | number | undefined
  readonly scopeRevision?: string | number | undefined
  /** Stable digest over revisions + effective mode/pinned/disabled/degraded. */
  digest(): string
}

function layerMode(layer: DomainPolicyLayer | null | undefined): 'off' | 'on' | undefined {
  if (layer?.mode === 'on') return 'on'
  if (layer?.mode === 'off') return 'off'
  return undefined
}

function layerNames(layer: DomainPolicyLayer | null | undefined, key: 'pinDomains' | 'disableDomains'): string[] {
  const value = layer?.[key]
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

function layerRevision(layer: DomainPolicyLayer | null | undefined): string | number | undefined {
  const value = layer?.revision
  return typeof value === 'string' || typeof value === 'number' ? value : undefined
}

function knownOnly(values: readonly string[], known: ReadonlySet<string> | undefined, degraded: Set<string>): Set<string> {
  const out = new Set<string>()
  for (const value of values) {
    if (known !== undefined && !known.has(value)) {
      degraded.add(value)
      continue
    }
    out.add(value)
  }
  return out
}

/**
 * Merge global → workspace → scope policy (old `mergeDomainPolicy`). Disable wins
 * over pin; with `knownDomainIds`, configured ids absent from the map are
 * reported in `degraded` and not applied.
 * @param global - global layer (row config; `mode` from `skill-search.mode`).
 * @param workspace - optional workspace overlay.
 * @param scope - optional scope overlay.
 * @param knownDomainIds - optional live domain ids from the map.
 * @returns immutable effective policy with `digest()`.
 */
export function mergeDomainPolicy(
  global: DomainPolicyLayer | null | undefined,
  workspace?: DomainPolicyLayer | null,
  scope?: DomainPolicyLayer | null,
  knownDomainIds?: ReadonlySet<string>,
): EffectiveDomainPolicy {
  const degraded = new Set<string>()
  const disabled = new Set<string>([
    ...knownOnly(layerNames(global, 'disableDomains'), knownDomainIds, degraded),
    ...knownOnly(layerNames(workspace, 'disableDomains'), knownDomainIds, degraded),
    ...knownOnly(layerNames(scope, 'disableDomains'), knownDomainIds, degraded),
  ])
  const pinned = new Set<string>([
    ...knownOnly(layerNames(global, 'pinDomains'), knownDomainIds, degraded),
    ...knownOnly(layerNames(workspace, 'pinDomains'), knownDomainIds, degraded),
    ...knownOnly(layerNames(scope, 'pinDomains'), knownDomainIds, degraded),
  ])
  for (const id of disabled) pinned.delete(id)
  const mode = layerMode(scope) ?? layerMode(workspace) ?? layerMode(global) ?? 'off'
  const globalRevision = layerRevision(global)
  const workspaceRevision = layerRevision(workspace)
  const scopeRevision = layerRevision(scope)
  const degradedList = [...degraded].sort()
  return {
    mode,
    pinned,
    disabled,
    degraded: degradedList,
    ...(globalRevision === undefined ? {} : { globalRevision }),
    ...(workspaceRevision === undefined ? {} : { workspaceRevision }),
    ...(scopeRevision === undefined ? {} : { scopeRevision }),
    digest: () => policyDigestOf({
      ...(globalRevision === undefined ? {} : { globalPolicyRevision: globalRevision }),
      ...(workspaceRevision === undefined ? {} : { workspaceOverlayRevision: workspaceRevision }),
      ...(scopeRevision === undefined ? {} : { scopeOverlayRevision: scopeRevision }),
      effectivePolicy: { mode, pinned, disabled, degraded: degradedList },
    }),
  }
}
