/**
 * G2-4b: HealthService folds migrated legacy feedback (`legacy.record` with `legacyType:'feedback'`,
 * old `{target, kind:'skill'|'session', rating:'positive'|'negative', note?, at?}`) into the same
 * read model as `feedback.recorded` and usage meta flags — same payload/aggregate rules as
 * `FeedbackService` (counts, last note in event order, session-kind skipped, strict `score < -0.25`
 * warn, usage meta `feedback_warn` OR computed warn kept). Real temp HomeKernel via the shared write
 * fixture; OS temp only; no real home; no network. Existing health/feedback specs stay untouched.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { SYSTEM, USER, makeFixture, rawWrite, type Fixture } from './write-fixture.ts'
import { FeedbackService } from '../../src/domain/skills/feedback-service.ts'
import { HealthService } from '../../src/domain/skills/health/health.ts'
import type { EventType } from '../../src/shared/events.ts'

let legacySeq = 0
let seedSeq = 0

async function addSkill(f: Fixture, name: string): Promise<void> {
  await rawWrite(f, `skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: "skill ${name}"\n---\n\n# ${name}\n\nBody.\n`)
}

async function seedEvents(f: Fixture, events: Array<{ type: EventType; payload: Record<string, unknown> }>): Promise<void> {
  for (let index = 0; index < events.length; index += 64) {
    await f.home.state({ kind: 'meta.set', actor: SYSTEM, events: events.slice(index, index + 64), meta: [{ key: 'test.seed', value: String(++seedSeq) }] })
  }
}

async function addUsage(f: Fixture, entries: Array<{ name: string; meta: Record<string, unknown> }>): Promise<void> {
  await f.home.state({ kind: 'usage.bump', actor: SYSTEM, usage: entries.map((entry) => ({ key: `skill:${entry.name}`, window: 'all', meta: entry.meta })) })
}

/** One old `feedback` event as imported to `legacy.record`; extra keys override defaults for malformed cases. */
function legacy(target: string | number, rating: string, extra: Record<string, unknown> = {}): { type: EventType; payload: Record<string, unknown> } {
  return { type: 'legacy.record', payload: { legacyType: 'feedback', legacySeq: ++legacySeq, target, kind: 'skill', rating, ...extra } }
}

function snapOf(f: Fixture, health: HealthService): (name: string) => NonNullable<ReturnType<HealthService['snapshot']>['skills'][number]> {
  return (name) => health.snapshot().skills.find((skill) => skill.name === name)!
}

test('health legacy feedback: migrated legacy.record feedback folds into snapshot/assess (counts, score, lastNote, union warn); reads stay read-only', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'alpha')
    await addSkill(f, 'beta')
    await seedEvents(f, [
      legacy('alpha', 'positive', { note: 'legacy good', at: 1_700_000_000_100 }),
      legacy('alpha', 'negative', { note: 'old bad step', at: 1_700_000_000_200 }),
      legacy('alpha', 'negative', { at: 1_700_000_000_300 }),
    ])
    const rev = f.home.revision()
    const health = new HealthService(f.host)
    const snap = snapOf(f, health)
    const report = health.assessHealth()
    assert.deepEqual(snap('alpha').feedback, { positive: 1, negative: 2, score: -1 / 3, warn: true, lastNote: 'old bad step' })
    assert.equal(snap('alpha').warn, true)
    // No feedback evidence anywhere: a complete legacy read yields a definite false, not unknown.
    assert.deepEqual(snap('beta').feedback, { positive: 0, negative: 0, score: null, warn: false })
    assert.equal(snap('beta').warn, false)
    assert.deepEqual(report.warned, ['alpha'])
    assert.deepEqual(report.warnUnknown, [])
    assert.equal(report.scan.truncated, false)
    assert.equal(report.scan.status, 'complete')
    assert.equal(f.home.revision(), rev, 'health reads never write the DB')
    // No probe signal reads feedback (quality_low probes quality_score only); snapshot/assess is the feedback surface.
    assert.deepEqual(health.probe('quality_low', 'alpha').detail, ['quality=unknown'])
  } finally {
    await f.close()
  }
})

