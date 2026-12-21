import test from 'node:test'
import assert from 'node:assert/strict'
import { isRecoverable } from '../../src/client/core/commands.ts'
import { curatorRunDef, maintenanceRunDef, mergeDecisionDef } from '../../src/client/models/commands.ts'

test('commands: recoverable codes; maintenance outcome matrix', () => {
  assert.equal(isRecoverable('PROPOSAL_STALE'), true); assert.equal(isRecoverable('PROPOSAL_EXPIRED'), true); assert.equal(isRecoverable('PLAN_NOT_APPLICABLE'), true); assert.equal(isRecoverable('SESSION_REQUIRED'), false); assert.equal(isRecoverable(undefined), false)
  const run = maintenanceRunDef('run'); const facts = maintenanceRunDef('facts')
  assert.deepEqual(run.outcome?.({ ok: true }), { status: 'ok', noticeTone: 'ok', noticeKey: '已生成新的维护报告。', invalidate: 'all-data' })
  assert.deepEqual(facts.outcome?.({ ok: true }), { status: 'ok', noticeTone: 'ok', noticeKey: '已重新检查当前事实。', invalidate: ['maintenance', 'health', 'overview'] })
  const cancel = run.outcome?.({ ok: false, skipped: 'cancelled', code: 'CANCELLED' })
  assert.equal(cancel?.status, 'neutral'); assert.equal(cancel?.invalidate, null)
  const expired = run.outcome?.({ ok: false, code: 'RUN_EXPIRED' })
  assert.equal(expired?.status, 'failed'); assert.equal(expired?.invalidate, null); assert.equal(expired?.noticeKey, '这次检查超时了，请稍后重试。')
  assert.equal(run.outcome?.({ ok: true, skipped: 'cooldown' })?.status, 'failed'); assert.equal(run.outcome?.({ ok: true, skipped: 'already-running' })?.invalidate, null)
  assert.equal(run.failureInvalidate?.({ kind: 'refused', code: 'RUN_EXPIRED' }), 'all-data'); assert.equal(run.failureInvalidate?.({ kind: 'network' }), null)
})

test('commands: curator skipped map is static real gates; partial/ok invalidate all-data; failure forces refresh', () => {
  assert.deepEqual(curatorRunDef.outcome?.({ skipped: 'already-running' }), { status: 'neutral', noticeTone: 'info', noticeKey: '已有整理在运行，请等它结束。', invalidate: null })
  assert.deepEqual(curatorRunDef.outcome?.({ skipped: 'paused' }), { status: 'neutral', noticeTone: 'info', noticeKey: '自动整理已暂停。', invalidate: null })
  assert.deepEqual(curatorRunDef.outcome?.({ skipped: 'interval' }), { status: 'neutral', noticeTone: 'info', noticeKey: '整理间隔还没到，稍后会自动开始。', invalidate: null })
  assert.deepEqual(curatorRunDef.outcome?.({ skipped: 'active-session' }), { status: 'neutral', noticeTone: 'info', noticeKey: '当前对话还在进行，等空闲后会自动整理。', invalidate: null })
  assert.deepEqual(curatorRunDef.outcome?.({ skipped: 'first-run-deferred' }), { status: 'neutral', noticeTone: 'info', noticeKey: '首次整理稍后开始，无需操作。', invalidate: null })
  assert.equal(curatorRunDef.outcome?.({ skipped: 'mystery' })?.noticeKey, '本次整理没有执行，请稍后再试。')
  assert.equal(curatorRunDef.outcome?.({ stale: [], archived: [], pending: [], consolidated: [], failed: [{ name: 'x', reason: 'PLAN_INVALID: nope' }] })?.status, 'partial')
  assert.equal(curatorRunDef.outcome?.({ stale: [], archived: [], pending: [], consolidated: [], failed: [] })?.status, 'ok')
  assert.equal(curatorRunDef.failureInvalidate?.({ kind: 'refused', code: 'PLAN_INVALID' }), 'all-data')
})

test('commands: merge decision defensive ok:false and success; failure always refreshes', () => {
  assert.equal(mergeDecisionDef.outcome?.({ ok: false, message: 'x', code: 'PLAN_INVALID' })?.status, 'failed')
  assert.equal(mergeDecisionDef.outcome?.({ ok: false, message: 'x', code: 'PLAN_INVALID' })?.invalidate, 'all-data')
  assert.deepEqual(mergeDecisionDef.outcome?.({ ok: true, message: 'ok' }), { status: 'ok', invalidate: 'all-data' })
  assert.equal(mergeDecisionDef.failureInvalidate?.({ kind: 'refused', code: 'SESSION_REQUIRED' }), 'all-data')
})
