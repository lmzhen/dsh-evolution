/**
 * ReplayService tests (28 §6.6D; old replay scoring/compare semantics, DB rebuild without sidecars).
 * Pure scoring/clamp/compare/legacy-mapping tests plus a real HomeKernel rebuild over an OS-temp home.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_MAX_PLANS,
  DEFAULT_WEIGHTS,
  ReplayService,
  clampMaxPlans,
  clampReplayWeights,
  comparePlans,
  normalizeLegacyActivity,
  planFromLegacyActivity,
  readRecordedActivity,
  scorePlan,
  type ReplayPlan,
} from '../../src/domain/skills/replay.ts'
import { validatePlanShape, type Actor, type EventDraft, type TxPlan } from '../../src/kernel/plan.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { makeFixture, MODEL, USER, SYSTEM } from './write-fixture.ts'

type F = Awaited<ReturnType<typeof makeFixture>>
const BASE = 1_700_000_000_000

function legacyRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: 'sess-legacy',
    planId: 'legacy-plan',
    policyFingerprint: 'pol-legacy',
    memoryApplied: 1,
    skillApplied: 2,
    rejectedOps: 0,
    at: BASE,
    ...overrides,
  }
}

function planOf(overrides: Partial<ReplayPlan> = {}): ReplayPlan {
  return {
    planId: 'p',
    sessionId: null,
    policyId: 'pol',
    memoryApplied: 1,
    skillApplied: 1,
    acceptedOps: 2,
    rejectedOps: 1,
    stagedOps: null,
    skippedUnread: 0,
    executionFailures: 0,
    executionError: null,
    evidenceQuotes: 3,
    estimatedInputChars: 100,
    evidenceClassReports: null,
    at: BASE,
    outcome: 'recorded',
    source: 'legacy',
    ...overrides,
  }
}

async function seedLegacy(f: F, records: Array<Record<string, unknown>>): Promise<void> {
  let index = 0
  for (const record of records) {
    index += 1
    await f.home.state({
      kind: 'meta.set',
      actor: SYSTEM,
      meta: [{ key: `replay.legacy.${String(index)}`, value: String(record.planId ?? index) }],
      events: [{ type: 'legacy.record', payload: { legacyType: 'activity-item', ...record } }],
    })
  }
}

async function seedEvent(f: F, event: { type: EventDraft['type']; payload: Record<string, unknown> }): Promise<void> {
  await f.home.state({
    kind: 'meta.set',
    actor: SYSTEM,
    meta: [{ key: `replay.event.${event.type}.${Date.now()}.${Math.random().toString(16).slice(2)}`, value: '1' }],
    events: [event],
  })
}

function planFor(
  f: F,
  writes: Array<{ path: string; text: string }>,
  opts: { events?: EventDraft[]; actor?: Actor; kind?: string } = {},
): TxPlan {
  const ops = writes.map(({ path, text }) => {
    const pathKind = path.startsWith('memory/') ? 'memory' : 'skill'
    const hash = sha256Hex(text)
    const expectedBefore = f.home.read((r) => {
      const row = r.getPath(path)
      return row !== null && !row.deleted ? row.contentHash : null
    })
    return { op: 'write' as const, path, pathKind, content: { kind: pathKind === 'memory' ? 'memory' : 'skill', hash, text }, expectedBefore }
  })
  return validatePlanShape({
    kind: opts.kind ?? 'test',
    actor: opts.actor ?? MODEL,
    title: 'replay test',
    rationale: 'replay test',
    baseRevision: f.home.revision(),
    inputs: [],
    ops,
    events: opts.events ?? [],
    preview: { files: [] },
    policy: { requiresApproval: false },
  })
}

const skillMd = (name: string): string => `---\nname: ${name}\ndescription: "skill ${name}"\n---\n\n# ${name}\n`

test('weights/maxPlans clamps and scorePlan follow old clampedNumber semantics', () => {
  assert.deepEqual(clampReplayWeights(undefined), { accepted: 10, rejectedPenalty: 15, evidence: 2, cost: 0.001 })
  assert.deepEqual(clampReplayWeights({}), DEFAULT_WEIGHTS)
  // Out-of-range / non-finite / zero multiplier → that field's default; cost 0 is legal (no cost penalty).
  assert.deepEqual(clampReplayWeights({ accepted: 0, rejectedPenalty: -1, evidence: Number.NaN, cost: 0 }), {
    accepted: 10,
    rejectedPenalty: 15,
    evidence: 2,
    cost: 0,
  })
  assert.deepEqual(clampReplayWeights({ accepted: Infinity, rejectedPenalty: 3, evidence: 4, cost: 0.5 }), {
    accepted: 10,
    rejectedPenalty: 3,
    evidence: 4,
    cost: 0.5,
  })
  // Per-field fallback object.
  assert.deepEqual(clampReplayWeights({ accepted: 0 }, { accepted: 7, rejectedPenalty: 8, evidence: 9, cost: 0.1 }), {
    accepted: 7,
    rejectedPenalty: 8,
    evidence: 9,
    cost: 0.1,
  })

  assert.equal(DEFAULT_MAX_PLANS, 50)
  assert.equal(clampMaxPlans(undefined), 50)
  assert.equal(clampMaxPlans(3), 3)
  assert.equal(clampMaxPlans(2.5), 2.5)
  for (const bad of [0, -2, Number.NaN, Infinity, '30', null]) assert.equal(clampMaxPlans(bad), 50, String(bad))

  // 2 accepted, 1 rejected, 3 evidence quotes, 100 input chars: 20 - 15 + 6 - 0.1 = 10.9.
  assert.equal(scorePlan(planOf()), 10.9)
  // Null dimensions contribute 0: 2 accepted only.
  assert.equal(scorePlan(planOf({ rejectedOps: null, evidenceQuotes: null, estimatedInputChars: null })), 20)
  assert.equal(scorePlan(planOf({ rejectedOps: null, evidenceQuotes: 0, estimatedInputChars: 0 }), { accepted: 5, rejectedPenalty: 9, evidence: 3, cost: 2 }), 10)
  // cost 0 removes the input-cost term.
  assert.equal(scorePlan(planOf({ estimatedInputChars: 100_000 }), { ...DEFAULT_WEIGHTS, cost: 0 }), 11)
})

test('comparePlans: empty/single/multi report semantics (old RPL-01, no-single-margin, null dimensions)', () => {
  const empty = comparePlans([])
  assert.deepEqual(empty, {
    winner: null,
    margin: null,
    plans: [],
    report: '没有可比较的计划。',
    available: true,
    activityDisabled: false,
    sourceCorrupt: false,
  })
  // Single plan: winner=policyId, margin=null and the explicit no-comparison note (old RPL-01 test).
  const only = planOf({ policyId: 'only', acceptedOps: 1, rejectedOps: 0, evidenceQuotes: 0, estimatedInputChars: 0 })
  const single = comparePlans([only])
  assert.equal(single.winner, 'only')
  assert.equal(single.margin, null)
  assert.equal(single.report, 'only: 10.0 (1 accepted, 0 rejected)\n(single plan recorded — margin is not a comparison)')
  assert.deepEqual(single.plans, [only])

  // Multi: sorted by score, margin = winner - runner-up, report lines carry every recorded dimension.
  const a = planOf({ planId: 'a', policyId: 'A', acceptedOps: 1, rejectedOps: 1, evidenceQuotes: 0, estimatedInputChars: 0 }) // -5
  const b = planOf({ planId: 'b', policyId: 'B', acceptedOps: 2, rejectedOps: 0, evidenceQuotes: 0, estimatedInputChars: 0 }) // 20
  const c = planOf({
    planId: 'c',
    policyId: 'C',
    acceptedOps: 0,
    rejectedOps: null,
    stagedOps: 2,
    skippedUnread: 1,
    executionFailures: 1,
    executionError: 'boom',
    evidenceQuotes: 0,
    estimatedInputChars: 0,
    outcome: 'rejected',
  }) // 0
  const multi = comparePlans([a, b, c])
  assert.equal(multi.winner, 'B')
  assert.equal(multi.margin, 20)
  // Plans keep their original order; the report is in score order.
  assert.deepEqual(multi.plans, [a, b, c])
  assert.equal(
    multi.report,
    [
      'B: 20.0 (2 accepted, 0 rejected)',
      'C: 0.0 (0 accepted, rejected unknown, 2 staged, 1 op(s) skipped (skill not read this session), 1 failed: boom, outcome rejected)',
      'A: -5.0 (1 accepted, 1 rejected)',
    ].join('\n'),
  )
  // Ties keep input order (stable sort) and a zero margin is a real comparison.
  const tie = comparePlans([planOf({ planId: 't1', policyId: 'first' }), planOf({ planId: 't2', policyId: 'second' })])
  assert.equal(tie.winner, 'first')
  assert.equal(tie.margin, 0)
  // Caller-supplied weights score the comparison.
  assert.equal(comparePlans([a, b], { accepted: 1, rejectedPenalty: 0, evidence: 0, cost: 0 }).winner, 'B')
})

test('legacy activity mapping: old planFromRecord rules, validation, recorded-activity payload contract', () => {
  // Full record: policyId from the non-empty fingerprint; every dimension passed through.
  const full = normalizeLegacyActivity(legacyRecord({ stagedOps: 1, skippedUnread: 2, executionFailures: 1, executionError: 'exec', evidenceQuotes: 4, estimatedInputChars: 120, evidenceClassReports: 3 }))
  assert.ok(full !== null)
  const plan = planFromLegacyActivity(full!)
  assert.deepEqual(plan, {
    planId: 'legacy-plan',
    sessionId: 'sess-legacy',
    policyId: 'pol-legacy',
    memoryApplied: 1,
    skillApplied: 2,
    acceptedOps: 3,
    rejectedOps: 0,
    stagedOps: 1,
    skippedUnread: 2,
    executionFailures: 1,
    executionError: 'exec',
    evidenceQuotes: 4,
    estimatedInputChars: 120,
    evidenceClassReports: 3,
    at: BASE,
    outcome: 'recorded',
    source: 'legacy',
  })
  // Missing optional fields: old heuristics kept (evidenceQuotes ?? acceptedOps, chars/skips/failures ?? 0),
  // absent stagedOps/executionError/evidenceClassReports are explicit null; empty fingerprint falls back to planId.
  const sparse = planFromLegacyActivity(normalizeLegacyActivity(legacyRecord({ policyFingerprint: '' }))!)
  assert.equal(sparse.policyId, 'legacy-plan')
  assert.equal(sparse.stagedOps, null)
  assert.equal(sparse.executionError, null)
  assert.equal(sparse.evidenceQuotes, 3)
  assert.equal(sparse.estimatedInputChars, 0)
  assert.equal(sparse.skippedUnread, 0)
  assert.equal(sparse.executionFailures, 0)
  assert.equal(sparse.evidenceClassReports, null)
  // Unknown payload keys (legacyType, future fields) do not leak into the plan; the legacyType wrapper is ignored.
  const withWrapper = normalizeLegacyActivity({ legacyType: 'activity-item', ...legacyRecord({ future_field: true }) })
  assert.ok(withWrapper !== null)
  assert.equal((withWrapper as unknown as Record<string, unknown>).future_field, undefined)
  assert.equal((planFromLegacyActivity(withWrapper!) as unknown as Record<string, unknown>).future_field, undefined)

  // Malformed rows are rejected exactly where the old activity reader dropped them.
  const badPayloads: unknown[] = [
    null,
    [],
    'x',
    legacyRecord({ planId: 5 }),
    legacyRecord({ sessionId: undefined }),
    legacyRecord({ memoryApplied: -1 }),
    legacyRecord({ skillApplied: '2' }),
    legacyRecord({ rejectedOps: Number.NaN }),
    legacyRecord({ at: '2026-01-01' }),
    legacyRecord({ at: Infinity }),
    legacyRecord({ stagedOps: -1 }),
    legacyRecord({ skippedUnread: -1.5 }),
    legacyRecord({ executionFailures: '1' }),
    legacyRecord({ evidenceQuotes: -2 }),
    legacyRecord({ estimatedInputChars: Number.POSITIVE_INFINITY }),
    legacyRecord({ evidenceClassReports: '3' }),
    legacyRecord({ policyFingerprint: 7 }),
    legacyRecord({ executionError: 7 }),
  ]
  for (const bad of badPayloads) assert.equal(normalizeLegacyActivity(bad), null, JSON.stringify(bad))
  // Optional fields may be absent or undefined without failing validation.
  const absentOptionals = legacyRecord()
  delete absentOptionals.stagedOps
  assert.ok(normalizeLegacyActivity(absentOptionals) !== null)
  // Old `isCount` is "finite and >= 0": fractional counters were valid; only negative/non-finite fail.
  assert.equal(normalizeLegacyActivity(legacyRecord({ skippedUnread: 1.5, estimatedInputChars: 2.5 }))?.skippedUnread, 1.5)

  // Recorded-activity contract: numeric counts must be finite ≥ 0, strings must be strings; invalid dropped.
  const recorded = readRecordedActivity({
    activity: {
      planId: 'plan-9',
      policyFingerprint: 'polX',
      sessionId: 'sess-9',
      memoryApplied: 1,
      skillApplied: 2,
      rejectedOps: 0,
      stagedOps: 0,
      skippedUnread: 0,
      executionFailures: 0,
      executionError: '',
      evidenceQuotes: 4,
      estimatedInputChars: 50,
      evidenceClassReports: 2,
      at: 1700000050000,
      junk: 'ignored',
    },
  })
  assert.deepEqual(recorded, {
    planId: 'plan-9',
    sessionId: 'sess-9',
    policyFingerprint: 'polX',
    executionError: '',
    memoryApplied: 1,
    skillApplied: 2,
    rejectedOps: 0,
    stagedOps: 0,
    skippedUnread: 0,
    executionFailures: 0,
    evidenceQuotes: 4,
    estimatedInputChars: 50,
    evidenceClassReports: 2,
    at: 1700000050000,
  })
  assert.equal(readRecordedActivity({}), null)
  assert.equal(readRecordedActivity({ activity: 'x' }), null)
  assert.equal(readRecordedActivity({ activity: { memoryApplied: -1, skillApplied: '2', evidenceQuotes: Number.NaN, planId: 3 } }), null)
  assert.deepEqual(readRecordedActivity({ activity: { evidenceQuotes: 0, planId: 'p' } }), { planId: 'p', evidenceQuotes: 0 })
})

test('ReplayService rebuild: proposals (applied/rejected/cancelled/stale), recorded tx plans, failed runs, recorded activity', async () => {
  const f = await makeFixture()
  try {
    const svc = new ReplayService(f.host)
    assert.equal(svc.enabled, true)
    assert.equal(svc.activityEnabled, true)
    assert.equal(svc.maxPlans, 50)
    assert.deepEqual(svc.weights, DEFAULT_WEIGHTS)
    assert.deepEqual(svc.rebuild(), [])
    assert.deepEqual(svc.replay().plans, [])

    // 1. Auto-applied content tx (no proposal) with skill.changed -> counts from tx ops.
    const autoPlan = planFor(f, [{ path: 'skills/demo/SKILL.md', text: skillMd('demo') }], {
      events: [{ type: 'skill.changed', payload: { action: 'created', skillId: 'demo', path: 'skills/demo/SKILL.md' } }],
    })
    const autoReceipt = await f.home.apply(autoPlan)
    // 2. One tx touching memory AND skill -> memoryApplied 1, skillApplied 1.
    const bothPlan = planFor(
      f,
      [
        { path: 'memory/MEMORY.md', text: 'fact one\n' },
        { path: 'skills/demo/SKILL.md', text: skillMd('demo') + '\nmore\n' },
      ],
      {
        events: [
          { type: 'memory.changed', payload: { action: 'updated', path: 'memory/MEMORY.md' } },
          { type: 'skill.changed', payload: { action: 'updated', skillId: 'demo', path: 'skills/demo/SKILL.md' } },
        ],
      },
    )
    const bothReceipt = await f.home.apply(bothPlan)

    let plans = svc.rebuild()
    assert.equal(plans.length, 0)
    assert.equal(plans.some((plan) => plan.planId === autoReceipt.txId || plan.planId === bothReceipt.txId), false)

    // 3. Applied proposal: terminal proposal row -> one plan from the applied tx; the tx is not double-counted.
    const appliedPlan = planFor(f, [{ path: 'skills/applied/SKILL.md', text: skillMd('applied') }], {
      events: [{ type: 'skill.changed', payload: { action: 'created', skillId: 'applied', path: 'skills/applied/SKILL.md' } }],
    })
    const appliedPending = await f.home.propose(appliedPlan)
    assert.equal(appliedPending.status, 'pending')
    assert.equal(svc.rebuild().length, 0) // pending proposals are not plan outcomes
    const appliedDecided = await f.home.decide(appliedPending.proposalId, 'approve', USER)
    assert.equal(appliedDecided.status, 'applied')
    assert.ok(appliedDecided.appliedTx !== null)
    plans = svc.rebuild()
    assert.equal(plans.length, 1)
    const applied = plans.find((plan) => plan.planId === appliedPending.proposalId)
    assert.ok(applied !== undefined)
    assert.equal(applied.source, 'proposal')
    assert.equal(applied.outcome, 'applied')
    assert.equal(applied.policyId, appliedPending.proposalId)
    assert.equal(applied.sessionId, 'session-1') // createdBy was the session actor, not the approving user
    assert.equal(applied.memoryApplied, 0)
    assert.equal(applied.skillApplied, 1)
    assert.equal(applied.acceptedOps, 1)
    assert.equal(applied.rejectedOps, 0)
    assert.equal(applied.at, f.home.read((r) => r.getTx(appliedDecided.appliedTx!)?.at ?? 0))

    // 4. Rejected proposal: nothing applied, counts 0, rejectedOps null (op count is cleared by the kernel).
    const rejectedPending = await f.home.propose(planFor(f, [{ path: 'memory/MEMORY.md', text: 'fact two\n' }], { events: [{ type: 'memory.changed', payload: { action: 'updated', path: 'memory/MEMORY.md' } }] }))
    const rejectedDecided = await f.home.decide(rejectedPending.proposalId, 'reject', USER)
    assert.equal(rejectedDecided.status, 'rejected')
    // 5. Cancelled proposal.
    const cancelledPending = await f.home.propose(planFor(f, [{ path: 'memory/MEMORY.md', text: 'fact three\n' }], { events: [] }))
    const cancelledDecided = await f.home.decide(cancelledPending.proposalId, 'cancel', USER)
    assert.equal(cancelledDecided.status, 'cancelled')
    // 6. Stale proposal: a competing write changes the path before approval.
    const stalePending = await f.home.propose(planFor(f, [{ path: 'skills/race/SKILL.md', text: skillMd('race') }], { events: [{ type: 'skill.changed', payload: { action: 'created', skillId: 'race' } }] }))
    await f.home.apply(planFor(f, [{ path: 'skills/race/SKILL.md', text: skillMd('race') + '\ncompetitor\n' }], { actor: USER, events: [{ type: 'skill.changed', payload: { action: 'created', skillId: 'race' } }] }))
    await assert.rejects(f.home.decide(stalePending.proposalId, 'approve', USER), (error: { code?: string }) => error.code === 'PROPOSAL_STALE')
    plans = svc.rebuild()
    const rejected = plans.find((plan) => plan.planId === rejectedPending.proposalId)
    assert.ok(rejected !== undefined)
    assert.equal(rejected.source, 'proposal')
    assert.equal(rejected.outcome, 'rejected')
    assert.equal(rejected.memoryApplied, 0)
    assert.equal(rejected.skillApplied, 0)
    assert.equal(rejected.acceptedOps, 0)
    assert.equal(rejected.rejectedOps, null)
    assert.equal(rejected.evidenceQuotes, null)
    assert.equal(rejected.stagedOps, null)
    assert.equal(rejected.sessionId, 'session-1')
    assert.equal(rejected.at, rejectedDecided.decidedAt)
    const cancelled = plans.find((plan) => plan.planId === cancelledPending.proposalId)
    assert.equal(cancelled?.outcome, 'cancelled')
    assert.equal(cancelled?.rejectedOps, null)
    const stale = plans.find((plan) => plan.planId === stalePending.proposalId)
    assert.equal(stale?.outcome, 'stale')
    assert.equal(stale?.rejectedOps, null)
    // A direct auto tx without recorded activity is not a plan; the stale proposal contributes no accepted op.
    assert.equal(plans.some((plan) => plan.source === 'tx'), false)

    // 7. Failed runs attach the execution dimension by proposalId / txId.
    await seedEvent(f, { type: 'run.finished', payload: { status: 'failed', proposalId: rejectedPending.proposalId, error: 'boom' } })
    const interruptedPending = await f.home.propose(planFor(f, [{ path: 'memory/MEMORY.md', text: 'fact four\n' }], { events: [] }))
    await f.home.decide(interruptedPending.proposalId, 'cancel', USER)
    await seedEvent(f, { type: 'run.finished', payload: { status: 'interrupted', proposalId: interruptedPending.proposalId } })
    await seedEvent(f, { type: 'run.finished', payload: { status: 'failed', txId: autoReceipt.txId, error: 'exec failed' } })
    plans = svc.rebuild()
    const failedRejected = plans.find((plan) => plan.planId === rejectedPending.proposalId)
    assert.equal(failedRejected?.executionFailures, 1)
    assert.equal(failedRejected?.executionError, 'boom')
    const interrupted = plans.find((plan) => plan.planId === interruptedPending.proposalId)
    assert.equal(interrupted?.executionFailures, 1)
    assert.equal(interrupted?.executionError, 'run interrupted')
    assert.equal(plans.find((plan) => plan.planId === autoReceipt.txId), undefined)
    // A succeeded run.finished or an unmatched proposalId never fabricates a failure.
    await seedEvent(f, { type: 'run.finished', payload: { status: 'succeeded', proposalId: appliedPending.proposalId } })
    await seedEvent(f, { type: 'run.finished', payload: { status: 'failed', proposalId: 'proposal-does-not-exist', error: 'nope' } })
    plans = svc.rebuild()
    assert.equal(plans.find((plan) => plan.planId === appliedPending.proposalId)?.executionFailures, 0)
    assert.equal(plans.find((plan) => plan.planId === appliedPending.proposalId)?.executionError, null)

    // 8. Recorded-activity input contract: dimensions recorded by G3 on an applied event win over derived ones.
    const recordedPlan = planFor(f, [{ path: 'skills/rec/SKILL.md', text: skillMd('rec') }], {
      events: [
        {
          type: 'skill.changed',
          payload: {
            action: 'created',
            skillId: 'rec',
            activity: {
              planId: 'plan-9',
              policyFingerprint: 'polX',
              sessionId: 'sess-9',
              memoryApplied: 0,
              skillApplied: 3,
              rejectedOps: 2,
              stagedOps: 1,
              skippedUnread: 1,
              executionFailures: 0,
              executionError: '',
              evidenceQuotes: 4,
              estimatedInputChars: 50,
              evidenceClassReports: 2,
              at: 1700000050000,
            },
          },
        },
      ],
    })
    const recordedReceipt = await f.home.apply(recordedPlan)
    const withRecorded = svc.rebuild().find((plan) => plan.planId === 'plan-9')
    assert.ok(withRecorded !== undefined)
    assert.deepEqual(withRecorded, {
      planId: 'plan-9',
      sessionId: 'sess-9',
      policyId: 'polX',
      memoryApplied: 0,
      skillApplied: 3,
      acceptedOps: 3,
      rejectedOps: 2,
      stagedOps: 1,
      skippedUnread: 1,
      executionFailures: 0,
      executionError: '',
      evidenceQuotes: 4,
      estimatedInputChars: 50,
      evidenceClassReports: 2,
      at: 1700000050000,
      outcome: 'applied',
      source: 'tx',
    })
    // The recorded tx is not double-counted under its txId either.
    assert.equal(svc.rebuild().filter((plan) => plan.source === 'tx' && plan.planId === recordedReceipt.txId).length, 0)

    // Recorded dimensions on an applied proposal (attached to a plan event) are honored too.
    const recordedProposal = planFor(f, [{ path: 'skills/recprop/SKILL.md', text: skillMd('recprop') }], {
      events: [
        {
          type: 'skill.changed',
          payload: {
            action: 'created',
            skillId: 'recprop',
            activity: { planId: 'prop-plan', policyFingerprint: 'polProp', rejectedOps: 1, stagedOps: 2, evidenceQuotes: 5, estimatedInputChars: 20, evidenceClassReports: 1 },
          },
        },
      ],
    })
    const recordedProposalPending = await f.home.propose(recordedProposal)
    const recordedProposalDecided = await f.home.decide(recordedProposalPending.proposalId, 'approve', USER)
    const fromRecordedProposal = svc.rebuild().find((plan) => plan.planId === 'prop-plan')
    assert.ok(fromRecordedProposal !== undefined)
    assert.equal(fromRecordedProposal.source, 'proposal')
    assert.equal(fromRecordedProposal.outcome, 'applied')
    assert.equal(fromRecordedProposal.policyId, 'polProp')
    assert.equal(fromRecordedProposal.sessionId, 'session-1')
    assert.equal(fromRecordedProposal.skillApplied, 1)
    assert.equal(fromRecordedProposal.rejectedOps, 1)
    assert.equal(fromRecordedProposal.stagedOps, 2)
    assert.equal(fromRecordedProposal.evidenceQuotes, 5)
    assert.equal(fromRecordedProposal.estimatedInputChars, 20)
    assert.equal(fromRecordedProposal.evidenceClassReports, 1)
    assert.equal(fromRecordedProposal.at, f.home.read((r) => r.getTx(recordedProposalDecided.appliedTx!)?.at ?? 0))

    // End-to-end replay: every recorded plan participates; null dimensions never poison a score.
    const result = svc.replay()
    assert.equal(result.available, true)
    assert.equal(result.activityDisabled, false)
    assert.equal(result.sourceCorrupt, false)
    assert.equal(result.plans.length, svc.rebuild().length)
    for (const plan of result.plans) assert.equal(Number.isFinite(scorePlan(plan, svc.weights)), true)
    assert.equal(result.report.includes('rejected unknown'), true)
    assert.equal(result.report.includes('1 failed: boom'), true)
  } finally {
    await f.close()
  }
})

test('ReplayService legacy items, mixed ordering, maxPlans window, and malformed-source qualification', async () => {
  const f = await makeFixture({ config: { 'review.analyzers.replay.maxPlans': 3 } })
  try {
    const svc = new ReplayService(f.host)
    assert.equal(svc.maxPlans, 3)
    // Five legacy activity items at increasing `at`; malformed and non-activity legacy records are dropped/ignored.
    await seedLegacy(f, [
      legacyRecord({ planId: 'p0', policyFingerprint: 'pol0', memoryApplied: 1, skillApplied: 0, rejectedOps: 0, evidenceQuotes: 2, at: BASE + 0 }),
      legacyRecord({ planId: 'p1', policyFingerprint: 'pol1', memoryApplied: 2, skillApplied: 0, rejectedOps: 0, evidenceQuotes: 0, at: BASE + 1 }),
      legacyRecord({ planId: 'p2', policyFingerprint: 'pol2', memoryApplied: 0, skillApplied: 1, rejectedOps: 0, evidenceQuotes: 0, at: BASE + 2 }),
      legacyRecord({ planId: 'p3', policyFingerprint: 'pol3', memoryApplied: 1, skillApplied: 1, rejectedOps: 1, evidenceQuotes: 0, at: BASE + 3 }),
      legacyRecord({ planId: 'p4', policyFingerprint: 'pol4', memoryApplied: 1, skillApplied: 0, rejectedOps: 0, evidenceQuotes: 3, at: BASE + 4 }),
    ])
    // Non-activity legacy records are ignored (not malformed activity items).
    await f.home.state({
      kind: 'meta.set',
      actor: SYSTEM,
      meta: [{ key: 'replay.nonactivity', value: '1' }],
      events: [{ type: 'legacy.record', payload: { legacyType: 'mutation', junk: true } }],
    })
    // A malformed activity item is dropped; because valid legacy items exist this is not sourceCorrupt.
    await f.home.state({
      kind: 'meta.set',
      actor: SYSTEM,
      meta: [{ key: 'replay.malformed', value: '1' }],
      events: [{ type: 'legacy.record', payload: { legacyType: 'activity-item', planId: 'bad' } }],
    })
    const plans = svc.rebuild()
    // Window keeps the newest maxPlans (3), oldest first.
    assert.deepEqual(plans.map((plan) => plan.planId), ['p2', 'p3', 'p4'])
    const p4 = plans.find((plan) => plan.planId === 'p4')
    assert.equal(p4?.policyId, 'pol4')
    assert.equal(p4?.evidenceQuotes, 3)
    assert.equal(p4?.outcome, 'recorded')
    assert.equal(p4?.source, 'legacy')
    assert.equal(p4?.stagedOps, null)
    assert.equal(p4?.executionError, null)
    assert.equal(p4?.evidenceClassReports, null)

    const result = svc.replay()
    assert.equal(result.sourceCorrupt, false)
    assert.equal(result.plans.length, 3)
    // p2: accepted 1 -> 10, evidence 0; p3: 2 accepted - 1 rejected = 20-15=5; p4: 10 + 3*2 = 16 -> winner pol4, margin 6.
    assert.equal(result.winner, 'pol4')
    assert.equal(result.margin, 6)
    assert.ok(result.report.startsWith('pol4: 16.0 (1 accepted, 0 rejected)\n'))
    assert.ok(result.report.includes('pol2: 10.0 (1 accepted, 0 rejected)'))
    assert.ok(result.report.includes('pol3: 5.0 (2 accepted, 1 rejected)'))

    // Weights: a caller-supplied weight object is clamped against the service's weights (old compare C-11).
    const defaultScore = svc.replay().margin
    assert.equal(defaultScore, 6)
    assert.equal(svc.replay({ accepted: 0 }).margin, 6) // accepted 0 -> fallback to the service weight (10)
    const custom = svc.replay({ accepted: 7 })
    assert.equal(custom.winner, 'pol4')
    // accepted 7: p4 = 1*7 + 3*2 = 13, p2 = 1*7 = 7, p3 = 2*7 - 1*15 = -1 -> winner pol4, margin 6.
    assert.equal(custom.report.startsWith('pol4: 13.0 (1 accepted, 0 rejected)'), true)
    assert.equal(custom.margin, 6)
  } finally {
    await f.close()
  }
})

test('ReplayService switches and failure qualification: disabled, activity off, invalid config, unreadable source, corrupt legacy source', async () => {
  // Invalid config: maxPlans 0 and weights.accepted 0 fall back to defaults with one warn each.
  const f = await makeFixture({ config: { 'review.analyzers.replay.maxPlans': 0, 'review.analyzers.replay.weights': { accepted: 0, rejectedPenalty: 15, evidence: 2, cost: 0 } } })
  try {
    const svc = new ReplayService(f.host)
    assert.equal(svc.maxPlans, 50)
    assert.deepEqual(svc.weights, { accepted: 10, rejectedPenalty: 15, evidence: 2, cost: 0 })
    const warnings = f.diagnostics.snapshot().filter((entry) => entry.area === 'replay' && entry.code === 'config-clamped')
    assert.equal(warnings.some((entry) => (entry.detail ?? '').includes('maxPlans=0')), true)
    assert.equal(warnings.some((entry) => (entry.detail ?? '').includes('accepted')), true)
    assert.equal(warnings.some((entry) => (entry.detail ?? '').includes('cost')), false)
    // Constructor overrides (rows/G4): maxPlans + partial weights; invalid explicit maxPlans warns too.
    const explicit = new ReplayService(f.host, { maxPlans: 2, weights: { accepted: 5 }, warn: () => {} })
    assert.equal(explicit.maxPlans, 2)
    assert.deepEqual(explicit.weights, { accepted: 5, rejectedPenalty: 15, evidence: 2, cost: 0.001 })
    // cost: 0 is legal (no cost penalty), never warned.
    const zeroCost = new ReplayService(f.host, { weights: { accepted: 10, rejectedPenalty: 15, evidence: 2, cost: 0 }, warn: () => {} })
    assert.equal(zeroCost.weights.cost, 0)

    // Seed one applied proposal plan so every enabled/disabled mode has history to (not) show.
    const receiptPending = await f.home.propose(planFor(f, [{ path: 'skills/demo/SKILL.md', text: skillMd('demo') }], { events: [{ type: 'skill.changed', payload: { action: 'created', skillId: 'demo' } }] }))
    const receipt = await f.home.decide(receiptPending.proposalId, 'approve', USER)
    assert.equal(svc.rebuild().length, 1)

    // replay.enabled=false: no comparison; G4 maps `available:false` to the old E-303 behavior.
    const replayOff = new ReplayService(f.host, { enabled: false })
    assert.equal(replayOff.enabled, false)
    assert.deepEqual(replayOff.rebuild(), [])
    const off = replayOff.replay()
    assert.equal(off.available, false)
    assert.equal(off.winner, null)
    assert.equal(off.margin, null)
    assert.deepEqual(off.plans, [])
    assert.equal(off.report, '')
    assert.equal(off.activityDisabled, false)
    assert.equal(off.sourceCorrupt, false)
    f.config['review.analyzers.replay.enabled'] = false
    assert.equal(new ReplayService(f.host).enabled, false)
    f.config['review.analyzers.replay.enabled'] = true

    // review.activity.enabled=false: no history rebuilt, /evolution replay still answers (independent switch).
    const activityOff = new ReplayService(f.host, { activityEnabled: false })
    assert.equal(activityOff.activityEnabled, false)
    assert.deepEqual(activityOff.rebuild(), [])
    const noHistory = activityOff.replay()
    assert.equal(noHistory.available, true)
    assert.equal(noHistory.activityDisabled, true)
    assert.equal(noHistory.winner, null)
    assert.equal(noHistory.margin, null)
    assert.deepEqual(noHistory.plans, [])
    assert.equal(noHistory.report, '没有可比较的计划。')
    assert.equal(noHistory.sourceCorrupt, false)
    // Independent: replay off keeps activity flag as configured; activity off with replay off is unavailable.
    assert.equal(new ReplayService(f.host, { enabled: false, activityEnabled: false }).replay().available, false)
    f.config['review.activity.enabled'] = false
    assert.equal(new ReplayService(f.host).activityEnabled, false)
    f.config['review.activity.enabled'] = true

    // Malformed legacy only (no valid legacy activity item) -> qualified as corrupt, never "nothing recorded".
    await f.home.state({
      kind: 'meta.set',
      actor: SYSTEM,
      meta: [{ key: 'replay.malformed.only', value: '1' }],
      events: [{ type: 'legacy.record', payload: { legacyType: 'activity-item', planId: 'broken' } }],
    })
    // A rebuilt tx plan still exists; the corrupt qualification travels with the report.
    const corrupt = svc.replay()
    assert.equal(corrupt.sourceCorrupt, true)
    assert.equal(corrupt.available, true)
    assert.ok(corrupt.report.startsWith('The activity source could not be read as activity records'))
    assert.ok(corrupt.report.includes('NOT the recorded history'))
    assert.ok(corrupt.report.includes('没有可比较的计划。') === false)
    assert.equal(corrupt.plans.length, 1)
    // A valid legacy item clears the qualification (the source is readable again).
    await seedLegacy(f, [legacyRecord({ planId: 'valid-1', policyFingerprint: 'pol-valid', at: BASE + 10 })])
    const recovered = svc.replay()
    assert.equal(recovered.sourceCorrupt, false)
    assert.equal(recovered.plans.length, 2)
    assert.equal(recovered.winner, 'pol-valid')

    // Unreadable source: a read failure is reported, plans are empty, nothing is fabricated.
    assert.equal((receipt.appliedTx ?? '').length > 0, true)
    await f.home.close()
    const failed = svc.replay()
    assert.equal(failed.available, true)
    assert.equal(failed.activityDisabled, false)
    assert.equal(failed.sourceCorrupt, false)
    assert.equal(typeof failed.sourceReadFailure, 'string')
    assert.equal(failed.winner, null)
    assert.equal(failed.margin, null)
    assert.deepEqual(failed.plans, [])
    assert.ok(failed.report.includes('The activity source read FAILED'))
    assert.ok(failed.report.includes('NOT "nothing was recorded"'))
    assert.ok(failed.report.includes('没有可比较的计划。'))
    assert.throws(() => svc.rebuild())
  } finally {
    await f.close()
  }
})

test('ReplayService reads migrated legacy.record payloads with category activity.item (S4-02)', async () => {
  const f = await makeFixture()
  try {
    await f.home.state({
      kind: 'meta.set',
      actor: SYSTEM,
      meta: [{ key: 'replay.migrated', value: '1' }],
      events: [{ type: 'legacy.record', payload: { category: 'activity.item', ...legacyRecord({ planId: 'migrated-1', policyFingerprint: 'pol-m', memoryApplied: 1, skillApplied: 0, rejectedOps: 0, at: BASE + 10 }) } }],
    })
    const plans = new ReplayService(f.host).rebuild()
    assert.equal(plans.length, 1)
    assert.equal(plans[0]?.planId, 'migrated-1')
    assert.equal(plans[0]?.policyId, 'pol-m')
    assert.equal(plans[0]?.source, 'legacy')
    assert.equal(plans[0]?.outcome, 'recorded')
  } finally {
    await f.close()
  }
})

