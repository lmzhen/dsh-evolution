// @tier pre-tag
import { expect, it } from 'vitest'
import { buildBodyView, buildFacts, buildQueuePage } from '../src/surface/merge-view.ts'
import type { MergeSnapshot } from '../src/domain/merge-snapshot.ts'

it('keeps active and last separate and uses processedPairs for terminal progress', () => {
  const active = { record: { id: 'r1', state: 'running', command: 'scan', progress: { done: 0, total: 2 }, startedAt: 1 }, meta: null, pairs: [], report: null }
  const last = { record: { id: 'r2', state: 'succeeded', command: 'scan', progress: { done: 0, total: 1 }, startedAt: 2, endedAt: 3 }, meta: null, pairs: [], report: { processedPairs: [{ pairKey: 'a\u0000b' }] } }
  const snapshot = {
    readAt: 5, queueRevision: 'x', runs: [active, last], rows: [], reports: [], report: null, history: [], bodyRefs: [],
    approval: { mergeApproval: false }, notes: [], degraded: false,
    doctor: { counts: { active: { verify: 0, pending: 0, fuse: 0, skipped: 0 }, expired: 0 }, staging: { state: 'absent', dirs: 0 }, rows: [] },
  } as never
  const facts = buildFacts(snapshot)
  expect(facts.active?.id).toBe('r1')
  expect(facts.last?.id).toBe('r2')
  expect(facts.last?.progress).toEqual({ done: 1, total: 1 })
})

it('SYS-G8-PREDICATES: the snapshot is the single counts owner — the view consumes doctor.counts', () => {
  // DCR-26 / P1-06: merge-view re-derived the four-queue/expired counts from
  // `rows` while merge-snapshot computed the identical shape into
  // doctor.counts. Two computations of one fact drift silently; the view must
  // consume the snapshot's one answer. A fixture whose rows and counts disagree
  // makes the ownership observable.
  const snapshot = {
    readAt: 5, queueRevision: 'x', runs: [], rows: [], reports: [], report: null, history: [], bodyRefs: [],
    approval: { mergeApproval: false }, notes: [], degraded: false,
    doctor: { counts: { active: { verify: 7, pending: 0, fuse: 0, skipped: 0 }, expired: 2 }, staging: { state: 'absent', dirs: 0 }, rows: [] },
  } as unknown as MergeSnapshot
  expect(buildFacts(snapshot).counts).toEqual({ active: { verify: 7, pending: 0, fuse: 0, skipped: 0 }, expired: 2 })
  expect(buildQueuePage(snapshot, 'verify', false).counts).toEqual({ active: { verify: 7, pending: 0, fuse: 0, skipped: 0 }, expired: 2 })
})

it('bounds the body preview by bytes without splitting a surrogate pair', () => {
  const text = '😀'.repeat(20_000)
  const snapshot = { readAt: 5 } as never
  const ref = { name: 'a', side: 'left' } as never
  const view = buildBodyView(snapshot, ref, text)
  expect(view.truncated).toBe(true)
  expect(view.shownBytes).toBe(Buffer.byteLength(view.text, 'utf8'))
  expect(view.shownBytes).toBeLessThanOrEqual(64 * 1024)
  expect(view.shownBytes).toBeGreaterThan(0)
  expect(Buffer.byteLength(view.text, 'utf8')).toBeLessThanOrEqual(64 * 1024)
  expect(view.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
})
