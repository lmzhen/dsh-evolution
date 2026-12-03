// @tier pre-tag
import { describe, expect, it } from 'vitest'
import { computeLifecycleTransitions, type DriftReport, type UsageRecord } from '@deepseek-ai/dsh-evolution-core'
import { MAINTAIN_RULE_IDS, validateAndNormalizeMaintainPlan, type ValidationResult } from '../src/index.ts'

const report: DriftReport = {
  library: [
    { id: 'usage_observed', verdict: 'pass', value: 'observed' },
    { id: 'dedup_group', verdict: 'over', value: 'a, b', threshold: 'size >= 2', detail: 'members=a|b' },
  ],
  skills: [
    {
      name: 'healthy-skill',
      signals: [
        { id: 'stamp_density', verdict: 'pass', value: '0.5/KB', threshold: '2/KB' },
        { id: 'quality_low', verdict: 'pass', value: '0.80', threshold: '0.3' },
      ],
    },
    {
      name: 'no-quality-skill',
      signals: [{ id: 'quality_low', verdict: 'unknown', value: 'not-assessed' }],
    },
  ],
}

const SIGNALS = new Set<string>([
  'usage_observed',
  'dedup_group',
  'stamp_density',
  'quality_low',
  'dup_heading',
])

function validItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'skill-level',
    names: ['healthy-skill'],
    rule: 'B1',
    // E1 (P1-6, 0.3.58): the fixture report carries `dedup_group=over` at the
    // library level — a §3-compliant plan must cover it (evidence or notes).
    evidence: [{ signal: 'stamp_density', value: '0.5/KB' }, { signal: 'dedup_group', value: 'a, b' }],
    finding: 'stamp_density=pass',
    recommendation: '无动作（示例）',
    semantic_reasoning: '追溯锚判据',
    impact: 'better',
    impact_reason: '更清晰',
    reversibility: 'restructure',
    undo_path: 'restore 回退',
    confidence: 0.8,
    needs_human: false,
    is_override: false,
    ...overrides,
  }
}

function validPlan(items: unknown[] = []): Record<string, unknown> {
  return { verdict: items.length > 0 ? 'issues' : 'no_issues', plan: items, notes: [] }
}

