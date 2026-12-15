/**
 * Marker/protection projection and decision matrix (28 §4.2; DCR-G1b-05/06).
 * Reads only DB paths via HomeReader (transaction-consistent); fail-closed on read failure.
 */
import { EvolutionError } from '../../shared/errors.ts'
import type { HomeReader } from '../../kernel/read.ts'

export interface ProtectionState {
  known: true
  bundled: boolean
  hubInstalled: boolean
  pinned: boolean
  managed: boolean
}
export interface UnknownProtection {
  known: false
  reason: string
}
export type Protection = ProtectionState | UnknownProtection

export type ProtectionAction = 'write' | 'archive' | 'pin' | 'unpin' | 'extractTarget'

export interface ProtectionContext {
  foreground: boolean
  backgroundReview: boolean
  actorType: string
  protectedSkillNames?: readonly string[]
  allowBundled?: boolean
}

const MARKER_FILES: Array<[keyof Pick<ProtectionState, 'bundled' | 'hubInstalled' | 'pinned' | 'managed'>, string]> = [
  ['bundled', '.bundled'],
  ['hubInstalled', '.hub-installed'],
  ['pinned', '.pinned'],
  ['managed', '.hermes-managed'],
]

/** Read the four marker states for a skill from DB (deleted markers absent; any failure unknown). */
export function readProtection(reader: Pick<HomeReader, 'listPaths'>, skillId: string): Protection {
  if (typeof skillId !== 'string' || skillId.length === 0) return { known: false, reason: 'invalid-skill-id' }
  try {
    const prefix = `markers/${skillId}/`
    const rows = reader.listPaths({ prefix, kind: 'marker' })
    const present = new Set(rows.filter((r) => !r.deleted).map((r) => r.path))
    return {
      known: true,
      bundled: present.has(`${prefix}.bundled`),
      hubInstalled: present.has(`${prefix}.hub-installed`),
      pinned: present.has(`${prefix}.pinned`),
      managed: present.has(`${prefix}.hermes-managed`),
    }
  } catch {
    return { known: false, reason: 'marker-read-failed' }
  }
}

/** Pure decision: null = allowed; otherwise stable reason (mapped to PROTECTED). */
export function protectionDecision(state: Protection, action: ProtectionAction, ctx: ProtectionContext, skillId: string): string | null {
  if (!state.known) return 'unknown'
  if (action === 'pin' || action === 'unpin') {
    if (ctx.backgroundReview) return 'background-review'
    return null
  }
  const protectedName = (ctx.protectedSkillNames ?? []).includes(skillId)
  if (action === 'write') {
    if (state.bundled) return 'bundled'
    if (state.hubInstalled) return 'hub-installed'
    if (state.pinned && ctx.backgroundReview) return 'pinned'
    if (protectedName && !ctx.foreground) return 'protected-name'
    return null
  }
  if (action === 'archive') {
    if (state.hubInstalled) return 'hub-installed'
    if (state.bundled) return ctx.allowBundled && ctx.actorType === 'system' ? null : 'bundled'
    if (state.pinned) return 'pinned'
    if (protectedName && !ctx.foreground) return 'protected-name'
    return null
  }
  if (action === 'extractTarget') {
    const writeReason = protectionDecision(state, 'write', ctx, skillId)
    if (writeReason !== null) return writeReason
    if (!state.managed) return 'not-managed'
    return null
  }
  return 'unknown-action'
}

/** Fail-closed assertion: throws PROTECTED {skillId, reason} on denial. */
export function assertProtection(state: Protection, action: ProtectionAction, ctx: ProtectionContext, skillId: string): void {
  const reason = protectionDecision(state, action, ctx, skillId)
  if (reason !== null) throw new EvolutionError('PROTECTED', { skillId, reason, action })
}

/** True when the skill is managed by the family (`.hermes-managed` marker). */
export function isManaged(reader: Pick<HomeReader, 'listPaths'>, skillId: string): boolean {
  const p = readProtection(reader, skillId)
  return p.known && p.managed
}

/** Marker names for diagnostics/tests; single source of marker semantics. */
export function markerNameFor(kind: 'bundled' | 'hubInstalled' | 'pinned' | 'managed'): string {
  const found = MARKER_FILES.find(([k]) => k === kind)
  if (!found) throw new EvolutionError('PLAN_INVALID', { reason: 'marker-kind', kind })
  return found[1]
}
