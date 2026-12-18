import assert from 'node:assert/strict'
import test from 'node:test'
import { FeedbackService, FEEDBACK_PROBLEMS } from '../../src/domain/skills/feedback-service.ts'
import { makeFixture, rejectsWith, seedWrite, skillMd, USER } from './write-fixture.ts'

test('feedback-service: record event/aggregate/score/warn/limits/disabled; never writes skill bytes', async () => {
  const f = await makeFixture({ config: { 'review.analyzers.feedback.enabled': true } })
  try {
    await seedWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'body'))
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    const beforeRev = f.home.contentRevision()
    const beforeBytes = f.home.read((rd) => rd.getContent(rd.getPath('skills/demo/SKILL.md')!.contentHash!)?.text)
    assert.deepEqual(svc.aggregate('demo'), [{ skillId: 'demo', positive: 0, negative: 0, notes: [] }])
    assert.deepEqual(svc.quality('demo'), { skillId: 'demo', score: null, warn: false, positive: 0, negative: 0 })
    const r = await svc.record({ skillId: 'demo', problem: 'wrong', note: 'bad answer', actor: USER })
    assert.equal(r.ok, true)
    assert.ok(r.feedbackId.startsWith('fb-'))
    assert.ok(r.txId.length > 0)
    assert.equal(r.quality.score, -1)
    assert.equal(r.quality.warn, true)
    assert.deepEqual(svc.qualityRows(), [svc.quality('demo')])
    const usageRow = f.home.read((rd) => rd.getUsage({ prefix: 'skill:' }).find((u) => u.key === 'skill:demo' && u.window === 'all'))
    assert.ok(usageRow)
    const um = usageRow!.meta as Record<string, unknown>
    assert.equal(um.feedback_score, -1)
    assert.equal(um.feedback_warn, true)
    assert.equal(um.feedback_count, 1)
    assert.equal(um.feedback_last_problem, 'wrong')
    assert.equal(um.feedback_last_note, 'bad answer')
    const events = f.home.read((rd) => rd.listEvents({ types: ['feedback.recorded'] }))
    assert.equal(events.length, 1)
    const p = events[0]!.payload as Record<string, unknown>
    assert.equal(p.skillId, 'demo')
    assert.equal(p.problem, 'wrong')
    assert.equal(p.note, 'bad answer')
    assert.equal(p.source, 'skill')
    assert.equal(p.feedbackId, r.feedbackId)
    assert.equal(typeof p.at, 'number')
    const agg = svc.aggregate('demo')[0]!
    assert.equal(agg.negative, 1)
    assert.equal(agg.positive, 0)
    assert.equal(agg.lastNote, 'bad answer')
    assert.deepEqual(agg.notes, [{ at: p.at, note: 'bad answer' }])
    // A second record without a note keeps the previous note; events are append-only.
    const r2 = await svc.record({ skillId: 'demo', problem: 'outdated', source: 'user', actor: USER })
    assert.equal(r2.quality.negative, 2)
    assert.equal(r2.quality.score, -1)
    assert.equal(r2.quality.lastNote, 'bad answer')
    assert.equal((f.home.read((rd) => rd.getUsage({ prefix: 'skill:' }).find((u) => u.key === 'skill:demo'))!.meta as Record<string, unknown>).feedback_count, 2)
    assert.equal(f.home.read((rd) => rd.listEvents({ types: ['feedback.recorded'] })).length, 2)
    assert.deepEqual(svc.aggregate('other')[0]!.negative, 0)
    // Validation: enum, rating, note grapheme limit, missing skill, unknown skill id.
    for (const bad of ['nope', '', null, 1]) {
      await rejectsWith(svc.record({ skillId: 'demo', problem: bad, actor: USER }), 'PLAN_INVALID')
    }
    for (const problem of FEEDBACK_PROBLEMS) {
      const ok = await svc.record({ skillId: 'demo', problem, actor: USER })
      assert.equal(ok.ok, true)
    }
    const ratingErr = await rejectsWith(svc.record({ skillId: 'demo', problem: 'wrong', rating: 1, actor: USER }), 'PLAN_INVALID')
    assert.equal(ratingErr.params.reason, 'args-rating-removed')
    await rejectsWith(svc.record({ skillId: 'demo', problem: 'wrong', note: 'x'.repeat(21), actor: USER }), 'MEMORY_NOTE_TOO_LONG')
    const missing = await svc.record({ skillId: 'missing', problem: 'wrong', actor: USER })
    assert.equal(missing.ok, true)
    await rejectsWith(svc.record({ skillId: 'BAD/ID', problem: 'wrong', actor: USER }), 'PLAN_INVALID')
    // Feedback is a B tx: content revision and skill bytes are untouched.
    assert.equal(f.home.contentRevision(), beforeRev)
    assert.equal(f.home.read((rd) => rd.getContent(rd.getPath('skills/demo/SKILL.md')!.contentHash!)?.text), beforeBytes)
    // Newest ≤10 notes are retained in the bounded aggregate.
    for (let i = 0; i < 12; i++) await svc.record({ skillId: 'demo', problem: 'incomplete', note: `n${i}`, actor: USER })
    assert.equal(svc.aggregate('demo')[0]!.notes.length, 10)
    assert.equal(svc.aggregate('demo')[0]!.notes[9]!.note, 'n11')
  } finally {
    await f.close()
  }
})

