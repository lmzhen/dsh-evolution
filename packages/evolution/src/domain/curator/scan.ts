/**
 * Curator scan (read-only): six-factor quality scores, deterministic lifecycle transitions and the
 * scope view over one shared-home snapshot. Split out of `curator/service.ts` to keep every file
 * well under the 600-line budget; `CuratorService.scan()` delegates here and the type is re-exported
 * from the service for existing consumers. Reads only (`home.read`, SkillService/UsageService/
 * FeedbackService read models); no writes, no second state.
 *
 * Ordering contract (old `scoreTree` before transitions, rc.42 P1-2): the six-factor scores are
 * applied to the in-memory usage map BEFORE the lifecycle engine runs, so the quality/feedback
 * warn union shortens the stale window in the same pass. Usage is reconciled with the live tree
 * first (non-live records treated as archived: 1.0 archive plans do not rewrite usage), and the
 * feedback warn pair is derived through FeedbackService when the usage meta has no recorded flag
 * (folds migrated legacy feedback events, 34 G2-4b). All of it is clone-only; only `run()` writes.
 */
import type { DomainHost } from '../policy/ports.ts'
import { readProtection } from '../policy/protection.ts'
import { FeedbackService } from '../skills/feedback-service.ts'
import { SkillService } from '../skills/skill-service.ts'
import { emptyRecord, usageObserved, type UsageMap, type UsageRecord } from '../skills/usage-model.ts'
import { UsageService } from '../skills/usage-service.ts'
import { computeQualityScores, referenceCounts, type QualityScore } from '../review/quality.ts'
import { computeLifecycleTransitions, computeScopeView, type CuratorLifecycleConfig, type CuratorTransitionResult, type ScopeView } from './lifecycle.ts'
import { reconcileFeedbackWarn } from './report.ts'
import { PROTECTED_BUILTIN_SKILLS, type CuratorSettings } from './settings.ts'

/** Result of one read-only scan (`CuratorService.scan()`). */
export interface CuratorScan {
  at: number
  settings: CuratorSettings
  tree: string[]
  unreadable: string[]
  usageObserved: boolean
  suppressed: string[]
  protectedNames: Record<string, string>
  bundledNames: string[]
  scope: ScopeView
  transitions: CuratorTransitionResult
  staleCandidates: string[]
  archiveCandidates: string[]
  wouldReactivate: string[]
  quality: Array<{ skillId: string; score: number; warn: boolean; factors: QualityScore['factors'] }>
  qualityWarned: string[]
  feedbackWarned: string[]
}

export interface CuratorScanDeps {
  host: DomainHost
  skill: SkillService
  usage: UsageService
  now: () => number
  settings: CuratorSettings
}

/**
 * Compute one read-only scan (`CuratorService.scan()`): marker/protection classification, live
 * usage seeding + reconciliation, six-factor scores, feedback warn reconciliation, scope view and
 * lifecycle transitions. Everything is computed on in-memory clones; nothing is persisted.
 * @param deps - shared host + services, clock and the already-resolved live settings.
 * @returns the scan (candidates/facts/quality/scope) with transitions already applied to clones.
 */