describe('validateAndNormalizeMaintainPlan', () => {
  it('rejects items that name a protected skill (§7 enforced mechanically — 0.3.14 P3-5)', () => {
    const protectedReport: DriftReport = {
      library: report.library,
      skills: [{ name: 'pinned-skill', protected: 'pinned', signals: [{ id: 'stamp_density', verdict: 'over', value: '3/KB', threshold: '2/KB' }] }],
    }
    const item = validItem()
    item.names = ['pinned-skill']
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), protectedReport, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors?.join(' ')).toContain('protected')
  })

  it('accepts a well-formed issues plan', () => {
    const result = validateAndNormalizeMaintainPlan(validPlan([validItem()]), report, SIGNALS)
    expect(result.ok).toBe(true)
    expect(result.plan.plan).toHaveLength(1)
  })

  it('V5-23: an ambiguous case-only name fails loud with the exact-spelling instruction', () => {
    // A case-insensitive host may hold BOTH spellings — the lookup key names
    // two real skills and last-wins re-anchoring would be wrong.
    const dualReport: DriftReport = {
      library: report.library,
      skills: [
        { name: 'Foo', protected: undefined, signals: [{ id: 'stamp_density', verdict: 'over', value: '3/KB', threshold: '2/KB' }] },
        { name: 'foo', protected: undefined, signals: [{ id: 'stamp_density', verdict: 'over', value: '3/KB', threshold: '2/KB' }] },
      ],
    }
    const item = validItem()
    item.names = ['FOO']
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), dualReport, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors?.some(e => e.includes('exact spelling'))).toBe(true)
    // A distinct single-spelling name still anchors fine. PLAN-R2 P2-4
    // (2026-09-16): the dual-spelling fixture reports stamp_density=over on
    // BOTH skills, so the complete plan explains the id in a note (one note
    // covers every instance of the id).
    item.names = ['Foo']
    expect(validateAndNormalizeMaintainPlan(
      { ...validPlan([item]), notes: ['stamp_density: 双拼写夹具两实例均已审，无条款对应，不动作'] },
      dualReport,
      SIGNALS,
    ).ok).toBe(true)
  })

  it('S2.9 (T3-05): an unknown signal on ONE skill does not force human review on a recommendation naming ANOTHER', () => {
    // The retired findSignalInReport() answered with the library's first same-id signal and then
    // the first one in the flattened skill list, so an item naming skill-b was judged by skill-a's
    // unknown verdict — one fact, two answers, and the stricter one won.
    const twoSkills: DriftReport = {
      library: [{ id: 'usage_observed', verdict: 'pass', value: 'observed' }],
      skills: [
        { name: 'skill-a', signals: [{ id: 'quality_low', verdict: 'unknown', value: 'not-assessed' }] },
        { name: 'skill-b', signals: [{ id: 'quality_low', verdict: 'pass', value: '0.80', threshold: '0.3' }] },
      ],
    }
    const named = validItem({ names: ['skill-b'], evidence: [{ signal: 'quality_low', value: '0.80' }] })
    const result = validateAndNormalizeMaintainPlan(validPlan([named]), twoSkills, SIGNALS)
    expect(result.ok).toBe(true)
    expect(result.plan.plan[0]?.needs_human).toBe(false)
    // The gate still fires for the skill that actually carries the unknown verdict.
    const carries = validItem({ names: ['skill-a'], evidence: [{ signal: 'quality_low', value: 'not-assessed' }] })
    expect(validateAndNormalizeMaintainPlan(validPlan([carries]), twoSkills, SIGNALS).plan.plan[0]?.needs_human).toBe(true)
  })

  it('accepts no_issues with an empty plan and rejects a non-empty one', () => {
    // V24-19 (v24): a no_issues verdict over over-signals now REQUIRES notes
    // (the silent-skip moved from the issues side to the no_issues side is
    // refused too). The fixture report carries dedup_group=over, so the
    // clean-shape assertion explains it in a note; a notes-free no_issues
    // over the same report fails completeness.
    const explained = validateAndNormalizeMaintainPlan(
      { verdict: 'no_issues', plan: [], notes: ['dedup_group: members are intentionally kept separate; no consolidation needed'] },
      report,
      SIGNALS,
    )
    expect(explained.ok).toBe(true)
    const unexplained = validateAndNormalizeMaintainPlan(validPlan([]), report, SIGNALS)
    expect(unexplained.ok).toBe(false)
    expect(unexplained.errors.some(e => e.includes('completeness'))).toBe(true)
    // V25-04 (v25): the notes check is PER-SIGNAL — an unrelated boilerplate
    // note does not explain dedup_group away (the first cut only required
    // notes to be non-empty).
    const boilerplate = validateAndNormalizeMaintainPlan(
      { verdict: 'no_issues', plan: [], notes: ['nothing to do here'] },
      report,
      SIGNALS,
    )
    expect(boilerplate.ok).toBe(false)
    expect(boilerplate.errors.some(e => e.includes('dedup_group'))).toBe(true)
    const badRoot = { verdict: 'no_issues', plan: [validItem()], notes: [] }
    const bad = validateAndNormalizeMaintainPlan(badRoot, report, SIGNALS)
    expect(bad.ok).toBe(false)
    expect(bad.errors.some(e => e.includes('no_issues'))).toBe(true)
  })

  it('E1: an EMPTY issues plan over an over-signal report is refused (P1-6 completeness)', () => {
    const empty = validateAndNormalizeMaintainPlan({ verdict: 'issues', plan: [], notes: [] }, report, SIGNALS)
    expect(empty.ok).toBe(false)
    expect(empty.errors.some(e => e.includes('completeness'))).toBe(true)
    expect(empty.errors.some(e => e.includes('empty plan AND no notes'))).toBe(true)
  })

  it('E1: an uncovered over signal is refused even with a non-empty plan (P1-6)', () => {
    // The fixture report carries dedup_group=over; drop it from evidence and
    // name it nowhere — §3 fails loud.
    const item = validItem({ evidence: [{ signal: 'stamp_density', value: '0.5/KB' }] })
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), report, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors.some(e => e.includes('dedup_group'))).toBe(true)
    expect(result.errors.some(e => e.includes('completeness'))).toBe(true)
    // Naming the id in a note satisfies §3's explain-away clause.
    const withNote = validateAndNormalizeMaintainPlan(
      { verdict: 'issues', plan: [validItem()], notes: ['dedup_group 已人工评估：保留双技能'] },
      report,
      SIGNALS,
    )
    expect(withNote.ok).toBe(true)
  })

  it('rejects evidence that references a signal outside the facts block', () => {
    const item = validItem({
      evidence: [{ signal: 'invented-signal', value: 'x' }],
    })
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), report, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors.some(e => e.includes('not in the facts block'))).toBe(true)
  })

  it('rejects is_override without override_reason', () => {
    const item = validItem({ is_override: true })
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), report, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors.some(e => e.includes('override_reason'))).toBe(true)
  })

  it('normalizes a missing undo_path to n/a for irreversible items (0.3.6)', () => {
    const item = validItem({ reversibility: 'none' })
    delete item.undo_path
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), report, SIGNALS)
    expect(result.ok).toBe(true)
    expect(result.plan.plan[0]!.undo_path).toBe('n/a')
  })

  it('does not mutate the caller\'s structured input (E-56)', () => {
    const item = validItem({ reversibility: 'none' })
    delete item.undo_path
    const root = validPlan([item])
    const result = validateAndNormalizeMaintainPlan(root, report, SIGNALS)
    expect(result.ok).toBe(true)
    // The normalized plan carries the truthful 'n/a' ...
    expect(result.plan.plan[0]!.undo_path).toBe('n/a')
    // ... WITHOUT writing it back onto the caller's input object (no in-place
    // `undo_path = 'n/a'` — the old code mutated the raw plan element).
    expect((root.plan as Record<string, unknown>[])[0]?.undo_path).toBeUndefined()
  })

  it('keeps undo_path required for reversible items (0.3.6)', () => {
    const item = validItem({ reversibility: 'restructure' })
    delete item.undo_path
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), report, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors.some(e => e.includes('undo_path'))).toBe(true)
  })

  it('rejects malformed verdict and missing required fields', () => {
    const root = validPlan([validItem({ kind: 'weird' })] as unknown[])
    root.verdict = 'maybe'
    const result = validateAndNormalizeMaintainPlan(root, report, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors.some(e => e.includes('verdict'))).toBe(true)
    expect(result.errors.some(e => e.includes('kind'))).toBe(true)
  })

  it('imposes needs_human for low confidence, irreversible and unknown-referencing items', () => {
    const low = validItem({ confidence: 0.3 })
    const rename = validItem({ names: ['healthy-skill'], reversibility: 'rename', confidence: 0.9 })
    // evidence referencing quality_low=unknown on the no-quality skill
    const unknownRef = validItem({ evidence: [{ signal: 'quality_low', value: 'unknown' }], confidence: 0.9, names: ['no-quality-skill'] })
    const result = validateAndNormalizeMaintainPlan(validPlan([low, rename, unknownRef]), report, SIGNALS)
    expect(result.ok).toBe(true)
    const imposed = result.plan.plan
    expect(imposed[0]?.needs_human).toBe(true)
    expect(imposed[1]?.needs_human).toBe(true)
    expect(imposed[2]?.needs_human).toBe(true)
  })

  it('V27 M-07: a whitespace-padded facts-report name still receives the quality_low gate', () => {
    // The gate used to compare the CANONICAL item name (trimmed, see
    // canonicalByName) against the RAW facts-report name, so one padded
    // directory name made the lookup miss and the recommendation stayed
    // machine-actionable — the §7 imposition silently did not apply.
    const padded: DriftReport = {
      ...report,
      skills: [
        ...report.skills,
        { name: ' padded-skill ', signals: [{ id: 'quality_low', verdict: 'unknown', value: 'not-assessed' }] },
      ],
    }
    const item = validItem({ names: [' padded-skill '], confidence: 0.9 })
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), padded, new Set([...SIGNALS, 'quality_low']))
    expect(result.ok).toBe(true)
    expect(result.plan.plan[0]?.names).toEqual(['padded-skill'])
    expect(result.plan.plan[0]?.needs_human).toBe(true)
    expect(result.forcedHuman).toContain('padded-skill')
  })

  it('V27 D-3: rule must be a clause id the template defines, not any string', () => {
    // The template's §5 catalogue is the authority (parsed from MAINTAIN_PROMPT
    // at module load); a fabricated clause number used to pass the shape check.
    expect([...MAINTAIN_RULE_IDS].sort()).toEqual(['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'D1', 'D2'])
    const fabricated = validItem({ rule: 'Z9' })
    const rejected = validateAndNormalizeMaintainPlan(validPlan([fabricated]), report, SIGNALS)
    expect(rejected.ok).toBe(false)
    expect(rejected.errors.some(error => error.includes('is not a clause id the maintain template defines'))).toBe(true)
    // A real clause id (including the D-discipline ones that carry no signal)
    // still passes.
    const discipline = validItem({ rule: 'D2' })
    expect(validateAndNormalizeMaintainPlan(validPlan([discipline]), report, SIGNALS).ok).toBe(true)
  })

  it('V27 CC-4: a contradictory config archives instead of reviving an over-age stale skill', () => {
    // qualityWarnStaleAfterDays (60) > archiveAfterDays (45): the stale branch
    // used to test `idle < staleAfterDays` FIRST, so a 50-day-idle skill was
    // reactivated although it had already passed the archive bound — the two
    // branches disagreed about the same idle value.
    const usage = new Map<string, UsageRecord>()
    const idle = new Date(Date.now() - 50 * 24 * 60 * 60 * 1000).toISOString()
    usage.set('over-age', {
      created_by: 'agent', created_at: idle, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: idle, last_viewed_at: null, last_patched_at: null,
      state: 'stale', pinned: false, archived_at: null, quality_warn: true,
    })
    const contradictory = { staleAfterDays: 30, archiveAfterDays: 45, qualityWarnStaleAfterDays: 60 }
    const result = computeLifecycleTransitions(usage, contradictory, new Date())
    expect(result.reactivate).toEqual([])
    expect(result.archive).toEqual(['over-age'])
    expect(usage.get('over-age')?.state).toBe('archived')
    // The normal configuration (warn window < archive bound) is unchanged: a
    // stale skill inside the warn window is still reactivated.
    const fresh = new Map<string, UsageRecord>()
    const recent = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
    fresh.set('recent-idle', {
      created_by: 'agent', created_at: recent, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: recent, last_viewed_at: null, last_patched_at: null,
      state: 'stale', pinned: false, archived_at: null,
    })
    const normalConfig = { staleAfterDays: 30, archiveAfterDays: 90, qualityWarnStaleAfterDays: 7 }
    const normal = computeLifecycleTransitions(fresh, normalConfig, new Date())
    expect(normal.reactivate).toEqual(['recent-idle'])
  })

  it('rejects NaN confidence (was allowed before isFinite)', () => {
    const item = validItem({ confidence: Number.NaN })
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), report, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors.some(e => e.includes('finite'))).toBe(true)
  })

  it('applies the quality_low=unknown gate globally and reports forcedHuman', () => {
    const item = validItem({ names: ['no-quality-skill'], confidence: 0.9 })
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), report, SIGNALS)
    expect(result.ok).toBe(true)
    expect(result.plan.plan[0]?.needs_human).toBe(true)
    expect(result.forcedHuman).toContain('no-quality-skill')
  })

  it('F-326: rejects a plan item naming a skill not in the facts report', () => {
    const item = validItem({ names: ['ghost-skill'] })
    const result = validateAndNormalizeMaintainPlan(validPlan([item]), report, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.errors.some(e => e.includes('not in the facts report'))).toBe(true)
    // A name that IS in the facts report passes the anchoring check.
    const ok = validateAndNormalizeMaintainPlan(validPlan([validItem({ names: ['healthy-skill'] })]), report, SIGNALS)
    expect(ok.ok).toBe(true)
  })

  it('V4-24 (F-326): trailing-space and case-mixed names resolve to the scanned skill', () => {
    const mixed = validItem({ names: ['  Healthy-Skill  '] })
    const result = validateAndNormalizeMaintainPlan(validPlan([mixed]), report, SIGNALS)
    expect(result.ok).toBe(true)
    // The output uses the canonical facts-report name so later consumers
    // (protected check, quality_low gate) stay consistent.
    expect(result.plan.plan[0]!.names).toEqual(['healthy-skill'])
    // A mixed-case name on a protected skill is still rejected through the
    // normalized key (the §7 rule is name-anchored, not formatting-anchored).
    const protectedReport: DriftReport = {
      library: report.library,
      skills: [{ name: 'pinned-skill', protected: 'pinned', signals: [{ id: 'stamp_density', verdict: 'over', value: '3/KB', threshold: '2/KB' }] }],
    }
    const pinned = validItem({ names: ['  PINNED-Skill  '] })
    const pinnedResult = validateAndNormalizeMaintainPlan(validPlan([pinned]), protectedReport, SIGNALS)
    expect(pinnedResult.ok).toBe(false)
    expect(pinnedResult.errors.some(e => e.includes('protected'))).toBe(true)
    // A name the facts report never scanned is still rejected (the F-326
    // hallucination guard is not weakened by the case-insensitive match).
    const bad = validItem({ names: ['  ghost-skill  '] })
    const badResult = validateAndNormalizeMaintainPlan(validPlan([bad]), report, SIGNALS)
    expect(badResult.ok).toBe(false)
    expect(badResult.errors.some(e => e.includes('not in the facts report'))).toBe(true)
  })
})

