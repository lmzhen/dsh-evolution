/**
 * Search/catalog identity digests (old `identity.ts`; 28 §6.3): stable keys for
 * skill rows, views, catalog revisions, effective domain policies and MiniSearch
 * index entries. Pure functions over sha256 + deterministic JSON (no IO, no clock).
 *
 * `SkillSearchRow` is the row identity both the provider rows reader and the
 * search index digest consume; `catalogRevisionOf` includes every field the old
 * `catalogRevisionOf` covered so a content-only change (same names) still changes
 * the view digest and forces an index rebuild.
 */
import { resolve } from 'node:path'
import { sha256Hex } from '../../shared/content.ts'

/** Row identity for the search cache key / catalog digest (`skill-search-v1`). */
export interface SkillSearchRow {
  readonly skillKey: string
  readonly name: string
  readonly description: string
  readonly whenToUse?: string | undefined
  readonly provider: string
  readonly source: string
  readonly managed: boolean
  readonly modelInvocable: boolean
  readonly protected: boolean
  readonly pinned: boolean
  readonly threeFieldHash: string
}

function compareJson(left: unknown, right: unknown): number {
  const a = JSON.stringify(left)
  const b = JSON.stringify(right)
  return a < b ? -1 : a > b ? 1 : 0
}

/** Deterministic JSON view: object keys sorted, Sets sorted as `{$set: [...]}`. */
function canonicalize(value: unknown): unknown {
  if (value instanceof Set) return { $set: [...value].map(canonicalize).sort(compareJson) }
  if (Array.isArray(value)) return value.map(canonicalize)
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, canonicalize(entry)] as const)
    return Object.fromEntries(entries)
  }
  return value
}

/** Stable sha256 digest of any JSON-serializable value (canonicalized). */
export function digest(value: unknown): string {
  return sha256Hex(JSON.stringify(canonicalize(value)))
}

/** Stable key for the winning provider/source/name tuple (old `skillKeyOf`). */
export function skillKeyOf(input: { readonly provider: string; readonly source: string; readonly name: string }): string {
  return JSON.stringify([input.provider, input.source, input.name])
}

/** Stable hash of the canonical cwd and optional scope key. */
export function viewKeyOf(input: { readonly cwd: string; readonly scopeKey?: string | null | undefined }): string {
  return digest([resolve(input.cwd), input.scopeKey ?? null])
}

/** Hash of the three routing fields (name/description/whenToUse). */
export function threeFieldHashOf(input: { readonly name: string; readonly description: string; readonly whenToUse?: string | null | undefined }): string {
  return digest([input.name, input.description, input.whenToUse ?? null])
}

/** Digest of the sorted row identities plus completeness (old `catalogRevisionOf`). */
export function catalogRevisionOf(rows: readonly SkillSearchRow[], complete: boolean): string {
  return digest([complete, rows.map((row) => [
    row.skillKey,
    row.name,
    row.description,
    row.whenToUse ?? null,
    row.provider,
    row.source,
    row.managed,
    row.modelInvocable,
    row.protected,
    row.pinned,
    row.threeFieldHash,
  ])])
}

/** Digest of a concrete per-view snapshot (view key + catalog revision). */
export function viewCatalogDigestOf(viewKey: string, rows: readonly SkillSearchRow[], complete: boolean): string {
  return digest([viewKey, catalogRevisionOf(rows, complete)])
}

/** Effective-policy fields that participate in the policy digest. */
export interface PolicyDigestInput {
  readonly globalPolicyRevision?: string | number | undefined
  readonly workspaceOverlayRevision?: string | number | undefined
  readonly scopeOverlayRevision?: string | number | undefined
  readonly effectivePolicy: {
    readonly mode: string
    readonly pinned: ReadonlySet<string>
    readonly disabled: ReadonlySet<string>
    readonly degraded: readonly string[]
  }
}

/** Digest of the effective policy plus every layer revision (old `policyDigestOf`). */
export function policyDigestOf(input: PolicyDigestInput): string {
  return digest([
    input.globalPolicyRevision ?? '0',
    input.workspaceOverlayRevision ?? null,
    input.scopeOverlayRevision ?? null,
    {
      mode: input.effectivePolicy.mode,
      pinned: input.effectivePolicy.pinned,
      disabled: input.effectivePolicy.disabled,
      degraded: input.effectivePolicy.degraded,
    },
  ])
}

/** Identity inputs for one search index entry (old `searchIndexKeyOf`). */
export interface SearchIndexKeyInput {
  readonly viewKey: string
  readonly viewCatalogDigest: string
  readonly policyDigest: string
  readonly tokenizerVersion: string
  readonly indexSchemaVersion: string
  readonly discoveryMode: string
}

/** View-cache identity for one search index. */
export function searchIndexKeyOf(input: SearchIndexKeyInput): string {
  return digest([
    input.viewKey,
    input.viewCatalogDigest,
    input.policyDigest,
    input.tokenizerVersion,
    input.indexSchemaVersion,
    input.discoveryMode,
  ])
}
