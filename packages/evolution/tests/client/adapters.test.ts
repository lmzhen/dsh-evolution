/**
 * Tolerant adapters against the G3 rows' real payload shapes: review (`enabled/mode/lastRun/
 * findings/quality/warnings` + `{feedback}`), curator (`status` + suppressed `{names}` and the
 * `curator.run` ack), maintenance (wrapped report, `facts.health`, reachability readings),
 * health (`skillHealth.rows` + richer `facts.health`), and merge (MergeRow/expired placeholder).
 * A missing field stays unknown; an empty payload never becomes a fabricated "healthy" result.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import type {
  CuratorViewData, HealthRowsData, MaintenanceViewData, MergeRow, MergeViewData, ReviewViewData,
} from '../../src/shared/contract.ts'
import { normalizeCurator, normalizeCuratorRun, normalizeMaintenance, normalizeReview } from '../../src/client/adapters.ts'
import { mergeRowView, normalizeHealth, normalizeMergeView, normalizeSignals, PROBE_SIGNALS } from '../../src/client/adapters-pages.ts'

const reviewData: ReviewViewData = {
  feedback: [{ target: 'skill:demo', positive: 3, negative: 1, score: 0.5, warn: false, note: 'steady' }],
  view: {
    enabled: true,
    mode: 'aux',
    settings: {
      reviewEnabled: true, reviewMode: 'aux', reviewMemoryInterval: 10, reviewSkillInterval: 10, reviewTimeoutMs: 300_000,
      reviewMaxRounds: 12, reviewMaxToolCalls: 50, skillReviewTrigger: 'cadence', skillReviewCompletionMinToolCalls: 20,
      reviewWakeInject: false, reviewNotice: 'errors', substantiveMinToolCalls: 3, substantiveMinUserChars: 200, substantiveMinAgentChars: 500,
    },
    state: { sessions: [], count: 0, persisted: true },
    lastRun: { runId: 'run1', status: 'succeeded', at: 1_700_000_000_000 },
    findings: [
      { area: 'threat', level: 'error', code: 'secret', skillId: 'demo', detail: 'looks like a key' },
      { area: 'quality', level: 'warn', code: 'quality-low', skillId: 'demo', detail: 'score 0.2' },
    ],
    quality: [{ skillId: 'demo', score: 0.2, warn: true }],
    warnings: ['one warning'],
    generatedAt: 1_700_000_005_000,
  },
}

test('adapters: review keeps findings, feedback, quality, warnings and the enabled/lastAt state', () => {
  const view = normalizeReview(reviewData)
  assert.equal(view.state?.enabled, true)
  assert.equal(view.state?.running, undefined)
  assert.equal(view.state?.lastAt, 1_700_000_000_000)
  assert.equal(view.findings.length, 2)
  assert.equal(view.findings[0]!.area, 'threat')
  assert.equal(view.findings[0]!.level, 'error')
  assert.equal(view.findings[0]!.skill, 'demo')
  assert.equal(view.findings[0]!.detail, 'looks like a key')
  assert.equal(view.quality.length, 1)
  assert.equal(view.quality[0]!.skill, 'demo')
  assert.equal(view.feedback.length, 1)
  assert.deepEqual(view.warnings, ['one warning'])
  assert.equal(view.generatedAt, 1_700_000_005_000)
})

test('adapters: review uses authoritative findings only; quality scores never synthesize findings', () => {
  const derived = normalizeReview({ feedback: [], view: { ...reviewData.view, findings: [], quality: [{ skillId: 'demo', score: 0.22, warn: true }, { skillId: 'ok', score: 0.9, warn: false }], warnings: [] } })
  assert.equal(derived.findings.length, 0)
  assert.equal(derived.quality.length, 0)
  assert.deepEqual(derived.feedback, [])
  assert.equal(derived.state?.enabled, true)
})

test('adapters: review marks a running lastRun from authoritative fields', () => {
  const view = normalizeReview({ feedback: [], view: { ...reviewData.view, enabled: false, lastRun: { status: 'running', at: 123 }, findings: [{ area: 'health', level: 'warn', code: 'x', skillId: 'a' }], warnings: [] } })
  assert.equal(view.state?.enabled, false)
  assert.equal(view.state?.running, true)
  assert.equal(view.state?.lastAt, 123)
  assert.equal(view.findings[0]!.skill, 'a')
})

const curatorData: CuratorViewData = {
  status: {
    schemaVersion: 1,
    lastRunAt: 1_700_000_000_000,
    runCount: 4,
    lastSummary: 'archived 1, skipped 2',
    paused: false,
    runs: [{ runId: 'run-1', status: 'succeeded', at: 1_700_000_000_000, result: null }],
  },
  suppressed: { names: ['alpha', 'beta'], version: 1, future: false },
}

test('adapters: curator reads the real status shape and the suppressed names object', () => {
  const view = normalizeCurator(curatorData)
  assert.equal(view.paused, false)
  assert.equal(view.lastRunAt, 1_700_000_000_000)
  assert.equal(view.runCount, 4)
  assert.equal(view.lastSummary, 'archived 1, skipped 2')
  assert.equal(view.runs.length, 1)
  assert.equal(view.runs[0]!.runId, 'run-1')
  assert.equal(view.runs[0]!.at, 1_700_000_000_000)
  assert.deepEqual(view.suppressed.map(item => item.name), ['alpha', 'beta'])
  // The endpoint exposes no item-level plan or lifecycle: both stay empty instead of fabricated.
  assert.deepEqual(view.plan, [])
  assert.deepEqual(view.lifecycle, [])
})

test('adapters: curator projects authoritative plan/lifecycle projection and suppressed names', () => {
  const mapped = normalizeCurator({
    status: {
      schemaVersion: 1, lastRunAt: null, runCount: 2, lastSummary: null, paused: true, runs: [],
      plan: [{ name: 'archive-me', kind: 'archive' }, { name: 'old-skill', kind: 'reactivate' }],
      lifecycle: [{ name: 'archive-me', state: 'stale' }, { name: 'dead', state: 'archived' }],
    },
    suppressed: { names: ['alpha'], version: 2, future: false },
  })
  assert.equal(mapped.paused, true)
  assert.equal(mapped.lastRunAt, undefined)
  assert.equal(mapped.lastSummary, undefined)
  assert.deepEqual(mapped.plan, [{ name: 'archive-me', kind: 'archive' }, { name: 'old-skill', kind: 'reactivate' }])
  assert.deepEqual(mapped.lifecycle, [{ name: 'archive-me', state: 'stale' }, { name: 'dead', state: 'archived' }])
  assert.deepEqual(mapped.suppressed, [{ name: 'alpha' }])
})

test('adapters: curator.run ack lists become the run result (archived/pending/consolidated/failed/stale/skipped)', () => {
  const result = normalizeCuratorRun({
    ok: true,
    runId: 'run-9',
    skipped: 'interval',
    stale: ['s1'],
    archived: [{ name: 'old-skill', reason: 'stale' }],
    pending: [{ name: 'risky', reason: 'approval' }],
    consolidated: [{ from: 'a', into: 'b', mode: 'append' }],
    failed: [{ name: 'broken', reason: 'protected' }],
    message: 'done',
  })
  assert.equal(result.skipped, 'interval')
  assert.deepEqual(result.stale, ['s1'])
  assert.deepEqual(result.archived, ['old-skill (stale)'])
  assert.deepEqual(result.pending, ['risky (approval)'])
  assert.deepEqual(result.consolidated, ['a → b'])
  assert.deepEqual(result.failed, ['broken (protected)'])
  assert.equal(result.message, 'done')
  assert.equal(result.runId, 'run-9')
  const empty = normalizeCuratorRun({})
  assert.deepEqual([empty.stale, empty.archived, empty.pending, empty.consolidated, empty.failed], [[], [], [], [], []])
})

const maintenanceFacts: MaintenanceViewData['facts'] = {
  generatedAt: 101, rev: 2,
  health: {
    rows: [], scan: { status: 'partial', unreadable: ['u'], reasons: ['truncated'], supportUnknown: [], supportIncomplete: [], truncated: true },
    library: [{ id: 'dedup_group', verdict: 'over', value: '2', detail: 'dup pair' }, { id: 'usage_observed', verdict: 'pass', value: '1' }],
    warned: ['demo'],
  },
  reachability: { generatedAt: 101, rev: 2, allMeasured: false, readings: [{ domain: 'archive.packages', unit: 'packages', total: 2, reachable: 1, unreachable: 1, detail: { kept: 1 } }] },
  counts: { skills: 3, warned: 1, unreadable: 1, supportUnknown: 0, supportIncomplete: 0, findings: 2 },
}
const maintenanceData: MaintenanceViewData = {
  status: { runId: 'mrun-1', status: 'succeeded', active: false, result: {}, reportId: 'rep-1', resultRef: 'artifact://rep-1', runs: [{ runId: 'mrun-1', status: 'succeeded', at: 90, result: {} }] },
  report: {
    runId: 'mrun-1', artifactId: 'a1', resultRef: 'artifact://rep-1',
    report: {
      schemaVersion: 1, runId: 'mrun-1', startedAt: 90, finishedAt: 100, mode: 'run', reportId: 'rep-1', resultRef: 'artifact://rep-1', rev: 2,
      facts: maintenanceFacts, noIssues: false,
      findings: [{ signal: 'stamp_density', verdict: 'over', value: '12', skillId: 'demo', detail: 'too many stamps' }],
      failed: [{ name: 'bad-skill', reason: 'unreadable' }], handoff: { enabled: true },
    },
  },
  facts: maintenanceFacts, reachability: maintenanceFacts.reachability,
}

test('adapters: maintenance unwraps the report, health facts, counts and reachability readings', () => {
  const view = normalizeMaintenance(maintenanceData)
  assert.equal(view.state, 'succeeded')
  assert.equal(view.running, false)
  assert.equal(view.lastAt, 90)
  assert.equal(view.resultRef, 'artifact://rep-1')
  assert.equal(view.report?.at, 100)
  assert.equal(view.report?.noIssues, false)
  assert.equal(view.report?.handoffEnabled, true)
  assert.equal(view.report?.findings.length, 1)
  assert.equal(view.report?.findings[0]!.verdict, 'over')
  assert.equal(view.report?.findings[0]!.skill, 'demo')
  assert.deepEqual(view.report?.failed, [{ name: 'bad-skill', reason: 'unreadable' }])
  assert.equal(view.handoff, true)
  assert.deepEqual(view.signals.filter(signal => signal.status !== undefined).map(signal => [signal.name, signal.status, signal.value]), [['dedup_group', 'over', '2'], ['usage_observed', 'pass', '1']])
  assert.deepEqual(view.counts, { skills: 3, warned: 1, unreadable: 1, findings: 2 })
  assert.equal(view.factsAt, 101)
  assert.equal(view.reachability.length, 1)
  assert.equal(view.reachability[0]!.domain, 'archive.packages')
  assert.equal(view.reachability[0]!.reachable, 1)
  assert.equal(view.reachability[0]!.detail, '{"kept":1}')
  assert.equal(view.allMeasured, false)
})

test('adapters: maintenance with no run/report keeps facts while run state stays unknown', () => {
  const idleFacts: MaintenanceViewData['facts'] = { ...maintenanceFacts, health: { ...maintenanceFacts.health, library: [], warned: [] }, reachability: { ...maintenanceFacts.reachability, readings: [] }, counts: { ...maintenanceFacts.counts, skills: 0, warned: 0, unreadable: 0, findings: 0 } }
  const view = normalizeMaintenance({ status: null, report: null, facts: idleFacts, reachability: idleFacts.reachability })
  assert.equal(view.report, null)
  assert.equal(view.state, undefined)
  assert.equal(view.running, undefined)
  assert.deepEqual(view.signals, [])
  assert.deepEqual(view.reachability, [])
  assert.equal(view.allMeasured, false)
  assert.equal(view.report?.noIssues, undefined)
})

const healthData: HealthRowsData = {
  rows: [
    { name: 'healthy-skill', verdict: 'healthy', findings: [], dims: { bodyChars: 1200, bodyTokens: 450, supportGroups: 1, supportFiles: 2, churnPatches: null, churnReads: null, stampDensityPerKb: null }, protection: 'pinned' },
    {
      name: 'warn-skill', verdict: 'warn',
      findings: [{ rule: 'body-oversize', count: 1, line: null, countIsMeaningful: true, severity: 'warn', message: 'body is long' }],
      dims: null,
    },
    { name: 'broken', verdict: 'unreadable', findings: [] },
  ],
  truncated: false,
  readAt: 555,
  scan: { status: 'complete', unreadable: [], supportUnknown: [], supportIncomplete: [], truncated: false, reasons: [] },
}

test('adapters: health rows keep verdict/findings/dims/protection; signals and partial scan come from facts.health', () => {
  const view = normalizeHealth(healthData, {
    scan: { status: 'partial', unreadable: ['broken'], reasons: ['unreadable'], truncated: false, supportUnknown: [], supportIncomplete: [] },
    rows: [], warned: [], library: [{ id: 'dedup_group', verdict: 'over', value: '2', detail: 'dup pair' }, { id: 'usage_observed', verdict: 'pass', value: '1' }],
  })
  assert.equal(view.rows.length, 3)
  assert.equal(view.rows[0]!.verdict, 'healthy')
  assert.equal(view.rows[0]!.protection, 'pinned')
  assert.equal(view.rows[0]!.dims?.bodyChars, 1200)
  assert.equal(view.rows[0]!.dims?.supportFiles, 2)
  assert.equal(view.rows[1]!.findings[0]!.rule, 'body-oversize')
  assert.equal(view.rows[1]!.findings[0]!.message, 'body is long')
  assert.equal(view.rows[2]!.verdict, 'unreadable', 'unreadable is its own verdict, never healthy')
  assert.equal(view.scan.status, 'partial')
  assert.deepEqual(view.scan.unreadable, ['broken'])
  assert.deepEqual(view.signals.filter(signal => signal.status !== 'not-run').map(signal => [signal.name, signal.status, signal.count]), [['dedup_group', 'over', '2'], ['usage_observed', 'pass', '1']])
  const fromWrapperOnly = normalizeHealth(healthData, undefined)
  assert.equal(fromWrapperOnly.scan.status, 'complete')
  assert.equal(fromWrapperOnly.signals.length, 13)
  assert.ok(fromWrapperOnly.signals.every(signal => signal.status === 'not-run'), 'missing signal data reads not-run, not healthy')
  assert.equal(fromWrapperOnly.readAt, 555)
})

test('adapters: the 13 signals keep the fixed probe order and project the authoritative library', () => {
  assert.equal(PROBE_SIGNALS.length, 13)
  const fromLibrary = normalizeSignals([{ id: 'quality_low', verdict: 'over', value: '3', detail: 'too narrow' }, { id: 'body_size', verdict: 'pass', value: '2' }])
  assert.equal(fromLibrary.length, 13)
  assert.equal(fromLibrary[0]!.name, 'dedup_group')
  assert.equal(fromLibrary[0]!.status, 'not-run')
  assert.equal(fromLibrary.find(signal => signal.name === 'quality_low')!.status, 'over')
  assert.equal(fromLibrary.find(signal => signal.name === 'quality_low')!.count, '3')
  assert.equal(fromLibrary.find(signal => signal.name === 'quality_low')!.detail, 'too narrow')
  assert.equal(fromLibrary.find(signal => signal.name === 'body_size')!.count, '2')
})

test('adapters: maintenance and health preserve string values and object details', () => {
  const detailFacts: MaintenanceViewData['facts'] = {
    ...maintenanceFacts,
    health: { ...maintenanceFacts.health, library: [{ id: 'dedup_group', verdict: 'over', value: '12', detail: '{"pairs":3}' }] },
    reachability: { ...maintenanceFacts.reachability, readings: [{ ...maintenanceFacts.reachability.readings[0]!, detail: { kept: 1 } }] },
  }
  const view = normalizeMaintenance({
    status: null, facts: detailFacts, reachability: detailFacts.reachability,
    report: { ...maintenanceData.report!, report: { ...maintenanceData.report!.report, facts: detailFacts, findings: [{ signal: 'pointer_missing', verdict: 'over', value: '3/10', detail: '{"files":2}' }] } },
  })
  assert.equal(view.report?.findings[0]?.value, '3/10')
  assert.equal(view.report?.findings[0]?.detail, '{"files":2}')
  assert.equal(view.signals.find((signal) => signal.name === 'dedup_group')?.value, '12')
  assert.equal(view.signals.find((signal) => signal.name === 'dedup_group')?.detail, '{"pairs":3}')
  assert.equal(view.reachability[0]?.detail, '{"kept":1}')
  const signals = normalizeSignals([{ id: PROBE_SIGNALS[0], verdict: 'over', value: '7' }])
  assert.equal(signals[0]?.count, '7')
})

function mergeRow(partial: Partial<MergeRow> = {}): MergeRow {
  return {
    id: 'prop_1', queue: 'pending', state: 'pending', stage: 'decide', pairKey: 'a|b', a: 'a', b: 'b', names: ['a', 'b'],
    target: 'a', targetName: 'a', mode: 'merge-into-existing', summary: 'merge b into a', rationale: 'same steps', createdAt: 1000, expiresAt: null,
    expired: false, failure: null, reason: null, runId: null, actions: [], ...partial,
  }
}

test('adapters: merge rows read the g3-merge shape; expired placeholders keep empty names but stay expired', () => {
  const row = mergeRowView(mergeRow({
    id: 'prop_1', queue: 'pending', state: 'pending', stage: 'decide', pairKey: 'a|b', a: 'a', b: 'b', names: ['a', 'b'],
    target: 'a', targetName: 'a', mode: 'merge-into-existing', summary: 'merge b into a', rationale: 'same steps',
    confidence: 0.82, createdAt: 1000, expiresAt: null, expired: false, failure: null, reason: null, runId: 'run-1', actions: [],
  }))
  assert.equal(row.id, 'prop_1')
  assert.equal(row.names[0], 'a')
  assert.equal(row.names[1], 'b')
  assert.equal(row.target, 'a')
  assert.equal(row.mode, 'merge-into-existing')
  assert.equal(row.summary, 'merge b into a')
  assert.equal(row.rationale, 'same steps')
  assert.equal(row.confidence, 0.82)
  assert.equal(row.createdAt, 1000)
  assert.equal(row.expired, false)
  assert.equal(row.failure, undefined)
  assert.equal(row.reason, undefined)
  const expired = mergeRowView(mergeRow({ id: 'prop_2', queue: 'pending', names: [], a: '', b: '', target: '', targetName: '', summary: 'expired merge plan', expired: true, reason: 'ttl_expired', failure: null }))
  assert.equal(expired.expired, true)
  assert.equal(expired.reason, 'ttl_expired')
  assert.deepEqual(expired.names, [])
  assert.equal(expired.summary, 'expired merge plan')
  assert.equal(expired.a, undefined)
  assert.equal(expired.b, undefined)
  const blank = mergeRowView(mergeRow({ names: [], a: '', b: '', target: '', targetName: '', summary: '', rationale: '', expired: true }))
  assert.equal(blank.a, undefined)
  assert.equal(blank.b, undefined)
  assert.equal(blank.summary, undefined)
})

test('adapters: merge.view normalizes the flat four counts, active rows, expired rows and degraded/notes', () => {
  const data: MergeViewData = {
    counts: { verify: 0, pending: 2, fuse: 0, skipped: 0 },
    active: [
      mergeRow({ id: 'prop_a', names: ['a', 'b'], a: 'a', b: 'b', target: 'a', mode: 'create-umbrella', summary: 'one' }),
      mergeRow({ id: 'prop_b', names: ['c', 'd'], a: 'c', b: 'd', target: 'c', mode: 'merge-into-existing', summary: 'two' }),
    ],
    expired: [mergeRow({ id: 'prop_c', names: [], expired: true, reason: 'ttl_expired', summary: 'expired merge plan' })],
    readAt: 777,
    notes: ['note'],
    degraded: ['repo-degraded'],
  }
  const view = normalizeMergeView(data)
  assert.deepEqual(view.counts, { verify: 0, pending: 2, fuse: 0, skipped: 0 })
  assert.equal(view.active.length, 2)
  assert.equal(view.expired.length, 1)
  assert.equal(view.expired[0]!.expired, true)
  assert.deepEqual(view.degraded, ['repo-degraded'])
  assert.deepEqual(view.notes, ['note'])
  assert.equal(view.readAt, 777)
  assert.equal('last' in view, false, 'the authoritative merge view has no fabricated run-summary field')
  assert.equal(view.last, undefined)
})

test('adapters: authoritative empty suppressed names yields no ghost row (G5 real-host P2)', () => {
  const list = normalizeCurator({ status: { ...curatorData.status, paused: false, plan: [], lifecycle: [], runs: [] }, suppressed: { names: [], version: null, future: false } })
  assert.deepEqual(list.suppressed, [])
  assert.deepEqual(list.plan, [])
  assert.deepEqual(list.lifecycle, [])
})

test('UI-02 maintenance adapter trusts only explicit noIssues=true and preserves partial-audit reason', () => {
  const partial = normalizeMaintenance({
    ...maintenanceData,
    report: { ...maintenanceData.report!, report: {
      ...maintenanceData.report!.report, noIssues: false, noIssuesReason: 'a bounded read hit its limit; the audit is partial',
      findings: [], failed: [], handoff: { enabled: false },
    } },
  })
  assert.equal(partial.report?.noIssues, false)
  assert.equal(partial.report?.noIssuesReason, 'a bounded read hit its limit; the audit is partial')
  const clean = normalizeMaintenance({ ...maintenanceData, report: { ...maintenanceData.report!, report: { ...maintenanceData.report!.report, noIssues: true, findings: [], failed: [], handoff: { enabled: false } } } })
  assert.equal(clean.report?.noIssues, true)
})
