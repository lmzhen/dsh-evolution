/**
 * UsageService tests (28 §6.6A; old usage-sidecar oracle semantics, DB storage).
 * Real HomeKernel over an OS-temp home; no lab paths, no real home. Pure normalization tests run
 * without a fixture so the oracle-side field rules are asserted directly.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  UsageService,
  daysSinceIso,
  emptyRecord,
  idleDays,
  latestActivityAt,
  normalizeUsageRecord,
  parseSuppressed,
  recentViewCount,
  usageObserved,
  type UsageRecord,
} from '../../src/domain/skills/usage-service.ts'
import type { HomeKernel } from '../../src/kernel/home.ts'
import { makeFixture, rawWrite, USER, SYSTEM } from './write-fixture.ts'

const BASE = 1_700_000_000_000
const DAY = 86_400_000
const iso = (ms: number): string => new Date(ms).toISOString()
const dayOf = (ms: number): string => iso(ms).slice(0, 10)

function seedUsage(
  home: HomeKernel,
  key: string,
  window: string,
  count: number,
  meta: unknown,
): Promise<unknown> {
  return home.state({ kind: 'usage.bump', actor: SYSTEM, usage: [{ key, window, count, meta }] })
}

function setMeta(
  home: HomeKernel,
  key: string,
  value: string | null,
): Promise<unknown> {
  return home.state({ kind: 'meta.set', actor: SYSTEM, meta: [{ key, value }] })
}

test('usage normalize: oracle field rules, unknown passthrough, bad values, support_reads/view_days sanitization', () => {
  const now = BASE
  const valid = normalizeUsageRecord(
    {
      created_by: 'agent',
      use_count: 3,
      view_count: 4,
      patch_count: 2,
      last_used_at: '2026-12-15T10:00:00.000Z',
      last_viewed_at: '2026-12-15T10:00:00.000Z',
      last_patched_at: '2026-12-15T10:00:00.000Z',
      created_at: '2026-11-01T10:00:00.000Z',
      state: 'active',
      pinned: true,
      archived_at: null,
      view_days: { '2026-12-02': 2, '2026-12-15': 1 },
      support_reads: { 'references/a.md': 2, 'references/b.md': 1 },
      extra_future_field: { keep: true },
    },
    now,
  )
  assert.equal(valid.created_by, 'agent')
  assert.equal(valid.use_count, 3)
  assert.equal(valid.view_count, 4)
  assert.equal(valid.patch_count, 2)
  assert.equal(valid.pinned, true)
  assert.equal(valid.state, 'active')
  assert.deepEqual(valid.view_days, { '2026-12-02': 2, '2026-12-15': 1 })
  assert.deepEqual(valid.support_reads, { 'references/a.md': 2, 'references/b.md': 1 })
  assert.deepEqual((valid as unknown as Record<string, unknown>).extra_future_field, { keep: true })
  assert.equal(usageObserved(new Map([['a', valid]])), true)

  // Junk: every known field falls back to the baseline; unknown fields still pass through.
  const junk = normalizeUsageRecord(
    {
      created_by: 7,
      use_count: -1,
      view_count: '4',
      patch_count: Number.NaN,
      last_used_at: 'not-a-date',
      last_viewed_at: '2026-12-02T10:00:00.000Z',
      last_patched_at: 123,
      created_at: 'nope',
      state: 'weird',
      pinned: 'yes',
      archived_at: 'garbage',
      quality_score: 0.5,
      quality_warn: true,
      feedback_score: 0.25,
      feedback_warn: false,
      support_reads: { 'ok.md': 2, '../escape.md': 9, 'neg.md': -1, '': 1, 'str.md': '3', [`${'x'.repeat(201)}.md`]: 1 },
      view_days: { '2026-12-02': 1, bad: 2, '2026-12-03': -1, '2026-12-04': 1.5, '2026-12-05': 3 },
      keep_me: 'yes',
    },
    now,
  )
  assert.equal(junk.created_by, null)
  assert.equal(junk.use_count, 0)
  assert.equal(junk.view_count, 0)
  assert.equal(junk.patch_count, 0)
  assert.equal(junk.last_used_at, null)
  assert.equal(junk.last_viewed_at, '2026-12-02T10:00:00.000Z')
  assert.equal(junk.last_patched_at, null)
  assert.equal(junk.created_at, iso(now))
  assert.equal(junk.state, 'active')
  assert.equal(junk.pinned, false)
  assert.equal(junk.archived_at, null)
  assert.equal(junk.quality_score, 0.5)
  assert.equal(junk.quality_warn, true)
  assert.equal(junk.feedback_score, 0.25)
  assert.equal(junk.feedback_warn, false)
  assert.deepEqual(junk.support_reads, { 'ok.md': 2 })
  assert.deepEqual(junk.view_days, { '2026-12-02': 1, '2026-12-05': 3 })
  assert.equal((junk as unknown as Record<string, unknown>).keep_me, 'yes')

  // support_reads cap: at most 200 paths kept.
  const many: Record<string, number> = {}
  for (let i = 0; i < 205; i += 1) many[`references/f${String(i).padStart(3, '0')}.md`] = 1
  assert.equal(Object.keys(normalizeUsageRecord({ support_reads: many }, now).support_reads ?? {}).length, 200)
  // All-invalid support_reads -> absent (unknown), never {}.
  assert.equal(normalizeUsageRecord({ support_reads: { '../x': 1, 'bad': -2 } }, now).support_reads, undefined)
  // Present empty view_days is the measured-zero state; an absent field stays undefined (unknown).
  assert.deepEqual(normalizeUsageRecord({ view_days: {} }, now).view_days, {})
  assert.equal(normalizeUsageRecord({}, now).view_days, undefined)

  // view_days keeps the NEWEST 60 valid buckets; invalid keys never consume a slot.
  const daysIn: Record<string, unknown> = {}
  for (let i = 0; i < 70; i += 1) daysIn[`2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`] = i
  daysIn['9999-99'] = 5
  daysIn['2026-12-31'] = 'bad'
  const trimmed = normalizeUsageRecord({ view_days: daysIn }, now).view_days ?? {}
  assert.equal(Object.keys(trimmed).length, 60)
  assert.equal(trimmed['9999-99'], undefined)
  assert.equal(trimmed['2026-12-31'], undefined)
  assert.equal(trimmed['2026-03-14'], 69)
  assert.equal(trimmed['2026-01-11'], 10)
  assert.equal(trimmed['2026-01-10'], undefined)

  // Non-object records read as the empty baseline anchored at now.
  for (const raw of [null, undefined, [], 'x', 42]) {
    const empty = normalizeUsageRecord(raw, now)
    assert.equal(empty.view_count, 0)
    assert.equal(empty.created_at, iso(now))
    assert.deepEqual(empty.view_days, {})
  }
  assert.deepEqual(normalizeUsageRecord(undefined, now), emptyRecord(now))
  assert.deepEqual(UsageService.normalize({ view_count: 2 }, now), normalizeUsageRecord({ view_count: 2 }, now))
})

test('usage pure aggregates: recentViewCount / latestActivityAt (Date.parse) / daysSinceIso / idleDays / suppressed', () => {
  const now = Date.parse('2026-12-16T00:00:00.000Z')
  const record = normalizeUsageRecord(
    {
      created_at: '2026-11-01T00:00:00.000Z',
      last_used_at: '2026-12-15T10:00:00+08:00', // 02:00Z — lexically larger than 05:00Z
      last_viewed_at: '2026-12-15T05:00:00Z',
      view_days: { '2026-12-15': 2, '2026-12-02': 1, '2026-10-01': 9 },
      view_count: 3,
    },
    now,
  )
  // 30-day window keeps 12-15 + 12-02 (cutoff 2026-11-16), drops 2026-10-01.
  assert.equal(recentViewCount(record, 30, now), 3)
  assert.equal(recentViewCount(record, 60, now), 3)
  // Lexical order would pick the +08:00 value; Date.parse picks the later instant (05:00Z).
  assert.equal(latestActivityAt(record), '2026-12-15T05:00:00Z')
  assert.equal(idleDays(record, now), 0.7916666666666666)
  // No buckets -> null (window not measured, never zero).
  assert.equal(recentViewCount(normalizeUsageRecord({ view_count: 2 }, now), 30, now), null)
  // Absent activity -> created_at anchor; unparseable date -> 0 days.
  const idle = normalizeUsageRecord({ created_at: '2026-12-06T00:00:00.000Z' }, now)
  assert.equal(idleDays(idle, now), 10)
  assert.equal(daysSinceIso('not-a-date', '2026-12-06T00:00:00.000Z', now), 0)
  assert.equal(daysSinceIso(null, '2026-12-06T00:00:00.000Z', now), 10)
  assert.equal(latestActivityAt(normalizeUsageRecord({}, now)), null)

  // Suppressed: v1 object, legacy array, unknown future version (names preserved), malformed -> empty.
  assert.deepEqual([...parseSuppressed('{"version":1,"names":["a","b"]}').names], ['a', 'b'])
  assert.equal(parseSuppressed('{"version":1,"names":["a","b"]}').version, 1)
  assert.equal(parseSuppressed('{"version":1,"names":["a","b"]}').future, false)
  assert.deepEqual([...parseSuppressed('["x","y",3]').names], ['x', 'y'])
  assert.equal(parseSuppressed('["x","y"]').legacy, true)
  const future = parseSuppressed('{"version":99,"names":["future"]}')
  assert.deepEqual([...future.names], ['future'])
  assert.equal(future.future, true)
  assert.equal(future.version, 99)
  for (const bad of [null, '{', '"str"', '{"names":"nope"}']) assert.equal(parseSuppressed(bad).names.size, 0)
})

test('UsageService reads: all-over-legacy fallback, bad meta baseline, aggregates, suppressed, archived_at fallback', async () => {
  const f = await makeFixture()
  try {
    const svc = new UsageService(f.host)
    assert.equal(svc.enabled, true)
    // Absent record -> empty baseline (view_days {} measured; view_count 0).
    const absent = svc.usageOf('none')
    assert.equal(absent.view_count, 0)
    assert.deepEqual(absent.view_days, {})
    assert.equal(svc.hasUsage('none'), false)
    assert.equal(svc.recentViewCount('none'), 0)
    assert.equal(svc.latestActivityAt('none'), null)
    assert.equal(svc.usageObserved(), false)

    // Legacy row only -> fallback read; no view_days => recentViewCount null (unknown window).
    await seedUsage(f.home, 'skill:demo', 'legacy', 0, {
      view_count: 2,
      created_at: '2023-11-01T00:00:00.000Z',
      last_viewed_at: '2023-11-10T00:00:00.000Z',
      state: 'archived',
      extra_legacy: 'kept',
    })
    const legacy = svc.usageOf('demo')
    assert.equal(legacy.view_count, 2)
    assert.equal(legacy.state, 'archived')
    assert.equal(legacy.view_days, undefined)
    assert.equal(svc.recentViewCount('demo'), null)
    assert.equal(svc.hasUsage('demo'), true)
    assert.equal((legacy as unknown as Record<string, unknown>).extra_legacy, 'kept')
    assert.equal(svc.usageObserved(), true)
    assert.equal(svc.latestActivityAt('demo'), '2023-11-10T00:00:00.000Z')

    // window='all' wins over legacy.
    await seedUsage(f.home, 'skill:demo', 'all', 5, {
      view_count: 5,
      created_at: '2023-11-01T00:00:00.000Z',
      last_viewed_at: '2023-11-12T00:00:00.000Z',
      view_days: { '2023-11-12': 5, '2023-09-01': 1 },
    })
    const all = svc.usageOf('demo')
    assert.equal(all.view_count, 5)
    assert.equal(all.state, 'active')
    assert.equal(svc.recentViewCount('demo', 30), 5) // old 2023-09-01 bucket is outside 30d of the host clock
    assert.equal(svc.hasUsage('demo'), true)

    // Bad meta values fall back field-by-field; created_at anchors at the home clock.
    await seedUsage(f.home, 'skill:bad', 'all', 1, {
      view_count: 'nope',
      use_count: -3,
      pinned: 'yes',
      state: 'weird',
      created_at: 'bad-date',
      last_viewed_at: 'bad-date',
      archived_at: 'bad-date',
    })
    const bad = svc.usageOf('bad')
    assert.equal(bad.view_count, 0)
    assert.equal(bad.use_count, 0)
    assert.equal(bad.pinned, false)
    assert.equal(bad.state, 'active')
    assert.equal(bad.last_viewed_at, null)
    assert.equal(bad.archived_at, null)
    assert.ok(Date.parse(bad.created_at) >= BASE)

    // allUsage covers every skill with a row; window preference applied per skill.
    const map = svc.allUsage()
    assert.deepEqual([...map.keys()].sort(), ['bad', 'demo'])
    assert.equal(map.get('demo')?.view_count, 5)

    // Suppressed meta: v1 -> legacy array -> future version -> corrupt -> absent.
    assert.equal(svc.suppressed().names.size, 0)
    await setMeta(f.home, 'curator.suppressed', JSON.stringify({ version: 1, names: ['bundled-old'] }))
    assert.deepEqual([...svc.suppressed().names], ['bundled-old'])
    await setMeta(f.home, 'curator.suppressed', JSON.stringify(['x', 'y']))
    assert.deepEqual([...svc.suppressed().names], ['x', 'y'])
    assert.equal(svc.suppressed().legacy, true)
    await setMeta(f.home, 'curator.suppressed', JSON.stringify({ version: 99, names: ['future'] }))
    assert.deepEqual([...svc.suppressed().names], ['future'])
    assert.equal(svc.suppressed().future, true)
    await setMeta(f.home, 'curator.suppressed', '{broken')
    assert.equal(svc.suppressed().names.size, 0)
    await setMeta(f.home, 'curator.suppressed', null)
    assert.equal(svc.suppressed().names.size, 0)

    // archived_at fallback: a real skill.archive tx supplies the stamp when the usage record lacks it.
    await rawWrite(f, 'skills/arch/SKILL.md', '---\nname: arch\ndescription: "arch"\n---\n\n# arch\n')
    const built = f.archive.planArchive({ skillId: 'arch', actor: USER, origin: 'user' })
    assert.ok(built.plan !== undefined)
    await f.home.apply(built.plan)
    const archiveTx = f.home.read((r) => r.listTx({ kind: 'skill.archive', limit: 5 })[0])
    assert.ok(archiveTx !== null)
    const fallbackIso = iso(archiveTx!.at)
    // No usage record at all -> archived_at from the archive tx, state stays usage-owned (active baseline).
    assert.equal(svc.usageOf('arch').archived_at, fallbackIso)
    // Usage record says archived but has no archived_at -> fallback fills it.
    await seedUsage(f.home, 'skill:arch', 'all', 0, { state: 'archived', archived_at: null, created_at: iso(BASE) })
    assert.equal(svc.usageOf('arch').archived_at, fallbackIso)
    // Usage record with an explicit archived_at wins over the tx.
    await seedUsage(f.home, 'skill:arch', 'all', 0, { state: 'archived', archived_at: '2023-10-01T00:00:00.000Z', created_at: iso(BASE) })
    assert.equal(svc.usageOf('arch').archived_at, '2023-10-01T00:00:00.000Z')
    assert.equal(svc.allUsage().get('arch')?.archived_at, '2023-10-01T00:00:00.000Z')
  } finally {
    await f.close()
  }
})

test('usage.bump writes: create/view/support/patch/use/archive/restore, batch, legacy merge, CAS retry, disabled, sessionScoped', async () => {
  const f = await makeFixture()
  try {
    const svc = new UsageService(f.host)
    const at = BASE
    // markCreated: non-foreground -> created_by='agent', no patch bump, measured empty window.
    let r = await svc.markCreated('demo', { origin: 'background_review', at })
    assert.equal(r.written, true)
    let rec = svc.usageOf('demo')
    assert.equal(rec.created_by, 'agent')
    assert.equal(rec.patch_count, 0)
    assert.equal(rec.view_count, 0)
    assert.equal(rec.created_at, iso(at))
    assert.deepEqual(rec.view_days, {})
    assert.equal(r.txId !== undefined, true)
    const createdTx = f.home.read((rd) => rd.getTx(r.txId!))
    assert.equal(createdTx?.kind, 'usage.bump')
    assert.equal(createdTx?.class, 'B')
    // Re-creating with a foreground origin changes nothing -> noop (no rev bump).
    const revBefore = f.home.revision()
    r = await svc.markCreated('demo', { origin: 'foreground', at })
    assert.deepEqual([r.written, r.reason], [false, 'noop'])
    assert.equal(f.home.revision(), revBefore)
    // Foreground origin -> created_by stays null; callers may pass agentCreated explicitly for
    // non-model origins (e.g. a user/command create must not be branded 'agent').
    await rawWrite(f, 'skills/plain/SKILL.md', '---\nname: plain\ndescription: "plain"\n---\n\n# plain\n')
    await svc.markCreated('plain', { origin: 'user', agentCreated: false, at })
    assert.equal(svc.usageOf('plain').created_by, null)
    // Old formula: any non-foreground origin (model tool frames: background_review) -> 'agent'.
    await rawWrite(f, 'skills/fg/SKILL.md', '---\nname: fg\ndescription: "fg"\n---\n\n# fg\n')
    await svc.markCreated('fg', { origin: 'foreground', at })
    assert.equal(svc.usageOf('fg').created_by, null)
    await rawWrite(f, 'skills/bg/SKILL.md', '---\nname: bg\ndescription: "bg"\n---\n\n# bg\n')
    await svc.markCreated('bg', { origin: 'background_review', at })
    assert.equal(svc.usageOf('bg').created_by, 'agent')

    // View bump: view_count+1, last_viewed_at, UTC day bucket; old bucket outside 60d pruned.
    await seedUsage(f.home, 'skill:demo', 'all', 0, {
      created_by: 'agent',
      view_count: 1,
      created_at: iso(at - 100 * DAY),
      view_days: { [dayOf(at - 100 * DAY)]: 4, [dayOf(at - 5 * DAY)]: 1 },
    })
    r = await svc.bumpView('demo', { at, actor: USER })
    assert.equal(r.written, true)
    rec = svc.usageOf('demo')
    assert.equal(rec.view_count, 2)
    assert.equal(rec.last_viewed_at, iso(at))
    assert.equal(rec.view_days?.[dayOf(at)], 1)
    assert.equal(rec.view_days?.[dayOf(at - 5 * DAY)], 1)
    assert.equal(rec.view_days?.[dayOf(at - 100 * DAY)], undefined)
    // Second view on a later day.
    await svc.bumpView('demo', { at: at + DAY })
    rec = svc.usageOf('demo')
    assert.equal(rec.view_count, 3)
    assert.equal(rec.view_days?.[dayOf(at + DAY)], 1)
    assert.equal(svc.recentViewCount('demo', 30), 3)

    // Support read: support_reads[rel]+1, last_viewed_at updated, view_count untouched.
    r = await svc.bumpSupportRead('demo', 'references/a.md', { at: at + 2 * DAY })
    assert.equal(r.written, true)
    rec = svc.usageOf('demo')
    assert.equal(rec.view_count, 3)
    assert.deepEqual(rec.support_reads, { 'references/a.md': 1 })
    assert.equal(rec.last_viewed_at, iso(at + 2 * DAY))
    await svc.bumpSupportRead('demo', 'references/a.md', { at: at + 2 * DAY })
    assert.equal(svc.usageOf('demo').support_reads?.['references/a.md'], 2)
    assert.equal((await svc.bumpSupportRead('demo', '', { at })).reason, 'noop')

    // patch / use counters.
    await svc.bumpPatch('demo', { at: at + 3 * DAY })
    await svc.bumpUse('demo', { at: at + 3 * DAY })
    rec = svc.usageOf('demo')
    assert.equal(rec.patch_count, 1)
    assert.equal(rec.last_patched_at, iso(at + 3 * DAY))
    assert.equal(rec.use_count, 1)
    assert.equal(rec.last_used_at, iso(at + 3 * DAY))

    // Batch: two skills, one B tx; unknown fields survive the RMW; `count` mirrors view_count.
    const rev = f.home.revision()
    r = await svc.apply(
      [
        { kind: 'view', skillId: 'demo', at: at + 4 * DAY },
        { kind: 'view', skillId: 'demo', at: at + 4 * DAY },
        { kind: 'support', skillId: 'demo', rel: 'references/b.md', at: at + 4 * DAY },
        { kind: 'patch', skillId: 'other', at: at + 4 * DAY },
      ],
      { actor: USER },
    )
    assert.equal(r.written, true)
    assert.equal(r.ops, 2)
    assert.equal(f.home.revision(), rev + 1)
    rec = svc.usageOf('demo')
    assert.equal(rec.view_count, 5)
    assert.equal(rec.view_days?.[dayOf(at + 4 * DAY)], 2)
    assert.deepEqual(rec.support_reads, { 'references/a.md': 2, 'references/b.md': 1 })
    assert.equal(svc.usageOf('other').patch_count, 1)
    assert.equal(svc.usageOf('other').view_count, 0)

    // Archive/restore transitions; archiving never bumps patch.
    const patchesBefore = svc.usageOf('demo').patch_count
    r = await svc.markArchived('demo', { at: at + 5 * DAY })
    assert.equal(r.written, true)
    rec = svc.usageOf('demo')
    assert.equal(rec.state, 'archived')
    assert.equal(rec.archived_at, iso(at + 5 * DAY))
    assert.equal(rec.patch_count, patchesBefore)
    r = await svc.markArchived('demo', { at: at + 5 * DAY })
    assert.deepEqual([r.written, r.reason], [false, 'noop'])
    r = await svc.markRestored('demo', { at: at + 6 * DAY })
    assert.equal(r.written, true)
    rec = svc.usageOf('demo')
    assert.equal(rec.state, 'active')
    assert.equal(rec.archived_at, null)

    // Creation-free observation (old observeRead/recordSupportRead) never mints a record.
    assert.deepEqual(await svc.bumpView('ghost', { create: false, at }), { written: false, reason: 'missing' })
    assert.deepEqual(await svc.bumpSupportRead('ghost', 'references/a.md', { create: false, at }), { written: false, reason: 'missing' })
    assert.equal(svc.hasUsage('ghost'), false)
    // Missing-record transitions are no-ops, not records.
    assert.deepEqual([(await svc.markArchived('ghost', { at })).reason, (await svc.markRestored('ghost', { at })).reason], ['missing', 'missing'])
    assert.equal(svc.hasUsage('ghost'), false)

    // Legacy-only record + bump: merged record lands in window='all' (legacy row untouched), read prefers all.
    await seedUsage(f.home, 'skill:old', 'legacy', 0, {
      view_count: 2,
      created_at: iso(at - 30 * DAY),
      view_days: { [dayOf(at - 2 * DAY)]: 2 },
      extra_field: 'kept',
      last_viewed_at: iso(at - 2 * DAY),
    })
    const legacyRev = f.home.revision()
    r = await svc.bumpView('old', { at })
    assert.equal(r.written, true)
    assert.equal(f.home.revision(), legacyRev + 1)
    assert.equal(svc.usageOf('old').view_count, 3)
    assert.equal(svc.usageOf('old').view_days?.[dayOf(at - 2 * DAY)], 2)
    assert.equal(svc.usageOf('old').view_days?.[dayOf(at)], 1)
    assert.equal((svc.usageOf('old') as unknown as Record<string, unknown>).extra_field, 'kept')
    const rows = f.home.read((rd) => rd.getUsage({ prefix: 'skill:old' }))
    assert.deepEqual(rows.map((row) => row.window).sort(), ['all', 'legacy'])
    const allRow = rows.find((row) => row.window === 'all')
    assert.equal(allRow?.count, 3)
    assert.equal(allRow?.updatedTx, r.txId)
    assert.equal((allRow?.meta as Record<string, unknown>).view_count, 3)

    // Concurrent RMW: two bumps that both read the same row must both apply (STALE -> rebuild retry).
    const beforeConcurrent = svc.usageOf('old').view_count
    const [a, b] = await Promise.all([svc.bumpView('old', { at: at + DAY }), svc.bumpView('old', { at: at + DAY })])
    assert.equal(a.written, true)
    assert.equal(b.written, true)
    assert.equal(svc.usageOf('old').view_count, beforeConcurrent + 2)
  } finally {
    await f.close()
  }
})

test('UsageService switches: usage.enabled=false, sessionScoped read gate, supportReadToolNames', async () => {
  const f = await makeFixture()
  try {
    const base = new UsageService(f.host)
    await rawWrite(f, 'skills/demo/SKILL.md', '---\nname: demo\ndescription: "demo"\n---\n\n# demo\n')
    await base.markCreated('demo', { origin: 'background_review', at: BASE })
    await base.bumpView('demo', { at: BASE })

    // sessionScoped: a read observation is recorded only for an eligible session (old sessionAudited gate),
    // while write telemetry (patch) and non-scoped deployments are unaffected.
    const gated = new UsageService(f.host, { sessionScoped: true, sessionAudited: (id) => id === 'ok-session' })
    assert.equal(gated.sessionScoped, true)
    const before = base.usageOf('demo').view_count
    assert.deepEqual(await gated.bumpView('demo', { sessionId: 'other', at: BASE + DAY }), { written: false, reason: 'session-scoped' })
    assert.deepEqual(await gated.bumpView('demo', { at: BASE + DAY }), { written: false, reason: 'session-scoped' })
    assert.deepEqual(await gated.bumpSupportRead('demo', 'references/a.md', { sessionId: 'other', at: BASE + DAY }), { written: false, reason: 'session-scoped' })
    assert.equal(base.usageOf('demo').view_count, before)
    const ok = await gated.bumpView('demo', { sessionId: 'ok-session', at: BASE + DAY })
    assert.equal(ok.written, true)
    assert.equal(base.usageOf('demo').view_count, before + 1)
    // Write telemetry is not a session observation: not gated.
    assert.equal((await gated.bumpPatch('demo', { at: BASE + DAY })).written, true)

    // Config-driven scoped with no probe: fail-closed skip (old probe answers false without tools).
    f.config['skills.usage.sessionScoped'] = true
    const scopedNoProbe = new UsageService(f.host)
    assert.equal(scopedNoProbe.sessionScoped, true)
    assert.deepEqual(await scopedNoProbe.bumpView('demo', { sessionId: 'ok-session', at: BASE + 2 * DAY }), { written: false, reason: 'session-scoped' })
    f.config['skills.usage.sessionScoped'] = false

    // supportReadToolNames default ['read'] and config override; exposed for the platform classifier.
    assert.deepEqual([...base.supportReadToolNames], ['read'])
    f.config['skills.usage.supportReadToolNames'] = ['read', 'file_read']
    assert.deepEqual([...new UsageService(f.host).supportReadToolNames], ['read', 'file_read'])
    f.config['skills.usage.supportReadToolNames'] = ['bad', 3]
    assert.deepEqual([...new UsageService(f.host).supportReadToolNames], ['read'])

    // usage.enabled=false: reads present the empty baseline / empty maps; writes are disabled no-ops.
    f.config['skills.usage.enabled'] = false
    const off = new UsageService(f.host)
    assert.equal(off.enabled, false)
    assert.equal(off.usageOf('demo').view_count, 0)
    assert.equal(off.allUsage().size, 0)
    assert.equal(off.hasUsage('demo'), false)
    assert.equal(off.usageObserved(), false)
    assert.equal(off.recentViewCount('demo'), 0)
    assert.equal(off.latestActivityAt('demo'), null)
    const rev = f.home.revision()
    assert.deepEqual(await off.bumpView('demo', { at: BASE }), { written: false, reason: 'disabled' })
    assert.deepEqual(await off.markCreated('new-skill', { at: BASE }), { written: false, reason: 'disabled' })
    assert.deepEqual(await off.markArchived('demo', { at: BASE }), { written: false, reason: 'disabled' })
    assert.equal(f.home.revision(), rev)
    assert.equal(off.hasUsage('new-skill'), false)
    // Constructor override wins over config (rows/G4 can construct a disabled service explicitly).
    f.config['skills.usage.enabled'] = true
    assert.equal(new UsageService(f.host, { enabled: false }).enabled, false)
    assert.equal(new UsageService(f.host, { enabled: true }).enabled, true)
  } finally {
    await f.close()
  }
})

test('UsageService live-tree truth: a live skill reads active even with a stale archived usage mirror (P1 restore regression)', async () => {
  const f = await makeFixture()
  try {
    const svc = new UsageService(f.host)
    await rawWrite(f, 'skills/live/SKILL.md', '---\nname: live\ndescription: "live"\n---\n\n# live\n')
    // Model `skill_manage delete` writes state=archived to the usage mirror; a later restore makes
    // the skill live again without rewriting that row (before the fix). Live tree is authoritative.
    await seedUsage(f.home, 'skill:live', 'all', 0, { state: 'archived', archived_at: '2023-10-01T00:00:00.000Z', created_at: iso(BASE) })
    const live = svc.usageOf('live')
    assert.equal(live.state, 'active')
    assert.equal(live.archived_at, null)
    assert.equal(svc.allUsage().get('live')?.state, 'active')
    assert.equal(svc.allUsage().get('live')?.archived_at, null)
    // A record for a non-live skill keeps its stored archive state (legacy sidecar semantics).
    await seedUsage(f.home, 'skill:gone', 'all', 0, { state: 'archived', archived_at: '2023-10-02T00:00:00.000Z', created_at: iso(BASE) })
    assert.equal(svc.usageOf('gone').state, 'archived')
    assert.equal(svc.usageOf('gone').archived_at, '2023-10-02T00:00:00.000Z')
    assert.equal(svc.allUsage().get('gone')?.state, 'archived')
  } finally {
    await f.close()
  }
})
