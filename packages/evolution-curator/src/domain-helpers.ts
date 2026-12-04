/**
 * Curator domain helpers shared with the service facade (R2-07 split).
 *
 * Pure functions and result types only: no io, no ctx, no service state.
 */
import { EvolutionGateSet, type CuratorConsolidation, type CuratorNominations, type CuratorRunReport } from '@deepseek-ai/dsh-evolution-core'
import { relatedSkillNames, type SkillActionResult, type SkillWriteResult } from '@deepseek-ai/dsh-evolution-core/skills'
import type { CuratorStateRecord } from '@deepseek-ai/dsh-evolution-core/state'

export function systemAction(result: SkillWriteResult): SkillActionResult {
  if (!result.ok) return { ok: false, message: result.message }
  return {
    ok: true,
    message: result.message,
    ...(result.noop === true ? { noop: true } : {}),
    ...(result.path === undefined ? {} : { path: result.path }),
    ...(result.normalizedFrontmatterFields === undefined ? {} : { normalizedFrontmatterFields: [...result.normalizedFrontmatterFields] }),
  }
}

/** Domain result of one curator pass; lifecycle outcome lives in the contract. */
export interface CuratorRunResult {
  stale: string[]
  archived: string[]
  errors: string[]
  report: CuratorRunReport
  skipped?: string
  /** LLM nominations when the optional review pass is enabled (audit visibility). */
  nominations?: CuratorNominations
}

/**
 * Persisted curator-state record. The base fields are the authoritative
 * `CuratorStateRecord` from evolution-state-storage; `schemaVersion` is an
 * optional on-disk shape marker the storage seam leaves untyped (kept for
 * legacy reads — 0.3.18, E-53).
 */
export type CuratorStateRecordShape = CuratorStateRecord & { schemaVersion?: number }

/**
 * Block LLM-nominated consolidations that would touch a gate-protected name:
 * exclude / referenced / suppressed skills must never merge (neither as the
 * source being archived nor as the umbrella being edited). Mirrors the control
 * plane's `consolidate()` guard; automatic nominations must pass the same gate.
 */
export function gateConsolidations(
  consolidations: CuratorConsolidation[],
  gates: EvolutionGateSet | { exclude?: ReadonlySet<string>; referenced?: ReadonlySet<string>; suppressed?: ReadonlySet<string> },
): CuratorConsolidation[] {
  const gateSet = gates instanceof EvolutionGateSet ? gates : new EvolutionGateSet(gates)
  return consolidations.filter(n => !gateSet.isBlocked(n.from) && !gateSet.isBlocked(n.into))
}

/**
 * G5 (in-use protection): which skills are POINTED AT by others, and by whom.
 *
 * Pure: derived from the bodies already in hand, using `relatedSkillNames` — the single reader of
 * that frontmatter field — so this map can never disagree with the catalog or the audit. The value
 * is a Set of SOURCES, not a boolean, because a refusal has to be able to name the referrers.
 * @param contents - skill name to its whole SKILL.md text.
 * @returns target name to the set of skills naming it; targets nobody names are absent.
 */
export function referencedSkillNames(contents: ReadonlyMap<string, string>): Map<string, Set<string>> {
  const referencedBy = new Map<string, Set<string>>()
  for (const [owner, text] of contents) {
    for (const target of relatedSkillNames(text, owner)) {
      const sources = referencedBy.get(target) ?? new Set<string>()
      sources.add(owner)
      referencedBy.set(target, sources)
    }
  }
  return referencedBy
}

/** Control-flow sentinel: the tree generation changed after the scan. */
export class TreeAdvancedError extends Error {
  constructor() {
    super('tree generation advanced after the scan')
    this.name = 'TreeAdvancedError'
  }
}
