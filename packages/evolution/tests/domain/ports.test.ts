import assert from 'node:assert/strict'
import test from 'node:test'
import { createConfigPort, InMemoryDiagnostics, nowIso, originOf } from '../../src/domain/policy/ports.ts'

test('ports: config port reads dotted keys, nested values, defaults and snapshot', () => {
  const cfg = createConfigPort(
    { 'curator.protectedSkillNames': ['a'], curator: { archiveRetention: 'prune' }, 'memory.modelTool': false },
    { defaults: { 'curator.archiveRetention': 'report', 'skill-authoring.skillWriteConfirm': 'auto' } },
  )
  assert.deepEqual(cfg.get<string[]>('curator.protectedSkillNames'), ['a'])
  assert.equal(cfg.get<string>('curator.archiveRetention'), 'prune')
  assert.equal(cfg.get<string>('skill-authoring.skillWriteConfirm'), 'auto')
  assert.equal(cfg.get<boolean>('memory.modelTool'), false)
  assert.equal(cfg.get('missing.key'), undefined)
  const snap = cfg.snapshot()
  assert.equal(snap['curator.archiveRetention'], 'prune')
  assert.equal(Object.isFrozen(snap), false)
})

test('ports: diagnostics aggregate count, newest-first snapshot, bounded capacity', () => {
  let now = 1000
  const d = new InMemoryDiagnostics({ now: () => ++now, max: 2 })
  d.record('sync', { code: 'SYNC_BUSY' })
  d.record('sync', { code: 'SYNC_BUSY' })
  d.record('confirm', { code: 'CONFIRM_UNAVAILABLE', detail: 'no-live-root' })
  const snap = d.snapshot()
  assert.equal(snap.length, 2)
  assert.equal(snap[0]!.area, 'confirm')
  assert.equal(snap.find((e) => e.code === 'SYNC_BUSY')!.count, 2)
  // capacity: third distinct key evicts the oldest
  d.record('policy', { code: 'X' })
  assert.equal(d.snapshot().length, 2)
  assert.ok(!d.snapshot().some((e) => e.code === 'SYNC_BUSY'))
  assert.equal(nowIso(() => 0), '1970-01-01T00:00:00.000Z')
})

test('ports: origin extraction from plan.meta', () => {
  assert.equal(originOf({ origin: 'foreground' }), 'foreground')
  assert.equal(originOf({ origin: 'background_review' }), 'background_review')
  assert.equal(originOf({}), undefined)
  assert.equal(originOf(null), undefined)
  assert.equal(originOf({ origin: 3 }), undefined)
})
