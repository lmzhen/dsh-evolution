/**
 * Deterministic curator lifecycle + scope view (old `core/src/curator.ts` semantics, ported to the
 * 1.0 usage model). Pure: `computeLifecycleTransitions` mutates the caller's usage records in place
 * (the service passes a clone; the DB is written separately via `curator.state`); nothing here
 * touches IO or the kernel.
 *
 * Field ownership (03 §P1-1 / 34 G2-4b): a record's warn state is the UNION of the curator-owned
 * six-factor pair (`quality_warn`) and the feedback-owned pair (`feedback_warn`); this module
 * never reads or writes feedback fields.
 */
import type { SkillState, UsageMap, UsageRecord } from '../skills/usage-model.ts'
import { daysSinceIso, idleDays } from '../skills/usage-model.ts'
import { PROTECTED_BUILTIN_SKILLS } from './settings.ts'

export interface CuratorLifecycleConfig {
  staleAfterDays: number
  archiveAfterDays: number
  /** Shorter stale threshold for quality/feedback-warned skills; archive threshold never changes. */
  qualityWarnStaleAfterDays?: number | undefined
  excludeSkillNames?: readonly string[]
  referencedSkillNames?: readonly string[]
  suppressedNames?: readonly string[]
  manageUnmanaged?: boolean
  pruneBuiltins?: boolean
  bundledNames?: ReadonlySet<string>
  /** Marker-protected skill names (bundled / hub-installed / pinned) plus `curator.protectedSkillNames`. */
  protectedNames?: ReadonlySet<string>
}

export interface CuratorTransition {
  name: string
  from: SkillState
  to: SkillState
  reason: string
}

export interface CuratorTransitionResult {
  transitions: CuratorTransition[]
  archive: string[]
  reactivate: string[]
  markStale: string[]
}

export interface ScopeView {
  /** Skills inside the lifecycle scope right now (candidate gate + active state). */
  managed: string[]
  /** Managed skills already flagged stale or warned — the ones to watch. */
  watched: string[]
  /** Managed skills flagged low quality/warned (subset of `watched`). */
  qualityWarned: string[]
  /** Explicitly exempted by excludeSkillNames / referencedSkillNames. */
  exempted: string[]
  /** Carrying a protection marker, suppressed, config-protected, or a protected builtin. */
  protected: string[]
}

/** The shared gate sets derived from one config (scope view and transitions read the same sets). */
interface GateSet {
  exclude: ReadonlySet<string>
  referenced: ReadonlySet<string>
  suppressed: ReadonlySet<string>
}

function gateSetOf(config: CuratorLifecycleConfig): GateSet {
  return {
    exclude: new Set(config.excludeSkillNames ?? []),
    referenced: new Set(config.referencedSkillNames ?? []),
    suppressed: new Set(config.suppressedNames ?? []),
  }
}

function blocked(name: string, gates: GateSet): boolean {
  return PROTECTED_BUILTIN_SKILLS.has(name) || gates.exclude.has(name) || gates.referenced.has(name) || gates.suppressed.has(name)
}

/** The lifecycle-candidate gate shared by the transition engine and the scope view. */
export function lifecycleCandidate(
  name: string,
  record: UsageRecord,
  config: CuratorLifecycleConfig,
  bundled: boolean,
  gates: GateSet,
): boolean {
  if (record.pinned) return false
  if (config.protectedNames?.has(name) === true) return false
  // Bundled skills are only lifecycle candidates when the operator opted into pruning builtins
  // (old `pruneBuiltins`; the archive plan then passes allowBundled for the system actor).
  if (bundled && config.pruneBuiltins !== true) return false
  if (blocked(name, gates)) return false
  const managed = record.created_by === 'agent' || config.manageUnmanaged === true
  if (!managed && !(config.pruneBuiltins === true && bundled)) return false
  if (record.state === 'archived') return false
  return true
}

/** Warn union: curator six-factor pair OR feedback pair (field ownership preserved; read only). */
export function warnState(record: UsageRecord): boolean {
  return record.quality_warn === true || record.feedback_warn === true
}