export function scanCurator(deps: CuratorScanDeps): CuratorScan {
  const { host, skill, usage: usageService, settings } = deps
  const nowMs = deps.now()
  const tree = skill.list()
  const usage: UsageMap = usageService.allUsage()
  const suppressed = [...usageService.suppressed().names]
  const markers = host.home.read((reader) => {
    const out: Record<string, { bundled: boolean; hubInstalled: boolean; pinned: boolean; known: boolean }> = {}
    for (const name of tree) {
      const state = readProtection(reader, name)
      out[name] = state.known ? { bundled: state.bundled, hubInstalled: state.hubInstalled, pinned: state.pinned, known: true } : { bundled: false, hubInstalled: false, pinned: false, known: false }
    }
    return out
  })
  const protectedNames: Record<string, string> = {}
  const bundledNames: string[] = []
  for (const name of tree) {
    const marker = markers[name]
    if (marker?.bundled === true) { protectedNames[name] = 'bundled'; bundledNames.push(name) }
    else if (marker?.hubInstalled === true) protectedNames[name] = 'hub-installed'
    else if (marker?.pinned === true) protectedNames[name] = 'pinned'
  }
  for (const name of settings.protectedSkillNames) {
    if (tree.includes(name) && protectedNames[name] === undefined) protectedNames[name] = 'protected-name'
  }
  // Seed the in-memory map: a live skill always gets a record (created_at=now → not idle), a
  // stale `archived` record whose directory is live heals to active, pinned mirrors the marker.
  const unreadable: string[] = []
  const contents = new Map<string, string>()
  const supportDirs = new Map<string, number>()
  for (const name of tree) {
    if (!usage.has(name)) usage.set(name, emptyRecord(nowMs))
    const record = usage.get(name) as UsageRecord
    if (record.state === 'archived') {
      record.state = 'active'
      record.archived_at = null
    }
    record.pinned = markers[name]?.pinned === true
    const text = skill.read(name)
    if (text === null) unreadable.push(name)
    else contents.set(name, text)
    supportDirs.set(name, skill.countSupportDirs(name) ?? 0)
  }
  // Reconcile the usage mirror with the live tree: a record whose skill is no longer live is
  // archived (1.0 archive plans do not rewrite usage; old curators set `state:'archived'` on the
  // sidecar). Scoring/lifecycle/scope run over the live set only, so a non-live record can never
  // be re-nominated and quality write-back never touches an archived skill's row.
  const treeSet = new Set(tree)
  for (const [name, record] of usage) if (!treeSet.has(name)) record.state = 'archived'
  const liveUsage: UsageMap = new Map([...usage].filter(([name]) => treeSet.has(name)))
  const scores = computeQualityScores({ usage: liveUsage, referenceCounts: referenceCounts(contents), supportDirs, nowMs })
  for (const [name, score] of scores) {
    const record = liveUsage.get(name)
    if (record === undefined) continue
    record.quality_score = Math.round(score.score * 1e6) / 1e6
    record.quality_warn = score.warn
  }
  const qualityWarned = [...scores.entries()].filter(([, score]) => score.warn).map(([name]) => name).sort()
  const feedbackWarned = reconcileFeedbackWarn(liveUsage, tree, new FeedbackService(host.home, { config: host.config, now: deps.now }))
  const config: CuratorLifecycleConfig = {
    staleAfterDays: settings.staleAfterDays,
    archiveAfterDays: settings.archiveAfterDays,
    qualityWarnStaleAfterDays: settings.qualityWarnStaleAfterDays,
    excludeSkillNames: settings.excludeSkillNames,
    referencedSkillNames: settings.referencedSkillNames,
    suppressedNames: suppressed,
    manageUnmanaged: settings.manageUnmanaged,
    pruneBuiltins: settings.pruneBuiltins,
    bundledNames: new Set(bundledNames),
    // Bundled markers are gated by `pruneBuiltins` in `lifecycleCandidate` (still in scope `protected`).
    protectedNames: new Set([
      ...Object.keys(protectedNames).filter((name) => protectedNames[name] !== 'bundled'),
      ...PROTECTED_BUILTIN_SKILLS,
    ]),
  }
  // Scope predicts the pass against the pre-transition states; transitions mutate the map after.
  const scope = computeScopeView(new Map([...liveUsage].map(([name, record]) => [name, { ...record }])), config)
  const transitions = computeLifecycleTransitions(liveUsage, config, nowMs)
  return {
    at: nowMs,
    settings,
    tree,
    unreadable,
    usageObserved: usageObserved(usage),
    suppressed,
    protectedNames,
    bundledNames,
    scope,
    transitions,
    staleCandidates: [...transitions.markStale],
    archiveCandidates: [...transitions.archive],
    wouldReactivate: [...transitions.reactivate],
    quality: [...scores.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([skillId, score]) => ({ skillId, score: score.score, warn: score.warn, factors: score.factors })),
    qualityWarned,
    feedbackWarned,
  }
}
