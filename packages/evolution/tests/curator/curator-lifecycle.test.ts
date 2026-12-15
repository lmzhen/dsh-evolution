/**
 * Curator settings + deterministic lifecycle/scope rules (old core/src/curator.ts + settings.ts):
 * active→stale→archived transitions, the union warn window, never-used deferral, the archive-bound-
 * first rule, protected/excluded/suppressed gates, and the scope view sharing the same gate.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computeLifecycleTransitions, computeScopeView, lifecycleCandidate, warnState, type CuratorLifecycleConfig } from '../../src/domain/curator/lifecycle.ts'
import { CURATOR_DEFAULTS, PROTECTED_BUILTIN_SKILLS, readCuratorSettings } from '../../src/domain/curator/settings.ts'
import { createConfigPort } from '../../src/domain/policy/ports.ts'
import { emptyRecord, type UsageMap, type UsageRecord } from '../../src/domain/skills/usage-model.ts'

const DAY = 86_400_000
const NOW = 1_700_000_000_000
const iso = (daysAgo: number): string => new Date(NOW - daysAgo * DAY).toISOString()

function record(over: Partial<UsageRecord> = {}): UsageRecord {
  return { ...emptyRecord(NOW), created_by: 'agent', ...over }
}

function usageOf(entries: Record<string, UsageRecord>): UsageMap {
  return new Map(Object.entries(entries))
}

const baseConfig = (over: Partial<CuratorLifecycleConfig> = {}): CuratorLifecycleConfig => ({
  staleAfterDays: 30, archiveAfterDays: 90, qualityWarnStaleAfterDays: 7, ...over,
})

test('readCuratorSettings: frozen defaults, live values, invalid fallback, archive>=stale correction, protected names', () => {
  assert.deepEqual({
    i: readCuratorSettings(undefined).curatorIntervalHours,
    s: readCuratorSettings(undefined).staleAfterDays,
    a: readCuratorSettings(undefined).archiveAfterDays,
    q: readCuratorSettings(undefined).qualityWarnStaleAfterDays,
    idle: readCuratorSettings(undefined).minIdleHours,
    llm: readCuratorSettings(undefined).llmReview,
  }, { i: 168, s: 30, a: 90, q: 7, idle: 2, llm: false })
  const warnings: string[] = []
  const cfg = readCuratorSettings(createConfigPort({
    curator: {
      curatorIntervalHours: 12, staleAfterDays: 40, archiveAfterDays: 10, qualityWarnStaleAfterDays: 3,
      minIdleHours: 0, minIdleFailOpen: false, llmReview: true, curatorReviewMaxTokens: 512, curatorReviewTimeoutMs: 5000,
      excludeSkillNames: ['x', 3], referencedSkillNames: ['ref-a'], manageUnmanaged: true, pruneBuiltins: true,
      protectedSkillNames: ['kept'],
    },
  }), (message) => warnings.push(message))
  assert.equal(cfg.curatorIntervalHours, 12)
  assert.equal(cfg.staleAfterDays, 40)
  assert.equal(cfg.archiveAfterDays, 40, 'archiveAfterDays < staleAfterDays is raised once')
  assert.equal(warnings.length, 1)
  assert.equal(cfg.qualityWarnStaleAfterDays, 3)
  assert.equal(cfg.minIdleHours, 0)
  assert.equal(cfg.minIdleFailOpen, false)
  assert.equal(cfg.llmReview, true)
  assert.equal(cfg.curatorReviewMaxTokens, 512)
  assert.deepEqual(cfg.excludeSkillNames, ['x'], 'non-string entries are dropped')
  assert.deepEqual(cfg.referencedSkillNames, ['ref-a'])
  assert.equal(cfg.manageUnmanaged, true)
  assert.equal(cfg.pruneBuiltins, true)
  assert.deepEqual(cfg.protectedSkillNames, ['kept'])
  const bad = readCuratorSettings(createConfigPort({ curator: { staleAfterDays: -5, archiveAfterDays: 'x', curatorIntervalHours: 0 } }))
  assert.equal(bad.staleAfterDays, CURATOR_DEFAULTS.staleAfterDays)
  assert.equal(bad.archiveAfterDays, CURATOR_DEFAULTS.archiveAfterDays)
  assert.equal(bad.curatorIntervalHours, CURATOR_DEFAULTS.curatorIntervalHours)
  assert.equal(cfg.enabled, true)
  assert.equal(cfg.autoStart, true)
  // Legacy alias: `skills.protectedSkillNames` still feeds the single effective source when curator.* is absent.
  assert.deepEqual(readCuratorSettings(createConfigPort({ skills: { protectedSkillNames: ['legacy'] } })).protectedSkillNames, ['legacy'])
})

test('lifecycle: active→stale at staleAfterDays, stale→archived at archiveAfterDays, stale→active on recent activity', () => {
  const usage = usageOf({
    'idle-stale': record({ created_at: iso(50), view_count: 1, last_viewed_at: iso(40) }),
    'idle-archive': record({ created_at: iso(120), view_count: 2, last_viewed_at: iso(100) }),
    'old-stale-recent': record({ created_at: iso(200), view_count: 3, last_viewed_at: iso(2), state: 'stale' }),
    'old-stale-idle': record({ created_at: iso(200), view_count: 3, last_viewed_at: iso(95), state: 'stale' }),
  })
  const result = computeLifecycleTransitions(usage, baseConfig(), NOW)
  assert.deepEqual(result.markStale, ['idle-stale'])
  assert.deepEqual(result.archive.sort(), ['idle-archive', 'old-stale-idle'])
  assert.deepEqual(result.reactivate, ['old-stale-recent'])
  assert.equal(usage.get('idle-stale')?.state, 'stale')
  assert.equal(usage.get('idle-archive')?.state, 'archived')
  assert.equal(usage.get('idle-archive')?.archived_at, new Date(NOW).toISOString())
  assert.equal(usage.get('old-stale-recent')?.state, 'active')
  const reasons = new Map(result.transitions.map((t) => [t.name, t.reason]))
  assert.equal(reasons.get('idle-stale'), 'idle 40d >= 30d')
  assert.equal(reasons.get('idle-archive'), 'idle 100d >= 90d')
  assert.equal(reasons.get('old-stale-recent'), 'recent activity 2d')
})

test('lifecycle: never-used skills defer until staleAfterDays unless warned; the warn union uses the short window and attributes the source', () => {
  const usage = usageOf({
    'fresh-unused': record({ created_at: iso(5) }),
    'young-warned': record({ created_at: iso(10), quality_warn: true }),
    'feedback-warned': record({ created_at: iso(10), feedback_warn: true }),
    'old-unused': record({ created_at: iso(40) }),
    'both-warned': record({ created_at: iso(10), quality_warn: true, feedback_warn: true }),
  })
  const result = computeLifecycleTransitions(usage, baseConfig(), NOW)
  assert.equal(result.markStale.includes('fresh-unused'), false, 'a never-loaded young skill is deferred')
  assert.equal(result.markStale.includes('old-unused'), true, 'once past staleAfterDays the never-used skill enters the normal window')
  const reasons = new Map(result.transitions.map((t) => [t.name, t.reason]))
  assert.equal(reasons.get('young-warned'), 'idle 10d >= quality-warn stale 7d')
  assert.equal(reasons.get('feedback-warned'), 'idle 10d >= feedback-warn stale 7d')
  assert.equal(reasons.get('both-warned'), 'idle 10d >= feedback-warn stale 7d', 'both flags true: feedback wins attribution, same window')
  assert.equal(warnState(usage.get('young-warned')!), true)
  assert.equal(warnState(usage.get('fresh-unused')!), false)
})

test('lifecycle: the archive bound is checked first so a contradictory warn window never reactivates a stale skill', () => {
  const usage = usageOf({
    'stale-old': record({ created_at: iso(120), view_count: 1, last_viewed_at: iso(50), state: 'stale' }),
    'stale-warned-old': record({ created_at: iso(120), view_count: 1, last_viewed_at: iso(50), state: 'stale', quality_warn: true }),
  })
  const result = computeLifecycleTransitions(usage, baseConfig({ staleAfterDays: 30, archiveAfterDays: 45, qualityWarnStaleAfterDays: 60 }), NOW)
  assert.deepEqual(result.archive.sort(), ['stale-old', 'stale-warned-old'])
  assert.equal(result.reactivate.length, 0)
})

test('lifecycle gates: pinned, protected marker/config name, excluded, referenced, suppressed, builtin, unmanaged and bundled', () => {
  const old = { created_at: iso(200), view_count: 1, last_viewed_at: iso(150) }
  const usage = usageOf({
    pinned: record({ ...old, pinned: true }),
    'marker-protected': record(old),
    'config-protected': record(old),
    excluded: record(old),
    referenced: record(old),
    suppressed: record(old),
    plan: record(old),
    unmanaged: record({ ...old, created_by: null }),
    bundled: record(old),
    'agent-normal': record(old),
  })
  const config = baseConfig({
    protectedNames: new Set(['marker-protected', 'config-protected']),
    excludeSkillNames: ['excluded'],
    referencedSkillNames: ['referenced'],
    suppressedNames: ['suppressed'],
    bundledNames: new Set(['bundled']),
  })
  const result = computeLifecycleTransitions(usage, config, NOW)
  assert.deepEqual(result.archive, ['agent-normal'], 'only the agent-created unprotected skill may archive')
  assert.equal(PROTECTED_BUILTIN_SKILLS.has('plan'), true)
  // manageUnmanaged admits a non-agent record; pruneBuiltins admits bundled skills as candidates.
  const managed = computeLifecycleTransitions(usageOf({ unmanaged: record({ ...old, created_by: null }) }), baseConfig({ manageUnmanaged: true }), NOW)
  assert.deepEqual(managed.archive, ['unmanaged'])
  const pruned = computeLifecycleTransitions(usageOf({ bundled: record(old) }), baseConfig({ pruneBuiltins: true, bundledNames: new Set(['bundled']) }), NOW)
  assert.deepEqual(pruned.archive, ['bundled'])
  // lifecycleCandidate matches the engine gate.
  assert.equal(lifecycleCandidate('agent-normal', record(old), config, false, { exclude: new Set(), referenced: new Set(), suppressed: new Set() }), true)
  assert.equal(lifecycleCandidate('pinned', record({ ...old, pinned: true }), config, false, { exclude: new Set(), referenced: new Set(), suppressed: new Set() }), false)
})

test('scope view: managed/watched/qualityWarned/exempted/protected buckets and shared gate', () => {
  const old = { created_at: iso(40), view_count: 1, last_viewed_at: iso(40) }
  const usage = usageOf({
    active: record({ ...old, created_at: iso(10), last_viewed_at: iso(10) }),
    stale: record({ ...old, state: 'stale' }),
    'quality-warned': record({ ...old, quality_warn: true }),
    'feedback-warned': record({ ...old, feedback_warn: true }),
    excluded: record(old),
    referenced: record(old),
    suppressed: record(old),
    pinned: record({ ...old, pinned: true }),
    bundled: record(old),
    'config-protected': record(old),
    plan: record(old),
  })
  const view = computeScopeView(usage, baseConfig({
    excludeSkillNames: ['excluded'], referencedSkillNames: ['referenced'], suppressedNames: ['suppressed'],
    bundledNames: new Set(['bundled']), protectedNames: new Set(['config-protected']),
  }))
  assert.deepEqual(view.managed, ['active', 'feedback-warned', 'quality-warned', 'stale'])
  assert.deepEqual(view.watched, ['feedback-warned', 'quality-warned', 'stale'])
  assert.deepEqual(view.qualityWarned, ['feedback-warned', 'quality-warned'], 'the warn bucket is the union pair')
  assert.deepEqual(view.exempted, ['excluded', 'referenced'])
  assert.deepEqual(view.protected, ['bundled', 'config-protected', 'pinned', 'plan', 'suppressed'])
})
