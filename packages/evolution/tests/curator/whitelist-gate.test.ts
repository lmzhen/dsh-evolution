import assert from 'node:assert/strict'
import test from 'node:test'
import { CondenseService } from '../../src/domain/condense/service.ts'
import type { GovernanceGate } from '../../src/domain/model-whitelist/gate.ts'
import type { ModelRoute } from '../../src/shared/model-whitelist.ts'

const A: ModelRoute = { provider: 'p', model: 'a' }
const B: ModelRoute = { provider: 'q', model: 'b' }

function make(gate: () => GovernanceGate, calls: string[], available = true) {
  const diagnostics: string[] = []
  const writes: unknown[] = []
  const svc = new CondenseService({
    model: {
      available: () => available,
      async complete(input, route) { calls.push(`complete:${route?.provider}/${route?.model}`); return { text: '  ---\nname: demo\n---\nShort\n' } },
      async completeLegacy() { calls.push('legacy'); return { text: '---\nname: demo\n---\nShort\n' } },
    },
    gate,
    skill: { readDoc: (name) => name === 'demo' ? { content: 'old' } : null },
    write: { execute: async (request) => { writes.push(request); return { ok: true, message: 'written' } } },
    settings: () => ({ maxTokens: 100, timeoutMs: 1000 }),
    formatResult: (value) => (value as { message?: string }).message ?? 'done',
    diagnostics: (code, detail) => { diagnostics.push(code + ':' + detail) },
  })
  return { svc, writes, diagnostics }
}

test('condense service: off legacy, allowed route, deny skip (no model/write), missing model/skill', async () => {
  const calls: string[] = []
  const legacy = make(() => ({ allowed: true, legacy: true }), calls)
  const out = await legacy.svc.condense({ name: 'demo', dryRun: true })
  assert.equal(out.ok, true); assert.equal(out.ok && out.text.includes('Short'), true); assert.deepEqual(calls, ['legacy'])
  assert.equal(legacy.writes.length, 0)
  calls.length = 0
  const allow = make(() => ({ allowed: true, route: A }), calls)
  const real = await allow.svc.condense({ name: 'demo' }); assert.equal(real.ok, true); assert.equal(real.ok && real.text, 'written'); assert.deepEqual(calls, ['complete:p/a']); assert.equal(allow.writes.length, 1)
  calls.length = 0
  const deny = make(() => ({ allowed: false, reason: 'not-allowed', route: B }), calls)
  const skipped = await deny.svc.condense({ name: 'demo' }); assert.equal(skipped.ok, true); assert.equal(skipped.ok && skipped.text.includes('不在白名单'), true); assert.deepEqual(calls, []); assert.equal(deny.writes.length, 0); assert.equal(deny.diagnostics.length, 1)
  const missing = await make(() => ({ allowed: true, legacy: true }), calls).svc.condense({ name: 'nope' }); assert.equal(missing.ok, false); if (!missing.ok) assert.equal(missing.code, 'SKILL_NOT_FOUND')
  const unavailable = make(() => ({ allowed: true, legacy: true }), calls, false); const noModel = await unavailable.svc.condense({ name: 'demo' }); assert.equal(noModel.ok, false); if (!noModel.ok) assert.equal(noModel.code, 'NOT_IMPLEMENTED')
})