test('feedback-service: 1000 newer legacy activity records do not hide an older legacy feedback event', async () => {
  const f = await makeFixture()
  try {
    let seed = 0
    const seedEvents = async (events: Array<{ type: 'legacy.record'; payload: Record<string, unknown> }>): Promise<void> => {
      for (let index = 0; index < events.length; index += 64) {
        await f.home.state({ kind: 'meta.set', actor: { type: 'system' }, events: events.slice(index, index + 64), meta: [{ key: 'test.seed', value: String(++seed) }] })
      }
    }
    await seedEvents([{ type: 'legacy.record', payload: { legacyType: 'feedback', target: 'demo', kind: 'skill', rating: 'negative', note: 'old feedback', at: 1 } }])
    await seedEvents(Array.from({ length: 1000 }, () => ({ type: 'legacy.record' as const, payload: { legacyType: 'activity', target: 'demo' } })))
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    const agg = svc.aggregate('demo')[0]!
    assert.equal(agg.negative, 1)
    assert.equal(agg.lastNote, 'old feedback')
  } finally {
    await f.close()
  }
})

test('feedback-service: more than 5000 legacy feedback events are paged without silent truncation', async () => {
  const f = await makeFixture()
  try {
    let seed = 0
    const events = Array.from({ length: 5001 }, (_, index) => ({
      type: 'legacy.record' as const,
      payload: { legacyType: 'feedback', target: 'demo', kind: 'skill', rating: 'negative', at: index + 1 },
    }))
    for (let index = 0; index < events.length; index += 64) {
      await f.home.state({ kind: 'meta.set', actor: { type: 'system' }, events: events.slice(index, index + 64), meta: [{ key: 'test.seed', value: String(++seed) }] })
    }
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    assert.equal(svc.aggregate('demo')[0]!.negative, 5001)
  } finally {
    await f.close()
  }
})

test('feedback-service: qualityWarnThreshold config drives the warn flag', async () => {
  const f = await makeFixture({ config: { 'review.analyzers.feedback.qualityWarnThreshold': -1 } })
  try {
    await seedWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'body'))
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    assert.equal(svc.threshold, -1)
    const result = await svc.record({ skillId: 'demo', problem: 'wrong', actor: USER })
    assert.equal(result.quality.score, -1)
    assert.equal(result.quality.warn, false)
  } finally {
    await f.close()
  }
})

test('feedback-service: review.analyzers.feedback.enabled=false -> FEEDBACK_UNAVAILABLE', async () => {
  const f = await makeFixture({ config: { 'review.analyzers.feedback.enabled': false } })
  try {
    await seedWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'body'))
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    await rejectsWith(svc.record({ skillId: 'demo', problem: 'wrong', actor: USER }), 'FEEDBACK_UNAVAILABLE')
    assert.equal(f.home.read((rd) => rd.listEvents({ types: ['feedback.recorded'] })).length, 0)
  } finally {
    await f.close()
  }
})

test('feedback-service: migrated legacy feedback events fold into quality; reviewText prefers all over legacy usage (G2-4)', async () => {
  const f = await makeFixture()
  try {
    await seedWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'body'))
    await f.home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:demo', window: 'legacy', meta: { view_count: 7, feedback_warn: false } }] })
    await f.home.state({ kind: 'usage.bump', actor: USER, usage: [{ key: 'skill:demo', window: 'all', meta: { view_count: 3 } }] })
    const text = f.skill.reviewText()
    assert.ok(text.includes('view:3'), text)
    assert.ok(!text.includes('view:7'), text)
    await f.home.state({
      kind: 'feedback.record', actor: USER,
      events: [{ type: 'legacy.record', payload: { legacyType: 'feedback', legacySeq: 1, at: 1_700_000_000_000, target: 'demo', kind: 'skill', rating: 'negative', note: 'old note' } }],
    })
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    const q = svc.quality('demo')
    assert.equal(q.negative, 1)
    assert.equal(q.score, -1)
    assert.equal(q.warn, true)
    assert.equal(q.lastNote, 'old note')
    assert.equal(svc.aggregate('demo')[0]!.notes[0]!.note, 'old note')
    // a session-kind legacy feedback event is not folded into a skill's quality
    await f.home.state({
      kind: 'feedback.record', actor: USER,
      events: [{ type: 'legacy.record', payload: { legacyType: 'feedback', legacySeq: 2, at: 1_700_000_000_001, target: 'demo', kind: 'session', rating: 'negative' } }],
    })
    assert.equal(svc.quality('demo').negative, 1)
    // New record continues the legacy count in usage meta.
    const r = await svc.record({ skillId: 'demo', problem: 'wrong', actor: USER })
    assert.equal(r.quality.negative, 2)
    const meta = f.home.read((rd) => rd.getUsage({ prefix: 'skill:demo' }).find((u) => u.window === 'all')!.meta as Record<string, unknown>)
    assert.equal(meta.feedback_count, 2)
    assert.equal(meta.feedback_warn, true)
  } finally {
    await f.close()
  }
})

test('feedback-service: legacy activity window does not squeeze feedback.recorded (S4-03)', async () => {
  const f = await makeFixture()
  try {
    await seedWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'body'))
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    await svc.record({ skillId: 'demo', problem: 'wrong', actor: USER })
    for (let chunk = 0; chunk < 17; chunk += 1) {
      const events = Array.from({ length: 64 }, (_, i) => ({ type: 'legacy.record', payload: { legacyType: 'activity-item', planId: `spam-${chunk}-${i}`, sessionId: 's', memoryApplied: 0, skillApplied: 0, rejectedOps: 0, at: 1 } }))
      await f.home.state({ kind: 'meta.set', actor: { type: 'system' }, meta: [{ key: `feedback-spam-${chunk}`, value: '1' }], events })
    }
    const agg = svc.aggregate('demo')[0]!
    assert.equal(agg.negative, 1)
    assert.equal(svc.quality('demo').warn, true)
  } finally {
    await f.close()
  }
})
