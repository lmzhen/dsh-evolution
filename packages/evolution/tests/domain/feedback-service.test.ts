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
    assert.equal(svc.list('demo').length, 2)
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

test('feedback-service: review.analyzers.feedback.enabled=false -> FEEDBACK_UNAVAILABLE', async () => {
  const f = await makeFixture({ config: { 'review.analyzers.feedback.enabled': false } })
  try {
    await seedWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'body'))
    const svc = new FeedbackService(f.home, { config: f.host.config, now: f.host.now })
    await rejectsWith(svc.record({ skillId: 'demo', problem: 'wrong', actor: USER }), 'FEEDBACK_UNAVAILABLE')
    assert.equal(f.home.read((rd) => rd.listEvents({ types: ['feedback.recorded'] })).length, 0)
    assert.equal(svc.list().length, 0)
  } finally {
    await f.close()
  }
})
