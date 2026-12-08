// @tier pre-tag
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import { nodeEvolutionIo, transactIo, type EvolutionIoLike, type EvolutionPlanAppliedEvent } from '@deepseek-ai/dsh-evolution-core'
import { ACTIVITY_FILE_VERSION, DEFAULT_MAX_ITEMS, REVIEW_TEXT_PREVIEW_CHARS, activityFile, apply, applyActivityEvent, applyReviewActivityEvent, loadActivityState, parseActivityContent, parseActivityReviews, serializeActivity, type EvolutionActivityRecord } from '../src/index.ts'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

const loadActivity = async (root: string, io: EvolutionIoLike): Promise<EvolutionActivityRecord[]> => (await loadActivityState(root, io)).records

function payload(overrides: Partial<EvolutionPlanAppliedEvent> = {}): EvolutionPlanAppliedEvent {
  return {
    sessionId: 'session-a',
    planId: 'plan-1',
    policyFingerprint: 'fp-1',
    memoryApplied: 1,
    skillApplied: 2,
    rejectedOps: 3,
    evidenceQuotes: 4,
    estimatedInputChars: 5000,
    ...overrides,
  }
}


/** Poll until the sidecar contains `lastPlanId` (io write lock retries at 50ms). */
async function pollUntil(root: string, lastPlanId: string, timeoutMs = 8_000): Promise<EvolutionActivityRecord[]> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const items = await loadActivity(join(root, 'evolution'), nodeEvolutionIo())
    if (items.some(item => item.planId === lastPlanId) || Date.now() > deadline) return items
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

/** In-memory backend. With `withTransact` it serializes RMW like the node file
 * lock — each task delays inside the lock, so interleaving would be certain
 * without it. */
function fakeIo(withTransact: boolean): EvolutionIoLike {
  let content: string | null = null
  let tail: Promise<unknown> = Promise.resolve()
  const io: EvolutionIoLike = {
    readText: async () => {
      await new Promise(resolve => setTimeout(resolve, 5))
      return content
    },
    writeText: async (_path, next) => {
      await new Promise(resolve => setTimeout(resolve, 5))
      content = next
    },
    remove: async () => {
      content = null
    },
    list: async () => [],
    exists: async () => content !== null,
    rename: async () => {},
    copy: async () => {},
  }
  if (withTransact) {
    io.transact = (_path, task) => {
      // Backend lock: serialize task entry, then run the RMW inside it.
      const run = tail.then(async () => {
        const next = await task(content)
        if (next === null) content = null
        else content = next
      })
      tail = run.then(() => undefined, () => undefined)
      return run
    }
  }
  return io
}

function serialize(items: EvolutionActivityRecord[]): string {
  return JSON.stringify({ version: ACTIVITY_FILE_VERSION, items }, null, 2)
}

