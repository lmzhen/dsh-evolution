// The frozen preset identities and restricted-preset display/transport constants.
import { createHash } from 'node:crypto'
import { scopedPackageName } from '../package-identity.ts'

export type RestrictedPresetKind = 'reviewer' | 'maintainer' | 'governance'

// Derived from bases.json (single source: packages/evolution-agent-preset/bases.json).
export const EVOLUTION_PRESET_IDS = ['evolution', 'evolution-ptc', 'evolution-cordis', 'evolution-minimal'] as const
export const REVIEWER_PRESET_ID = 'evolution-reviewer-readonly' as const
export const MAINTAINER_PRESET_ID = 'evolution-maintainer-readonly' as const
export const GOVERNANCE_PRESET_ID = 'evolution-governance' as const
export const RESTRICTED_TOOLS_ROW_ID = 'evolution-restricted-tools' as const
export const RESTRICTOR_MODULE = scopedPackageName('dsh-evolution-core/restrictor', import.meta.url)

export interface RestrictedPresetDisplay {
  readonly name: string
  readonly description: string
  readonly order: number
}

export const RESTRICTED_PRESET_DISPLAY: Readonly<Record<RestrictedPresetKind, RestrictedPresetDisplay>> = {
  reviewer: { name: 'evolution reviewer (read-only)', description: 'Internal restricted preset used by the family review channel.', order: 900 },
  maintainer: { name: 'evolution maintainer (read-only)', description: 'Internal restricted preset used by the family maintenance channel.', order: 901 },
  governance: { name: 'evolution governance (writable)', description: 'Internal restricted preset used by the single-skill governance child.', order: 902 },
}

export function restrictedPresetId(
  kind: RestrictedPresetKind,
  parentPresetId?: string,
  allow?: readonly string[],
  namespace?: string,
): string {
  const base = kind === 'reviewer' ? REVIEWER_PRESET_ID : kind === 'maintainer' ? MAINTAINER_PRESET_ID : GOVERNANCE_PRESET_ID
  // The base identity is the public/display identity; a concrete activation is
  // keyed by (parent, allow, context namespace) so two different allow sets (or
  // two contexts) cannot overwrite one another in the preset registry.
  if (parentPresetId === undefined || allow === undefined) return base
  const digest = createHash('sha256')
    .update(parentPresetId + '\n' + [...allow].join('\n') + '\n' + (namespace ?? ''))
    .digest('hex')
    .slice(0, 10)
  return base + '-' + digest
}

/** Trim, drop blanks, de-duplicate and sort: ONE spelling for an allow/deny set. */
export function normalizeAllow(names: readonly string[]): readonly string[] {
  return [...new Set(names.map(name => name.trim()).filter(name => name !== ''))].sort()
}