/**
 * Read-only scope classification, derived from the SAME gate the transition engine uses, so the
 * view always predicts what a curator pass may touch.
 */
export function computeScopeView(usage: UsageMap, config: CuratorLifecycleConfig): ScopeView {
  const gates = gateSetOf(config)
  const managed: string[] = []
  const watched: string[] = []
  const qualityWarned: string[] = []
  const exempted: string[] = []
  const protectedSet = new Set<string>()
  for (const [name, record] of usage) {
    if (gates.exclude.has(name) || gates.referenced.has(name)) {
      exempted.push(name)
      continue
    }
    const bundled = config.bundledNames?.has(name) === true
    const suppressed = gates.suppressed.has(name)
    const isBuiltin = PROTECTED_BUILTIN_SKILLS.has(name)
    if (record.pinned || bundled || suppressed || config.protectedNames?.has(name) === true || isBuiltin) protectedSet.add(name)
    if (lifecycleCandidate(name, record, config, bundled, gates)) {
      managed.push(name)
      const warned = warnState(record)
      if (record.state === 'stale' || warned) watched.push(name)
      if (warned) qualityWarned.push(name)
    }
  }
  return {
    managed: managed.sort(),
    watched: watched.sort(),
    qualityWarned: qualityWarned.sort(),
    exempted: exempted.sort(),
    protected: [...protectedSet].sort(),
  }
}

/**
 * Deterministic active → stale → archived transitions (old `computeLifecycleTransitions`).
 * The archive bound is checked FIRST in both branches so a contradictory warn window can never
 * reactivate a skill that should archive; a never-loaded skill is deferred until
 * `staleAfterDays` unless it is warned (the short-window path exists for that).
 */
export function computeLifecycleTransitions(
  usage: UsageMap,
  config: CuratorLifecycleConfig,
  nowMs: number = Date.now(),
): CuratorTransitionResult {
  const result: CuratorTransitionResult = { transitions: [], archive: [], reactivate: [], markStale: [] }
  const gates = gateSetOf(config)
  for (const [name, record] of usage) {
    const bundled = config.bundledNames?.has(name) === true
    if (!lifecycleCandidate(name, record, config, bundled, gates)) continue
    const age = daysSinceIso(null, record.created_at, nowMs)
    const qualityWarn = warnState(record)
    // "Never used" means never LOADED (view_count) and no external use_count; warned skills skip the
    // deferral and enter the normal short-window decision.
    if (record.use_count + record.view_count === 0 && !qualityWarn && age < config.staleAfterDays) continue
    const idle = idleDays(record, nowMs)
    const staleAfterDays = qualityWarn && config.qualityWarnStaleAfterDays !== undefined
      ? config.qualityWarnStaleAfterDays
      : config.staleAfterDays
    if (record.state === 'active') {
      if (idle >= config.archiveAfterDays) {
        record.state = 'archived'
        record.archived_at = new Date(nowMs).toISOString()
        result.transitions.push({ name, from: 'active', to: 'archived', reason: `idle ${Math.round(idle)}d >= ${config.archiveAfterDays}d` })
        result.archive.push(name)
      } else if (idle >= staleAfterDays) {
        record.state = 'stale'
        const warnSource = record.feedback_warn === true ? 'feedback-warn stale' : 'quality-warn stale'
        const reason = qualityWarn
          ? `idle ${Math.round(idle)}d >= ${warnSource} ${staleAfterDays}d`
          : `idle ${Math.round(idle)}d >= ${staleAfterDays}d`
        result.transitions.push({ name, from: 'active', to: 'stale', reason })
        result.markStale.push(name)
      }
    } else if (idle >= config.archiveAfterDays) {
      record.state = 'archived'
      record.archived_at = new Date(nowMs).toISOString()
      result.transitions.push({ name, from: 'stale', to: 'archived', reason: `idle ${Math.round(idle)}d >= ${config.archiveAfterDays}d` })
      result.archive.push(name)
    } else if (idle < staleAfterDays) {
      record.state = 'active'
      result.transitions.push({ name, from: 'stale', to: 'active', reason: `recent activity ${Math.round(idle)}d` })
      result.reactivate.push(name)
    }
  }
  return result
}
