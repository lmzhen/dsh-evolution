import assert from 'node:assert/strict'
import test from 'node:test'
import { EvolutionError } from '../../src/shared/errors.ts'
import {
  DEFAULT_CONFIRM_TIMEOUT_SECONDS, evaluateConfirm, normalizeConfirmMode, normalizeTimeoutSeconds, resolveConfirm,
  type ConfirmOutcome, type ConfirmPort, type ConfirmRequest,
} from '../../src/domain/policy/confirm.ts'

function port(outcome: ConfirmOutcome): ConfirmPort & { calls: ConfirmRequest[] } {
  const calls: ConfirmRequest[] = []
  return { calls, async ask(req) { calls.push(req); return outcome } }
}

const FG = { mode: 'ask' as const, timeoutSeconds: 120, origin: 'foreground' }

test('confirm: normalization and pure evaluation matrix', () => {
  assert.equal(DEFAULT_CONFIRM_TIMEOUT_SECONDS, 120)
  assert.equal(normalizeConfirmMode('ask'), 'ask')
  assert.equal(normalizeConfirmMode('timeout'), 'timeout')
  assert.equal(normalizeConfirmMode('nope'), 'auto')
  assert.equal(normalizeTimeoutSeconds(0), 1)
  assert.equal(normalizeTimeoutSeconds(-5), 1)
  assert.equal(normalizeTimeoutSeconds(3.9), 3)
  assert.equal(normalizeTimeoutSeconds(undefined), 120)
  assert.equal(evaluateConfirm({ mode: 'auto', timeoutSeconds: 120, origin: 'foreground' }, 'create', 'demo').ask, false)
  assert.equal(evaluateConfirm({ ...FG, sessionPolicy: 'never' }, 'create', 'demo').reason, 'policy-never')
  assert.equal(evaluateConfirm({ ...FG, origin: 'background_review' }, 'create', 'demo').reason, 'not-foreground')
  assert.equal(evaluateConfirm({ ...FG, origin: 'system' }, 'archive', 'demo').ask, false)
  assert.equal(evaluateConfirm(FG, 'create', 'demo').ask, true)
  assert.equal(evaluateConfirm(FG, 'archive', 'demo').ask, true)
  assert.equal(evaluateConfirm(FG, 'archive', 'demo', 'demo').reason, 'absorbed')
  assert.equal(evaluateConfirm({ ...FG, mode: 'timeout' }, 'create', 'demo').mode, 'timeout')
  assert.equal(evaluateConfirm(FG, 'archive', 'demo', '').ask, true)
})

test('confirm: skip paths never call the prompt port', async () => {
  let called = 0
  const p: ConfirmPort = { async ask() { called++; return 'confirmed' } }
  const r = await resolveConfirm({ settings: { mode: 'auto', timeoutSeconds: 120, origin: 'foreground' }, action: 'create', skillId: 'demo', port: p })
  assert.equal(r.proceed, true)
  assert.equal(r.outcome, 'skipped')
  assert.equal(r.warning, null)
  assert.equal(called, 0)
  const r2 = await resolveConfirm({ settings: { ...FG, origin: 'background_review' }, action: 'create', skillId: 'demo', port: p })
  assert.equal(r2.outcome, 'skipped')
  assert.equal(called, 0)
  const r3 = await resolveConfirm({ settings: { ...FG, sessionPolicy: 'never' }, action: 'archive', skillId: 'demo', port: p })
  assert.equal(r3.outcome, 'skipped')
  assert.equal(called, 0)
})

test('confirm: confirmed / unavailable (no port) proceed; declined/timeout/errors never write', async () => {
  const ok = port('confirmed')
  const r = await resolveConfirm({ settings: FG, action: 'create', skillId: 'demo', port: ok })
  assert.equal(r.proceed, true)
  assert.equal(r.outcome, 'confirmed')
  assert.equal(r.warning, null)
  assert.equal(ok.calls.length, 1)
  assert.equal(ok.calls[0]!.mode, 'ask')
  assert.equal(ok.calls[0]!.timeoutSeconds, 120)
  // no prompt port -> unavailable: proceed + warning, audit confirmed=false
  const u = await resolveConfirm({ settings: FG, action: 'archive', skillId: 'demo', port: undefined })
  assert.equal(u.proceed, true)
  assert.equal(u.outcome, 'unavailable')
  assert.equal(u.warning, 'CONFIRM_UNAVAILABLE')
  assert.equal(u.audit.confirmed, false)
  // port reports unavailable
  const u2 = await resolveConfirm({ settings: FG, action: 'create', skillId: 'demo', port: port('unavailable') })
  assert.equal(u2.warning, 'CONFIRM_UNAVAILABLE')
  // declined
  await assert.rejects(() => resolveConfirm({ settings: FG, action: 'create', skillId: 'demo', port: port('declined') }), (e: { code?: string }) => e instanceof EvolutionError && e.code === 'SKILL_CONFIRM_DECLINED')
  // timeout carries seconds
  await assert.rejects(
    () => resolveConfirm({ settings: { ...FG, mode: 'timeout', timeoutSeconds: 7 }, action: 'archive', skillId: 'demo', port: port('timeout') }),
    (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'SKILL_CONFIRM_TIMED_OUT' && e.params?.timeoutSeconds === 7,
  )
  // platform ask throw -> declined, no write
  const throwing: ConfirmPort = { async ask() { throw new Error('ASK_ABORTED') } }
  await assert.rejects(() => resolveConfirm({ settings: FG, action: 'create', skillId: 'demo', port: throwing }), (e: { code?: string }) => e.code === 'SKILL_CONFIRM_DECLINED')
  // absorbed_into archive skips even when foreground
  const absorbed = port('confirmed')
  const a = await resolveConfirm({ settings: FG, action: 'archive', skillId: 'demo', absorbedInto: 'target', port: absorbed })
  assert.equal(a.outcome, 'skipped')
  assert.equal(absorbed.calls.length, 0)
})
