/**
 * Skill row identity (old `identity.ts`; 28 §6.3): stable key and three-field hash
 * over name/description/whenToUse. Pure sha256 + deterministic JSON (no IO, no clock).
 */
import { sha256Hex } from '../../shared/content.ts'

/** Row identity for provider/search rows (`skill-search-v1`). */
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

/** Stable sha256 digest of any JSON-serializable value (canonicalized). */
export function digest(value: unknown): string {
  return sha256Hex(JSON.stringify(canonicalize(value)))
}

/** Stable key for the winning provider/source/name tuple (old `skillKeyOf`). */
export function skillKeyOf(input: { readonly provider: string; readonly source: string; readonly name: string }): string {
  return JSON.stringify([input.provider, input.source, input.name])
}

/** Hash of the three routing fields (name/description/whenToUse). */
export function threeFieldHashOf(input: { readonly name: string; readonly description: string; readonly whenToUse?: string | null | undefined }): string {
  return digest([input.name, input.description, input.whenToUse ?? null])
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