test('health legacy feedback: mixed legacy + new events match FeedbackService counts/lastNote (seq order beats at; at fallback; session skipped)', async () => {
  const f = await makeFixture()
  try {
    for (const name of ['mixed', 'ordering', 'no-at', 'session-only']) await addSkill(f, name)
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    await seedEvents(f, [
      legacy('mixed', 'positive', { note: 'legacy plus', at: 1_700_000_000_010 }),
      legacy('mixed', 'negative', { note: 'legacy minus', at: 1_700_000_000_020 }),
      legacy('mixed', 'negative', { kind: 'session', note: 'session note', at: 1_700_000_000_030 }),
      legacy('session-only', 'negative', { kind: 'session', note: 'session only' }),
    ])
    // New writer path: one feedback.recorded negative + usage meta for `mixed`.
    const recorded = await svc.record({ skillId: 'mixed', problem: 'wrong', note: 'new minus', actor: USER })
    assert.equal(recorded.quality.negative, 2)
    // Ordering: a new feedback.recorded event first, then a legacy event with an OLD `at` — FeedbackService's
    // lastNote is event-order (seq), so the later-seq legacy note wins even though its `at` is smaller.
    await svc.record({ skillId: 'ordering', problem: 'incomplete', note: 'new event note', actor: USER })
    await seedEvents(f, [
      legacy('ordering', 'negative', { note: 'legacy later note', at: 1 }),
      legacy('no-at', 'positive', { note: 'no-at note' }),
    ])
    const health = new HealthService(f.host)
    const snap = snapOf(f, health)
    const agg = (name: string) => svc.aggregate(name)[0]!
    const q = (name: string) => svc.quality(name)

    // mixed: legacy 1 positive + 1 negative + new negative → (1-2)/3, lastNote from the newest event.
    const mixed = snap('mixed').feedback!
    const mixedQ = q('mixed')
    assert.deepEqual(
      { positive: mixed.positive, negative: mixed.negative, score: mixed.score, warn: mixed.warn, lastNote: mixed.lastNote },
      { positive: mixedQ.positive, negative: mixedQ.negative, score: mixedQ.score, warn: mixedQ.warn, lastNote: mixedQ.lastNote },
    )
    assert.equal(mixed.positive, 1)
    assert.equal(mixed.negative, 2)
    assert.equal(mixed.lastNote, 'new minus')
    assert.equal(mixed.warn, true)

    // ordering: legacy note is later in seq order; FeedbackService lastAt is the max at (new event), lastNote the legacy one.
    const ordering = snap('ordering').feedback!
    const orderingAgg = agg('ordering')
    assert.equal(orderingAgg.positive, 0)
    assert.equal(orderingAgg.negative, 2)
    assert.equal(orderingAgg.lastNote, 'legacy later note')
    assert.ok((orderingAgg.lastAt ?? 0) > 1, 'lastAt is the max `at`, not the legacy payload at=1')
    assert.equal(ordering.lastNote, 'legacy later note')
    assert.equal(ordering.warn, true)

    // no-at: missing legacy `at` falls back to event.at in FeedbackService; health still folds the event/note.
    const noAtEvent = f.home.read((r) => r.listEvents({ types: ['legacy.record'], limit: 1000 }).find((event) => event.payload.target === 'no-at')!)
    assert.equal(agg('no-at').lastAt, noAtEvent.at)
    assert.equal(agg('no-at').lastNote, 'no-at note')
    const noAt = snap('no-at').feedback!
    assert.deepEqual({ positive: noAt.positive, negative: noAt.negative, score: noAt.score, warn: noAt.warn, lastNote: noAt.lastNote }, { positive: 1, negative: 0, score: 1, warn: false, lastNote: 'no-at note' })

    // session-kind legacy feedback never folds into a skill (FeedbackService and health agree: no rows).
    assert.deepEqual({ positive: 0, negative: 0, score: null, warn: false }, snap('session-only').feedback)
    assert.equal(agg('session-only').positive + agg('session-only').negative, 0)
    assert.deepEqual(health.assessHealth().warned, ['mixed', 'ordering'])
  } finally {
    await f.close()
  }
})

