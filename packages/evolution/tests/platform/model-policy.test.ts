import assert from 'node:assert/strict'
import test from 'node:test'
import { attachModelPolicyGate, ATTACH_FAILED_MESSAGE } from '../../src/platform/model-policy.ts'
import type { ToolCallEvidence, ToolGateResult } from '../../src/platform/model-policy.ts'

test('model-policy: prepended handler denies with info, records diagnostics, allows calls next, and fails closed on missing seats', async () => {
  const handlers: Array<(exec: unknown, next: () => Promise<{ kind: string }>) => unknown> = []
  const effects: Array<() => (() => void) | void> = []
  const ctx = {
    on: (name: string, listener: unknown, options?: { prepend?: boolean }) => { assert.equal(name, 'tools/pre-execute'); assert.deepEqual(options, { prepend: true }); handlers.push(listener as (exec: unknown, next: () => Promise<{ kind: string }>) => unknown); return () => { handlers.length = 0 } },
    effect: (fn: () => (() => void) | void) => { effects.push(fn); fn() },
  }
  let decision: ToolGateResult = { allow: false, reasonCode: 'not-allowed', reason: 'blocked text', diagnostic: { tool: 'memory', model: 'p/x', reason: 'not-allowed' } }
  const seenCalls: ToolCallEvidence[] = []
  const denials: unknown[] = []
  const deps = {
    evaluateToolGate: (call: ToolCallEvidence) => { seenCalls.push(call); return decision },
    currentReviewModel: () => undefined,
    readLastUsed: () => ({ provider: 'p', model: 'a' }),
    readRequestHeader: () => undefined,
    recordDenial: (d: unknown) => { denials.push(d) },
  }
  attachModelPolicyGate(ctx, deps)
  assert.equal(handlers.length, 1)
  let nextCalls = 0
  const next = async () => { nextCalls += 1; return { kind: 'allow' } }
  const denied = await handlers[0]!({ name: 'memory', arguments: { a: 1 }, agent: { session: { id: 's' } } }, next)
  assert.equal(nextCalls, 0)
  assert.deepEqual(denied, { kind: 'deny', reason: 'blocked text', info: { name: 'EvolutionError', code: 'PROTECTED', reason: 'model-whitelist' } })
  assert.equal(denials.length, 1); assert.deepEqual(seenCalls[0]!.lastUsed, { provider: 'p', model: 'a' })
  decision = { allow: true }
  const allowed = await handlers[0]!({ name: 'memory', arguments: {}, agent: { session: { id: 's' } } }, next)
  assert.deepEqual(allowed, { kind: 'allow' }); assert.equal(nextCalls, 1)
  // Evaluator throwing is fail-closed, never an allow.
  deps.evaluateToolGate = () => { throw new Error('broken') }
  const failed = await handlers[0]!({ name: 'memory', arguments: {}, agent: {} }, next)
  assert.equal((failed as { kind: string }).kind, 'deny')
  // Missing on/effect: attach throws the fail-closed message at the row boundary.
  assert.throws(() => attachModelPolicyGate({}, deps), /tools\/pre-execute or effect is unavailable/)
  assert.ok(ATTACH_FAILED_MESSAGE.includes('白名单写入保护未能启动'))
  effects.length = 0
})