// PLAN-R2 P2-4 (2026-09-16): the facts block renders one line per skill, so
// the SAME signal id can be over on SEVERAL skills. §3 coverage is
// instance-granular (skill::id): an item's evidence covers only its target
// skills' instances, while a note naming the id explains away every instance
// of it.
describe('P2-4: multi-skill same-id over coverage is instance-granular', () => {
  const dual: DriftReport = {
    library: [{ id: 'usage_observed', verdict: 'pass', value: 'observed' }],
    skills: [
      { name: 'skill-a', signals: [{ id: 'narrow_name', verdict: 'over', value: 'task-only-a' }] },
      { name: 'skill-b', signals: [{ id: 'narrow_name', verdict: 'over', value: 'task-only-b' }] },
    ],
  }
  const dualSignals = new Set([...SIGNALS, 'narrow_name'])

  function narrowItem(names: string[]): Record<string, unknown> {
    return validItem({
      names,
      rule: 'A2',
      evidence: [{ signal: 'narrow_name', value: 'task-only' }],
    })
  }

  it('(a) a plan advising only skill A leaves skill B silently omitted — refused, naming B', () => {
    // Under the former id-level coverage set the shared narrow_name evidence
    // zeroed BOTH instances and this plan passed — the exact silent omission
    // (E1/V24-19 defect class) this gate closes.
    const result = validateAndNormalizeMaintainPlan(validPlan([narrowItem(['skill-a'])]), dual, dualSignals)
    expect(result.ok).toBe(false)
    expect(result.errors.some(e => e.includes('completeness'))).toBe(true)
    expect(result.errors.some(e => e.includes('skill-b::narrow_name'))).toBe(true)
    // Skill A's own instance IS covered — only B is named as omitted.
    expect(result.errors.some(e => e.includes('skill-a::narrow_name'))).toBe(false)
  })

  it('(b) a note naming the id explains away every instance of it', () => {
    const explained = validateAndNormalizeMaintainPlan(
      { ...validPlan([narrowItem(['skill-a'])]), notes: ['narrow_name: 内部代号，格式合规语义窄，已审不动作'] },
      dual,
      dualSignals,
    )
    expect(explained.ok).toBe(true)
  })

  it('(c) per-skill items each citing the id cover every instance', () => {
    const result = validateAndNormalizeMaintainPlan(
      validPlan([narrowItem(['skill-a']), narrowItem(['skill-b'])]),
      dual,
      dualSignals,
    )
    expect(result.ok).toBe(true)
  })

  it('single-skill behavior is unchanged: instance granularity equals id granularity there', () => {
    const single: DriftReport = {
      library: [{ id: 'usage_observed', verdict: 'pass', value: 'observed' }],
      skills: [{ name: 'skill-a', signals: [{ id: 'narrow_name', verdict: 'over', value: 'task-only-a' }] }],
    }
    expect(validateAndNormalizeMaintainPlan(validPlan([narrowItem(['skill-a'])]), single, dualSignals).ok).toBe(true)
    const uncovered = validateAndNormalizeMaintainPlan(
      validPlan([{ ...narrowItem(['skill-a']), evidence: [{ signal: 'usage_observed', value: 'observed' }] }]),
      single,
      dualSignals,
    )
    expect(uncovered.ok).toBe(false)
    expect(uncovered.errors.some(e => e.includes('skill-a::narrow_name'))).toBe(true)
  })

  it('R1-10: a note naming a signal as a substring of another word does not explain it away', () => {
    const result = validateAndNormalizeMaintainPlan(
      { verdict: 'no_issues', plan: [], notes: ['dedup_grouper is unrelated to this sweep'] },
      report,
      SIGNALS,
    )
    expect(result.ok).toBe(false)
    expect(result.errors?.some(error => error.includes('dedup_group'))).toBe(true)
  })
})

describe('validation result shape', () => {
  it('unwinds malformed root into a deterministic error result', () => {
    const result: ValidationResult = validateAndNormalizeMaintainPlan(null, report, SIGNALS)
    expect(result.ok).toBe(false)
    expect(result.plan.plan).toEqual([])
  })
})