test('health legacy feedback: warn threshold is strict < -0.25; usage meta feedback_warn/score OR computed warn is preserved', async () => {
  const f = await makeFixture()
  try {
    for (const name of ['above', 'below', 'boundary', 'meta-false', 'meta-score', 'meta-warn', 'positive-only']) await addSkill(f, name)
    const events: Array<{ type: EventType; payload: Record<string, unknown> }> = []
    const add = (target: string, rating: 'positive' | 'negative', times: number): void => {
      for (let i = 0; i < times; i += 1) events.push(legacy(target, rating))
    }
    add('boundary', 'positive', 3); add('boundary', 'negative', 5) // 3-5=-2/8 = -0.25 exactly → not warned
    add('below', 'positive', 2); add('below', 'negative', 4) // -2/6 ≈ -0.333 → warned
    add('above', 'positive', 3); add('above', 'negative', 4) // -1/7 ≈ -0.143 → not warned
    add('positive-only', 'positive', 4) // 1 → not warned
    add('meta-warn', 'positive', 1); add('meta-warn', 'negative', 1) // computed 0; meta flag true → OR warned
    add('meta-false', 'negative', 3) // computed -1; meta flag false + score 0.5 → computed wins
    add('meta-score', 'positive', 1); add('meta-score', 'negative', 1) // computed 0; meta score -0.5 → meta warns
    await seedEvents(f, events)
    await addUsage(f, [
      { name: 'meta-warn', meta: { view_count: 1, feedback_warn: true } },
      { name: 'meta-false', meta: { view_count: 1, feedback_warn: false, feedback_score: 0.5 } },
      { name: 'meta-score', meta: { view_count: 1, feedback_score: -0.5 } },
    ])
    const health = new HealthService(f.host)
    const snap = snapOf(f, health)
    const report = health.assessHealth()
    assert.deepEqual(snap('boundary').feedback, { positive: 3, negative: 5, score: -0.25, warn: false })
    assert.equal(snap('boundary').warn, false)
    assert.equal(snap('below').feedback!.warn, true)
    assert.equal(snap('below').feedback!.score, -2 / 6)
    assert.equal(snap('above').feedback!.warn, false)
    assert.equal(snap('above').feedback!.score, -1 / 7)
    assert.deepEqual(snap('positive-only').feedback, { positive: 4, negative: 0, score: 1, warn: false })
    // meta-warn: computed score 0, meta flag true → union warn true.
    assert.deepEqual(snap('meta-warn').feedback, { positive: 1, negative: 1, score: 0, warn: true })
    // meta-false: meta flag false but computed -1 < -0.25 → warn true; computed score wins over the stale meta score.
    assert.deepEqual(snap('meta-false').feedback, { positive: 0, negative: 3, score: -1, warn: true })
    // meta-score: computed 0, meta score -0.5 without a flag → metaWarn true; score stays computed.
    assert.deepEqual(snap('meta-score').feedback, { positive: 1, negative: 1, score: 0, warn: true })
    assert.deepEqual(report.warned, ['below', 'meta-false', 'meta-score', 'meta-warn'])
    assert.deepEqual(report.warnUnknown, [])
  } finally {
    await f.close()
  }
})