describe('evolution-activity store', () => {
  it('still reads a v2 review record without the new fields', () => {
    const raw = JSON.stringify({ version: 2, items: [], reviews: [{ reviewId: 'old', sessionId: 's1', kind: 'memory', status: 'completed', finalText: 'old', actions: [], at: 1, startedAt: 1, finishedAt: 2 }] })
    const review = parseActivityReviews(raw)[0]
    expect(review).toMatchObject({ reviewId: 'old', kind: 'memory', status: 'completed' })
    expect(review?.taskId).toBeUndefined()
    expect(review?.partialReason).toBeUndefined()
  })

  it('keeps v3 review task fields and partial reason on the sidecar', () => {
  const events = applyReviewActivityEvent([], {
    version: 1,
    reviewId: 'r1',
    taskId: 't1',
    sessionId: 's1',
    kind: 'skill',
    status: 'partial',
    toolMode: 'ptc',
    preset: 'cordis',
    trigger: { reason: 'cadence', toolCalls: 3, userChars: 10, assistantChars: 20 },
    finalText: 'half done',
    requests: 2,
    toolCalls: 4,
    waitCount: 1,
    hitRoundLimit: true,
    report: { summary: 'partial report', memoryChanged: false, skillsChanged: ['probe'], unresolved: ['left'] },
    partialReason: 'max tool calls reached before review_done',
    trace: [{ round: 1, durationMs: 5, firstTokenMs: 2, toolWaitMs: 0, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, outcome: 'ok' }],
    cacheMiss: true,
    actions: [],
    startedAt: 1,
    finishedAt: 2,
  }, 10)
  const record = events[0]!
  expect(record).toMatchObject({ taskId: 't1', kind: 'skill', status: 'partial', toolMode: 'ptc', preset: 'cordis', requests: 2, toolCalls: 4, waitCount: 1, hitRoundLimit: true, partialReason: 'max tool calls reached before review_done', cacheMiss: true })
  expect(record.trace?.[0]).toMatchObject({ round: 1, inputTokens: 10, cacheReadTokens: 0, outcome: 'ok' })
  expect(parseActivityReviews(serializeActivity([], events))[0]).toMatchObject({ taskId: 't1', status: 'partial', toolMode: 'ptc', preset: 'cordis', waitCount: 1, cacheMiss: true })
  expect(parseActivityReviews(serializeActivity([], events))[0]?.trace?.[0]?.outcome).toBe('ok')
})

  it('leaves the trace and cacheMiss absent on records that never carried them', () => {
    const [record] = applyReviewActivityEvent([], {
      version: 1,
      reviewId: 'review-no-trace',
      sessionId: 'session-a',
      kind: 'memory',
      status: 'completed',
      trigger: { reason: 'cadence', toolCalls: 0, userChars: 10, assistantChars: 10 },
      finalText: 'done',
      actions: [],
      startedAt: 1,
      finishedAt: 2,
    }, 10, 3)
    expect(record).toBeDefined()
    expect(record && 'trace' in record).toBe(false)
    expect(record && 'cacheMiss' in record).toBe(false)
  })

  it('folds plan-applied payloads into a bounded record list (pure fold)', () => {
    let items: EvolutionActivityRecord[] = []
    items = applyActivityEvent(items, payload(), 20, 100)
    items = applyActivityEvent(items, payload({ planId: 'plan-2', sessionId: 'session-b' }), 20, 200)
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ sessionId: 'session-a', planId: 'plan-1', memoryApplied: 1, at: 100 })
    // Cap drops the OLDEST records, keeping the recent window.
    items = applyActivityEvent(items, payload({ planId: 'plan-3' }), 2, 300)
    expect(items.map(item => item.planId)).toEqual(['plan-2', 'plan-3'])
  })

  it('keeps staged ops as a separate activity dimension (P1-05)', () => {
    const [record] = applyActivityEvent([], payload({ stagedOps: 2 }), 20, 100)
    expect(record).toMatchObject({ memoryApplied: 1, skillApplied: 2, rejectedOps: 3, stagedOps: 2 })
  })

  it('bounds the review preview while preserving the full text length', () => {
    const text = 'x'.repeat(REVIEW_TEXT_PREVIEW_CHARS + 500)
    const [record] = applyReviewActivityEvent([], {
      version: 1,
      reviewId: 'review-bounded',
      sessionId: 'session-a',
      kind: 'memory',
      status: 'completed',
      trigger: { reason: 'cadence', toolCalls: 0, userChars: 10, assistantChars: 10 },
      finalText: text,
      actions: [],
      startedAt: 1,
      finishedAt: 2,
    }, 200, 3)
    expect(record?.finalText).toHaveLength(REVIEW_TEXT_PREVIEW_CHARS)
    expect(record?.finalTextChars).toBe(text.length)
  })


  it('keeps the legacy branchSessionId read path without producing it', () => {
    const [record] = applyReviewActivityEvent([], {
      version: 1,
      reviewId: 'legacy-review',
      sessionId: 'session-a',
      branchSessionId: 'session-old',
      kind: 'skill',
      status: 'completed',
      trigger: { reason: 'branch', toolCalls: 1, userChars: 1, assistantChars: 1 },
      finalText: 'done',
      actions: [],
      startedAt: 1,
      finishedAt: 2,
    }, 200, 3)
    expect(record?.branchSessionId).toBe('session-old')
  })

  it('persists every emitted plan-applied payload across driver restarts (A1 replacement read path)', { timeout: 20_000 }, async () => {
    const root = await tempHome('dsh-activity-')
    const first = new Context()
    await first.plugin(EvolutionIoRegistry)
    await first.plugin(NodeIo)
    await first.plugin(apply, { maxItems: 10 })
    first.emit('evolution/plan-applied', payload())
    first.emit('evolution/plan-applied', payload({ planId: 'plan-2', sessionId: 'session-b', policyFingerprint: undefined }))
    await pollUntil(root, 'plan-2')
    await first.fiber.dispose()

    // Driver restart (new context over the same DSH_HOME) must MERGE with
    // the existing sidecar, never overwrite it — the store is the durable
    // replacement for the retired session projection.
    const second = new Context()
    await second.plugin(EvolutionIoRegistry)
    await second.plugin(NodeIo)
    await second.plugin(apply, { maxItems: 10 })
    second.emit('evolution/plan-applied', payload({ planId: 'plan-3', sessionId: 'session-c' }))
    await pollUntil(root, 'plan-3')
    await second.fiber.dispose()

    // The driver persists under $DSH_HOME/evolution (evolutionHome()).
    const items = await loadActivity(join(root, 'evolution'), nodeEvolutionIo())
    expect(items.map(item => item.planId)).toEqual(['plan-1', 'plan-2', 'plan-3'])
    expect(items[0]).toMatchObject({
      sessionId: 'session-a',
      policyFingerprint: 'fp-1',
      memoryApplied: 1,
      skillApplied: 2,
      rejectedOps: 3,
    })
    expect(typeof items[0]?.at).toBe('number')
    // Versioned on-disk shape.
    const raw = JSON.parse(await readFile(join(root, 'evolution', 'activity.json'), 'utf8')) as { version?: number }
    expect(raw.version).toBe(ACTIVITY_FILE_VERSION)
  })

  // W9/02-P1.3: the review branch used to call transactIo directly while the plan branch went
  // through the home fence. Both are read-modify-write over the same file, so a review written
  // while another plane appended a plan could drop it. Both events now fold through ONE writer.
  it('W9/02-P1.3: BOTH activity events take the home fence', { timeout: 20_000 }, async () => {
    const root = await tempHome('dsh-activity-fence-')
    const fenced = vi.fn(async (body: () => Promise<void>) => { await body() })
    const ctx = new Context()
    ctx.provide('evolutionMutationAuthority', { homeFence: { run: fenced } })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(apply, { maxItems: 10 })
    ctx.emit('evolution/plan-applied', payload())
    ctx.emit('evolution/review-completed', {
      version: 1,
      reviewId: 'review-1',
      sessionId: 'session-a',
      kind: 'skill',
      status: 'completed',
      trigger: { reason: 'branch', toolCalls: 1, userChars: 1, assistantChars: 1 },
      finalText: 'done',
      actions: [],
      startedAt: 1,
      finishedAt: 2,
    })
    await vi.waitFor(() => { expect(fenced).toHaveBeenCalledTimes(2) }, { timeout: 8_000 })
    await ctx.fiber.dispose()
    // The fence must have wrapped a real write, not just been called: the plan record is on disk.
    const items = await loadActivity(join(root, 'evolution'), nodeEvolutionIo())
    expect(items.some(item => item.planId === 'plan-1')).toBe(true)
  })

  it('caps the sidecar at maxItems and tolerates a malformed file', { timeout: 20_000 }, async () => {
    const root = await tempHome('dsh-activity-cap-')
    // Malformed sidecar reads as empty instead of crashing the driver.
    await nodeEvolutionIo().writeText(activityFile(join(root, 'evolution')), '{not json')
    expect(await loadActivity(join(root, 'evolution'), nodeEvolutionIo())).toEqual([])

    const ctx = new Context()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(apply, { maxItems: 2 })
    ctx.emit('evolution/plan-applied', payload({ planId: 'p1' }))
    ctx.emit('evolution/plan-applied', payload({ planId: 'p2' }))
    ctx.emit('evolution/plan-applied', payload({ planId: 'p3' }))
    // maxItems=2: the fold keeps the most recent two; the sidecar never
    // grows past the cap, so poll for the steady-state 2 records. V5-30:
    // poll the LAST emitted plan (p3) — 'plan-2' was a leftover name that
    // never matched (p2 is quickly superseded) and burned the full 8s
    // deadline before asserting.
    const items = await pollUntil(root, 'plan-3')
    expect(items.map(item => item.planId)).toEqual(['p2', 'p3'])


  })

  it('does nothing (no throw) without an evolution IO provider', async () => {
    const ctx = new Context()
    await ctx.plugin(apply, {})
    ctx.emit('evolution/plan-applied', payload())
    await new Promise(resolve => setTimeout(resolve, 10))
    await ctx.fiber.dispose()
  })

  it('concurrent folds inside transact never drop a record (N-4)', async () => {
    const io = fakeIo(true)
    const file = activityFile('root')
    // Two "processes" fold concurrently: each reads inside the backend lock,
    // so the second sees the first's fold instead of resurrecting an empty list.
    await Promise.all([
      transactIo(io, file, async current => serialize(applyActivityEvent(parseActivityContent(current), payload({ planId: 'a1' }), 10))),
      transactIo(io, file, async current => serialize(applyActivityEvent(parseActivityContent(current), payload({ planId: 'b1' }), 10))),
    ])
    const items = parseActivityContent(await io.readText(file))
    expect(items.map(item => item.planId).sort()).toEqual(['a1', 'b1'])
  })

  it('falls back to plain read+write when the backend has no transact (N-4)', async () => {
    const io = fakeIo(false)
    const file = activityFile('root')
    await transactIo(io, file, async current => serialize(applyActivityEvent(parseActivityContent(current), payload(), 10)))
    expect(await io.readText(file)).toContain('plan-1')
  })
  it('clamps a non-positive maxItems so the sidecar stays bounded (rc.42 regression)', () => {

    // slice(-0) keeps EVERYTHING: a zero cap used to disable the window.

    let items: EvolutionActivityRecord[] = []

    items = applyActivityEvent(items, payload({ planId: 'p1' }), 0, 100)

    items = applyActivityEvent(items, payload({ planId: 'p2' }), 0, 200)

    expect(items.map(item => item.planId)).toEqual(['p2'])

  })

  it('falls back to the default bound when maxItems is not finite (S6.4)', () => {

    // slice(-NaN) keeps EVERYTHING: a NaN cap would disable the window just
    // like a zero cap. The fold falls back to DEFAULT_MAX_ITEMS so the sidecar
    // never loses its bound. The apply() warn owns the diagnostic for NaN config.
    let items: EvolutionActivityRecord[] = []

    items = applyActivityEvent(items, payload({ planId: 'p1' }), Number.NaN, 100)

    items = applyActivityEvent(items, payload({ planId: 'p2' }), Number.POSITIVE_INFINITY, 200)

    expect(items.map(item => item.planId)).toEqual(['p1', 'p2'])

    // Both record exactly the DEFAULT_MAX_ITEMS window (bounded, not everything).
    for (let i = 0; i < DEFAULT_MAX_ITEMS + 5; i += 1) {
      items = applyActivityEvent(items, payload({ planId: `p${i}` }), Number.NaN, 300 + i)
    }
    expect(items).toHaveLength(DEFAULT_MAX_ITEMS)
  })

  it('a NaN maxItems config keeps the driver bounded instead of disabling the window (S6.4)', { timeout: 20_000 }, async () => {
    const root = await tempHome('dsh-activity-nan-')
    const ctx = new Context()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // `typeof NaN === 'number'` so schemastery accepts it; apply must warn and
    // fall back to the default bound rather than disable the window.
    await ctx.plugin(apply, { maxItems: Number.NaN })
    ctx.emit('evolution/plan-applied', payload({ planId: 'n1' }))
    ctx.emit('evolution/plan-applied', payload({ planId: 'n2' }))
    ctx.emit('evolution/plan-applied', payload({ planId: 'n3' }))
    const items = await pollUntil(root, 'n3')
    expect(items.map(item => item.planId)).toEqual(['n1', 'n2', 'n3'])
    await ctx.fiber.dispose()
  })

  it('V4-42: a zero maxItems warns and clamps to 1 in the programmatic assembly path', async () => {
    await tempHome('dsh-activity-zero-')
    const ctx = new Context()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    const warnSpy = vi.spyOn(ctx.logger, 'warn')
    // Direct assembly bypasses the schema `.min(1)`; the apply() clamp must
    // warn loudly (a zero cap would disable the retention window).
    await ctx.plugin(apply, { maxItems: 0 })
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('maxItems'))
    warnSpy.mockRestore()
    // The fold still caps at one record.
    let items: EvolutionActivityRecord[] = []
    items = applyActivityEvent(items, payload({ planId: 'p1' }), 0, 100)
    items = applyActivityEvent(items, payload({ planId: 'p2' }), 0, 200)
    expect(items.map(item => item.planId)).toEqual(['p2'])
    await ctx.fiber.dispose()
  })

  it('F-304: serializeActivity is the single-source envelope writers share (round-trips with the reader)', () => {
    const items: EvolutionActivityRecord[] = [
      { sessionId: 's-a', planId: 'p-1', memoryApplied: 1, skillApplied: 2, rejectedOps: 0, at: 123 },
    ]
    const raw = serializeActivity(items)
    // The versioned envelope is the one format the apply() listener emits.
    expect(JSON.parse(raw)).toEqual({ version: ACTIVITY_FILE_VERSION, items })
    // The matching reader decodes it back to the same records (no drift).
    expect(parseActivityContent(raw)).toEqual(items)
  })

  it('V6-10: folds the execution-failure dimension so a 0/0 plan is not a clean record (0.3.36)', () => {
    const items = applyActivityEvent([], payload({ executionFailures: 3, executionError: 'staged (approval)' }), DEFAULT_MAX_ITEMS, 1000)
    expect(items[0]?.executionFailures).toBe(3)
    expect(items[0]?.executionError).toBe('staged (approval)')
    // A payload without the dimension (pre-0.3.36 event shapes) stays clean.
    const plain = applyActivityEvent([], payload(), DEFAULT_MAX_ITEMS, 1000)
    expect(plain[0]?.executionFailures).toBeUndefined()
    expect(plain[0]?.executionError).toBeUndefined()
  })

  it('H-05: every absent optional field leaves its key ABSENT (uniform conditional spread)', () => {
    // All optional fields undefined: the folded record must carry NONE of the
    // optional keys — `'x' in record` is now symmetric across the whole
    // optional surface (previously policyFingerprint/evidenceQuotes/
    // estimatedInputChars were assigned unconditionally as undefined).
    const record = applyActivityEvent([], {
      sessionId: 's',
      planId: 'p',
      memoryApplied: 0,
      skillApplied: 0,
      rejectedOps: 0,
    }, DEFAULT_MAX_ITEMS, 7)
    expect(record).toHaveLength(1)
    const item = record[0]!
    for (const key of ['policyFingerprint', 'skippedUnread', 'executionFailures', 'executionError', 'evidenceQuotes', 'estimatedInputChars']) {
      expect(key in item, `${key} should be absent`).toBe(false)
    }
    // Present values keep their keys (and their key names exactly).
    const full = applyActivityEvent([], payload({
      executionFailures: 1,
      executionError: 'boom',
    }), DEFAULT_MAX_ITEMS, 8)[0]!
    expect('policyFingerprint' in full).toBe(true)
    expect('evidenceQuotes' in full).toBe(true)
    expect('estimatedInputChars' in full).toBe(true)
    expect('executionFailures' in full).toBe(true)
    expect('executionError' in full).toBe(true)
  })


  it('P2-14: the skippedUnread dimension folds into the record and round-trips through the sidecar', () => {
    // Before the fix the fold dropped the R-03 dimension (and the reader would
    // not have kept it either), so a plan whose ops were ALL skipped persisted
    // as a clean "0 accepted / 0 rejected" record.
    const skipped = payload({ memoryApplied: 0, skillApplied: 0, rejectedOps: 0, skippedUnread: 2 })
    const folded = applyActivityEvent([], skipped, DEFAULT_MAX_ITEMS, 1000)
    expect(folded[0]?.skippedUnread).toBe(2)
    expect(parseActivityContent(serializeActivity(folded))[0]?.skippedUnread).toBe(2)
    // A payload without the dimension keeps the key ABSENT (H-05 invariant).
    const plain = applyActivityEvent([], payload(), DEFAULT_MAX_ITEMS, 1000)
    expect('skippedUnread' in plain[0]!).toBe(false)
  })

  it('P2-14: a plan-applied carrying skippedUnread=2 persists the dimension end to end', { timeout: 20_000 }, async () => {
    const root = await tempHome('dsh-activity-skip-')
    const ctx = new Context()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(apply, { maxItems: 10 })
    ctx.emit('evolution/plan-applied', payload({ memoryApplied: 0, skillApplied: 0, rejectedOps: 0, skippedUnread: 2 }))
    const items = await pollUntil(root, 'plan-1')
    expect(items[0]).toMatchObject({ memoryApplied: 0, skillApplied: 0, rejectedOps: 0, skippedUnread: 2 })
    await ctx.fiber.dispose()
  })
  it('D: a hand-edited sidecar entry with a non-numeric evidence-class field is DROPPED, like its siblings', () => {
    // The read barrier validates every optional count; the newest dimension must not be the one
    // field that reaches a report as a raw string.
    const base = applyActivityEvent([], payload(), DEFAULT_MAX_ITEMS, 1000)[0]!
    const poisoned = { ...base, evidenceClassReports: 'not-a-number' } as unknown as typeof base
    expect(parseActivityContent(serializeActivity([poisoned]))).toEqual([])
    // Control: the same shape with its sibling field is dropped too (the discipline is uniform).
    expect(parseActivityContent(serializeActivity([{ ...base, evidenceQuotes: 'not-a-number' } as unknown as typeof base]))).toEqual([])
    // A finite number still parses.
    expect(parseActivityContent(serializeActivity([{ ...base, evidenceClassReports: 2 }]))[0]?.evidenceClassReports).toBe(2)
  })
  it('A1-08: a sidecar from a NEWER schema is reported as newer, not as unparsable', { timeout: 20_000 }, async () => {
    const root = await tempHome('dsh-activity-newer-')
    const file = activityFile(join(root, 'evolution'))
    const original = JSON.stringify({ version: ACTIVITY_FILE_VERSION + 1, items: [] })
    await nodeEvolutionIo().writeText(file, original)
    const ctx = new Context()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    const warnSpy = vi.spyOn(ctx.logger, 'warn')
    await ctx.plugin(apply, { maxItems: 10 })
    ctx.emit('evolution/plan-applied', payload({ planId: 'after-newer' }))
    const items = await pollUntil(root, 'after-newer')
    expect(items.map(item => item.planId)).toEqual(['after-newer'])
    expect(await readFile(`${file}.corrupt`, 'utf8')).toBe(original)
    const warnings = warnSpy.mock.calls.map(call => String(call[0])).join('\n')
    expect(warnings).toContain('NEWER activity schema')
    expect(warnings).not.toContain('unparsable JSON')
    warnSpy.mockRestore()
    await ctx.fiber.dispose()
  })

  it('D: the evidence-class dimension folds into the record and keeps the key ABSENT when the payload omits it', { timeout: 20_000 }, async () => {
    // Phase 1 of the plan path's evidence-class rule is an OBSERVATION WINDOW, so the
    // dimension has to survive into the sidecar an operator actually reads.
    const report = applyActivityEvent([], payload({ evidenceClassReports: 2 }), DEFAULT_MAX_ITEMS, 1000)
    expect(report[0]?.evidenceClassReports).toBe(2)
    expect(parseActivityContent(serializeActivity(report))[0]?.evidenceClassReports).toBe(2)
    // A clean plan keeps the key absent (the H-05 invariant every optional field shares).
    expect('evidenceClassReports' in applyActivityEvent([], payload(), DEFAULT_MAX_ITEMS, 1000)[0]!).toBe(false)
  })

  it('P2-15: an unparsable sidecar is quarantined to .corrupt instead of being overwritten by the next event', { timeout: 20_000 }, async () => {
    const root = await tempHome('dsh-activity-corrupt-')
    const file = activityFile(join(root, 'evolution'))
    // Truncated write / hand edit — bytes that may still be recoverable.
    const original = '{"version":2,"items":[{"planId":"lost-in-the-truncation"'
    await nodeEvolutionIo().writeText(file, original)
    // The READ path stays total (readers degrade to empty, never throw)…
    expect(await loadActivity(join(root, 'evolution'), nodeEvolutionIo())).toEqual([])

    const ctx = new Context()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    const warnSpy = vi.spyOn(ctx.logger, 'warn')
    await ctx.plugin(apply, { maxItems: 10 })
    ctx.emit('evolution/plan-applied', payload({ planId: 'after-corrupt' }))
    const items = await pollUntil(root, 'after-corrupt')
    // …and the WRITE path quarantines the bytes BEFORE restarting the store,
    // so the fold-overwrite cannot destroy the only recoverable copy.
    expect(items.map(item => item.planId)).toEqual(['after-corrupt'])
    expect(await readFile(`${file}.corrupt`, 'utf8')).toBe(original)
    expect(warnSpy.mock.calls.some(call => typeof call[0] === 'string' && call[0].includes('.corrupt'))).toBe(true)
    warnSpy.mockRestore()
    await ctx.fiber.dispose()
  })

  it('P3-23 (v14): a malformed counter in a persisted entry drops that entry instead of propagating NaN', () => {
    // P3 (v15): `at` is a REQUIRED field (epoch-ms) — both fixtures carry it;
    // the malformed COUNTER remains the drop trigger under test.
    const good = { planId: 'p1', sessionId: 's1', memoryApplied: 1, skillApplied: 0, rejectedOps: 0, at: Date.now() }
    const bad = { planId: 'p2', sessionId: 's1', memoryApplied: 'two', skillApplied: 0, rejectedOps: 0, at: Date.now() }
    const parsed = parseActivityContent(JSON.stringify({ version: ACTIVITY_FILE_VERSION, items: [good, bad] }))
    expect(parsed.map(item => item.planId)).toEqual(['p1'])
  })

  it('SYS-G11-REPLAY: this reader is the SINGLE numeric validator — negative counters and non-string projection fields are dropped', () => {
    // DCR-26 / SYS-G11-REPLAY: the replay leaderboard used to re-clamp every
    // counter after this read (`count`/`countOr` in `toPlan`). The closure
    // moves that domain here, once, so a reader consumes the validated record
    // verbatim. The red case before the fix: a finite NEGATIVE counter passed
    // `Number.isFinite` and became a leaderboard plan (then got silently
    // re-clamped to 0 downstream — two validators, two stories).
    const base = { planId: 'p1', sessionId: 's1', memoryApplied: 1, skillApplied: 0, rejectedOps: 0, at: Date.now() }
    const parse = (item: Record<string, unknown>): unknown[] =>
      parseActivityContent(JSON.stringify({ version: ACTIVITY_FILE_VERSION, items: [item] }))
    expect(parse({ ...base, memoryApplied: -1 })).toEqual([])
    expect(parse({ ...base, rejectedOps: -2 })).toEqual([])
    expect(parse({ ...base, evidenceQuotes: -3 })).toEqual([])
    // The replay projection takes policyFingerprint/executionError verbatim, so
    // their domain is owned by the same boundary (a non-string is a malformed row).
    expect(parse({ ...base, policyFingerprint: 7 })).toEqual([])
    expect(parse({ ...base, executionError: { message: 'x' } })).toEqual([])
    // Control: a well-formed row (0 is a legal counter) still parses.
    expect(parse({ ...base, memoryApplied: 0, policyFingerprint: 'policy-a', executionError: 'staged' })).toHaveLength(1)
  })
})
