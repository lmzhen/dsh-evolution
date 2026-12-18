/**
 * `MergeTargetPolicy` — the ONE target decision shared by scan/auto, authoring inputs, the plan
 * builder and the merge plan handler (17 §3.4.4 / DCR-OR-3, fixes MG-03/MG-07/MG-23).
 *
 * There is no silent `-v2` rename and no silent mode normalization: a target either exists in
 * the intended mode or the decision refuses with a stable `TARGET_*` code. Protection is read
 * from the current markers (unknown protection fails closed). `keep` never commits.
 */
import type { HomeReader } from '../../kernel/read.ts'
import { readProtection } from '../policy/protection.ts'
import { isSkillName, SKILL_NAME_MAX_LENGTH } from '../skills/skill-identity.ts'
import type { MergeMode } from './decision.ts'

/** Stable refusal codes (DCR-OR-3 table); `PLAN_INVALID` only carries `reason:'target-invalid'`. */
export type MergeTargetErrorCode =
  | 'TARGET_MISSING'
  | 'TARGET_TAKEN'
  | 'TARGET_NOT_MANAGED'
  | 'TARGET_PROTECTED'
  | 'TARGET_PROTECTION_UNKNOWN'
  | 'TARGET_CONTENT_LOST'

export type TargetPolicyCode = MergeTargetErrorCode | 'KEEP' | 'PLAN_INVALID'

/** Current facts about one prospective target name (from the authoritative DB projection). */
export interface TargetFacts {
  name: string
  /** A live `skills/<name>/SKILL.md` exists. */
  live: boolean
  /** `.hermes-managed` marker present. */
  managed: boolean
  protectedBy: 'bundled' | 'hub-installed' | 'pinned' | null
  protectionUnknown: boolean
  /** Listed in `curator.protectedSkillNames` (blocks non-foreground writes only). */
  protectedName: boolean
  /** An archive group for this exact skill id exists (live archive rows or `archive/<name>/`). */
  archived: boolean
  /** The name is taken in any form: live skill, markers, case-variant live skill or archive dir. */
  occupied: boolean
}

export interface MergeTargetPolicyInput {
  mode: MergeMode
  target: string
  pair: { a: string; b: string }
  facts: TargetFacts
  /** Operator/primary-session origin (protected-name markers only bind non-foreground actors). */
  foreground: boolean
}

export interface MergeTargetPolicyAllow {
  ok: true
  mode: 'merge-into-existing' | 'create-umbrella'
  target: string
  /** true = create a new umbrella; false = merge into the existing live target. */
  create: boolean
  /** Pair members that get archived (target excluded when it is one of the pair). */
  sources: string[]
}

export interface MergeTargetPolicyRefusal {
  ok: false
  code: TargetPolicyCode
  target: string
  message: string
  reason?: string
  details?: Record<string, unknown>
}

export type MergeTargetDecision = MergeTargetPolicyAllow | MergeTargetPolicyRefusal

/** Valid target name for policy purposes: lowercase hyphenated skill name, <= 64 chars. */
export function isValidTargetName(target: unknown): target is string {
  return typeof target === 'string' && isSkillName(target) && target.length <= SKILL_NAME_MAX_LENGTH
}

function targetSources(pair: { a: string; b: string }, target: string): string[] {
  return [pair.a, pair.b].filter((name) => name !== target)
}

/**
 * Read the current target facts from the DB projection (marks/protection/live/archive/occupancy).
 * @param reader - transaction-consistent reader.
 * @param target - a validated target name.
 * @param opts - configured protected skill names (`curator.protectedSkillNames`).
 */
export function readTargetFacts(
  reader: Pick<HomeReader, 'getPath' | 'listPaths'>,
  target: string,
  opts: { protectedSkillNames?: readonly string[] } = {},
): TargetFacts {
  const row = reader.getPath(`skills/${target}/SKILL.md`)
  const live = row !== null && !row.deleted && row.contentHash !== null
  const protection = readProtection(reader, target)
  const protectedBy = !protection.known ? null : protection.bundled ? 'bundled' : protection.hubInstalled ? 'hub-installed' : protection.pinned ? 'pinned' : null
  const managed = protection.known && protection.managed
  const markerRows = reader.listPaths({ prefix: `markers/${target}/`, kind: 'marker' })
  const archivedRows = reader.listPaths({ kind: 'archive', skillId: target })
  const archiveDirRows = reader.listPaths({ prefix: `archive/${target}/`, kind: 'archive' })
  const caseVariant = reader.listPaths({ kind: 'skill' }).some(
    (candidate) => candidate.skillId !== null && candidate.skillId !== target && candidate.skillId.toLowerCase() === target.toLowerCase(),
  )
  const archived = archivedRows.length > 0 || archiveDirRows.length > 0
  return {
    name: target,
    live,
    managed,
    protectedBy,
    protectionUnknown: !protection.known,
    protectedName: (opts.protectedSkillNames ?? []).includes(target),
    archived,
    occupied: live || markerRows.length > 0 || caseVariant || archiveDirRows.length > 0,
  }
}

/**
 * The single target decision. Rules (ordered): keep -> no commit; invalid name -> PLAN_INVALID;
 * unknown protection -> fail closed; protected -> refuse; merge-into-existing needs a live managed
 * target; create-umbrella refuses any occupied/archived name (no silent `-v2`).
 */
export function decideMergeTarget(input: MergeTargetPolicyInput): MergeTargetDecision {
  const { mode, target, pair, facts, foreground } = input
  if (mode === 'keep') return { ok: false, code: 'KEEP', target, message: 'mode keep: no merge is committed' }
  if (!isValidTargetName(target)) {
    return { ok: false, code: 'PLAN_INVALID', reason: 'target-invalid', target: typeof target === 'string' ? target : '', message: 'target name must be a lowercase hyphenated skill name of at most 64 characters' }
  }
  if (facts.protectionUnknown) {
    return { ok: false, code: 'TARGET_PROTECTION_UNKNOWN', target, message: `target ${target}: protection markers could not be read; refusing to merge` }
  }
  const protectedReason = facts.protectedBy ?? (facts.protectedName && !foreground ? 'protected-name' : null)
  if (protectedReason !== null) {
    return { ok: false, code: 'TARGET_PROTECTED', target, reason: protectedReason, message: `target ${target} is protected (${protectedReason}); refusing to merge` }
  }
  if (mode === 'merge-into-existing') {
    if (!facts.live) {
      return { ok: false, code: 'TARGET_MISSING', target, message: `target ${target} does not exist; merge-into-existing requires a live managed target` }
    }
    if (!facts.managed) {
      return { ok: false, code: 'TARGET_NOT_MANAGED', target, message: `target ${target} is not family-managed` }
    }
    return { ok: true, mode, target, create: false, sources: targetSources(pair, target) }
  }
  if (facts.live || facts.archived || facts.occupied) {
    return {
      ok: false,
      code: 'TARGET_TAKEN',
      target,
      reason: facts.live ? 'live' : facts.archived ? 'archived' : 'occupied',
      message: `target ${target} is already taken; create-umbrella needs a new explicit name`,
    }
  }
  return { ok: true, mode: 'create-umbrella', target, create: true, sources: targetSources(pair, target) }
}