test('health legacy feedback: session-kind and malformed legacy payloads are ignored (never counted, noted or warned)', async () => {
  const f = await makeFixture()
  try {
    for (const name of ['clean', 'empty-note', 'session-only']) await addSkill(f, name)
    await seedEvents(f, [
      legacy('clean', 'negative', { kind: 'session' }), // session feedback is not a skill's feedback
      legacy('clean', 'negative', { kind: 'bogus' }),
      legacy('clean', 'negative', { rating: 'bogus' }),
      legacy('clean', 'negative', { legacyType: 'hard-cap' }), // hard-cap counter, not feedback
      legacy('clean', 'negative', { legacyType: 'activity-item' }),
      legacy('clean', 'negative', { target: 42 }), // non-string target
      legacy('clean', 'negative', { kind: undefined }), // no kind
      { type: 'legacy.record', payload: { target: 'clean', kind: 'skill', rating: 'negative' } }, // no legacyType
      legacy('session-only', 'negative', { kind: 'session', note: 'session only' }),
      legacy('empty-note', 'negative', { note: '' }), // counts, but an empty note is not recorded
    ])
    const health = new HealthService(f.host)
    const snap = snapOf(f, health)
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    assert.deepEqual(snap('clean').feedback, { positive: 0, negative: 0, score: null, warn: false })
    assert.deepEqual(snap('session-only').feedback, { positive: 0, negative: 0, score: null, warn: false })
    assert.deepEqual(snap('empty-note').feedback, { positive: 0, negative: 1, score: -1, warn: true })
    assert.equal(snap('empty-note').feedback!.lastNote, undefined)
    // FeedbackService agrees: ignored payloads leave zero rows; empty note counts without a note.
    assert.equal(svc.aggregate('clean')[0]!.positive + svc.aggregate('clean')[0]!.negative, 0)
    assert.equal(svc.aggregate('session-only')[0]!.positive + svc.aggregate('session-only')[0]!.negative, 0)
    assert.equal(svc.aggregate('empty-note')[0]!.negative, 1)
    assert.equal(svc.aggregate('empty-note')[0]!.lastNote, undefined)
    assert.deepEqual(svc.aggregate('empty-note')[0]!.notes, [])
    assert.deepEqual(health.assessHealth().warned, ['empty-note'])
    assert.deepEqual(health.assessHealth().warnUnknown, [])
  } finally {
    await f.close()
  }
})

test('health legacy feedback: a full legacy.record window makes legacy feedback/hard-cap unknown (null), never zero; a newest definite event stays warned', async () => {
  const f = await makeFixture()
  try {
    for (const name of ['legacy-trunc', 'quiet']) await addSkill(f, name)
    // 1000 hard-cap legacy records fill the shared 1000-event legacy window; the newest legacy feedback still fits.
    await seedEvents(f, Array.from({ length: 1000 }, () => ({ type: 'legacy.record' as const, payload: { legacyType: 'hard-cap', target: 'legacy-trunc' } })))
    await seedEvents(f, [legacy('legacy-trunc', 'negative', { note: 'newest legacy', at: 1_700_000_000_999 })])
    const health = new HealthService(f.host)
    const snap = snapOf(f, health)
    const report = health.assessHealth()
    // legacy-trunc: the newest feedback event is a definite warn even though the legacy window is truncated.
    assert.deepEqual(snap('legacy-trunc').feedback, { positive: 0, negative: 1, score: -1, warn: true, lastNote: 'newest legacy' })
    assert.equal(snap('legacy-trunc').hardCapHits, null, 'no usage meta: truncated legacy hard-cap fallback is unknown, never 0/999')
    // quiet: no feedback evidence anywhere → unknown (null), never false; hard-cap fallback unknown too.
    assert.deepEqual(snap('quiet').feedback, { positive: 0, negative: 0, score: null, warn: null })
    assert.equal(snap('quiet').warn, null)
    assert.equal(snap('quiet').hardCapHits, null)
    assert.deepEqual(report.warned, ['legacy-trunc'])
    assert.deepEqual(report.warnUnknown, ['quiet'])
    assert.equal(report.scan.truncated, true)
    assert.equal(report.scan.status, 'partial')
    // The truncation came from the legacy window: the legacy reason names it; no bogus feedback.recorded reason.
    assert.ok(report.scan.reasons.some((reason) => reason.startsWith('legacy hard-cap events hit the read limit')))
    assert.ok(report.scan.reasons.some((reason) => reason.includes('legacy feedback may be unknown')))
    assert.ok(!report.scan.reasons.some((reason) => reason.startsWith('feedback.recorded events hit the read limit')))
  } finally {
    await f.close()
  }
})
