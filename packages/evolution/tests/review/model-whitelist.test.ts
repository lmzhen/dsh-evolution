import assert from 'node:assert/strict'
import test from 'node:test'
import { UNKNOWN, type ModelRoute } from '../../src/shared/model-whitelist.ts'
import { readWhitelist, evaluateEnable, whitelistFailureReason, whitelistView, type WhitelistReader, type WhitelistSnapshot } from '../../src/domain/model-whitelist/snapshot.ts'
import { evaluateDelivery, evaluateToolGate, isForeground, managedWriteAction } from '../../src/domain/model-whitelist/policy.ts'
import { createGovernanceGate, evaluateGovernanceRoute, curatorSkipMessage } from '../../src/domain/model-whitelist/gate.ts'
import { createTurnPipeline, turnSignals } from '../../src/domain/review/turn-pipeline.ts'
import { deliverCompletedTurn } from '../../src/domain/review/auto-delivery.ts'
import { readLastUsed, readRequestHeader } from '../../src/domain/review/tool-context.ts'

const A: ModelRoute = { provider: 'p', model: 'a' }
const B: ModelRoute = { provider: 'p', model: 'b' }
const C: ModelRoute = { provider: 'q', model: 'c' }
function reader(mode: unknown, list: unknown, active = true): WhitelistReader {
  return { get: (key) => key === 'review.modelWhitelistMode' ? mode : key === 'review.modelWhitelist' ? list : undefined, isReviewActive: () => active }
}
function snap(mode: unknown, list: unknown): WhitelistSnapshot { return readWhitelist(reader(mode, list)) }

test('whitelist snapshot: off default/bad list, on/on-empty/on-invalid, bad mode, readError, enable/failure/view', () => {
  const off = snap(undefined, undefined)
  assert.equal(off.state, 'off'); assert.equal(off.modeOn, false); assert.deepEqual(off.models, [])
  const offBad = snap(false, [{ provider: 'p', model: 'a' }, { bad: true }])
  assert.equal(offBad.state, 'off'); assert.equal(offBad.invalidCount, 1); assert.equal(offBad.count, 1); assert.equal(offBad.modeOn, false)
  const on = snap(true, [{ provider: ' p ', model: ' a ', extra: 1 }, { provider: 'p', model: 'a' }, { provider: 'p', model: 'b' }])
  assert.equal(on.state, 'on'); assert.deepEqual(on.models, [A, B]); assert.equal(on.modeOn, true)
  const empty = snap(true, [])
  assert.equal(empty.state, 'on-empty'); assert.deepEqual(evaluateEnable(empty), { ok: false, reason: 'empty' })
  const mixed = snap(true, [{ provider: 'p', model: 'a' }, { provider: '', model: 'x' }])
  assert.equal(mixed.state, 'on-invalid'); assert.equal(mixed.invalidCount, 1); assert.equal(mixed.modeOn, true); assert.deepEqual(evaluateEnable(mixed), { ok: false, reason: 'invalid' })
  const badMode = snap('yes', [{ provider: 'p', model: 'a' }])
  assert.equal(badMode.state, 'on-invalid'); assert.equal(badMode.modeOn, null); assert.deepEqual(evaluateEnable(badMode), { ok: false, reason: 'invalid' })
  const nonArray = snap(true, { provider: 'p' })
  assert.equal(nonArray.state, 'on-invalid'); assert.equal(nonArray.invalidCount, 1)
  const err = readWhitelist({ get: () => { throw new Error('boom') }, isReviewActive: () => true })
  assert.equal(err.readError, true); assert.equal(err.state, 'on-invalid'); assert.equal(err.modeOn, null); assert.deepEqual(evaluateEnable(err), { ok: false, reason: 'read-error' })
  const inactive = readWhitelist(reader(true, [A], false))
  assert.equal(inactive.state, 'off'); assert.equal(inactive.count, 0)
  assert.equal(whitelistFailureReason(err), 'read-error')
  assert.equal(whitelistFailureReason(on, true), 'review-settings-error')
  assert.equal(whitelistFailureReason(on), 'config-invalid')
  const view = whitelistView(on, 'aux')
  assert.deepEqual(view.models, [A, B]); assert.equal(view.reviewMode, 'aux'); assert.deepEqual(view.enable, { ok: true })
})

test('evaluateDelivery: audited→off legacy→foreground→readError→disabled→inject→unknown→state/route', () => {
  const off = snap(false, [])
  const on = snap(true, [A, B])
  const base = { started: true, routes: [A], last: A, routeUnknown: false, foreground: true, audited: true, reviewEnabled: true, reviewMode: 'aux' as const }
  assert.equal(evaluateDelivery(on, { ...base, audited: false }).kind, 'skip')
  assert.equal(evaluateDelivery(off, { ...base, audited: false }).kind, 'skip')
  assert.equal(evaluateDelivery(off, base).kind, 'legacy')
  assert.equal(evaluateDelivery(on, { ...base, foreground: false }).kind, 'skip')
  assert.deepEqual(evaluateDelivery(on, { ...base, foreground: false }), { kind: 'skip', reason: 'not-foreground' })
  const err = readWhitelist({ get: () => { throw new Error('x') }, isReviewActive: () => true })
  assert.deepEqual(evaluateDelivery(err, { ...base, foreground: false }), { kind: 'skip', reason: 'not-foreground' })
  assert.deepEqual(evaluateDelivery(err, base), { kind: 'skip', reason: 'read-error' })
  assert.deepEqual(evaluateDelivery(on, { ...base, reviewEnabled: false }), { kind: 'off-by-switch' })
  assert.deepEqual(evaluateDelivery(on, { ...base, reviewMode: 'inject' }), { kind: 'skip', reason: 'requires-aux' })
  assert.deepEqual(evaluateDelivery(on, { ...base, started: false }), { kind: 'skip', reason: 'model-unknown' })
  assert.deepEqual(evaluateDelivery(on, { ...base, routes: [], last: undefined }), { kind: 'skip', reason: 'model-unknown' })
  assert.deepEqual(evaluateDelivery(on, { ...base, routeUnknown: true }), { kind: 'skip', reason: 'model-unknown' })
  assert.deepEqual(evaluateDelivery(on, { ...base, routes: [A, B], last: B }), { kind: 'allow', pinned: B })
  assert.deepEqual(evaluateDelivery(on, { ...base, routes: [A, C], last: C }), { kind: 'skip', reason: 'not-allowed', disallowed: [C] })
  assert.deepEqual(evaluateDelivery(snap(true, [{ provider: 'p', model: 'a' }, { provider: '', model: 'x' }]), base), { kind: 'skip', reason: 'config-invalid' })
  assert.deepEqual(evaluateDelivery(snap(true, []), base), { kind: 'skip', reason: 'empty-list' })
  assert.equal(isForeground({ header: { origin: 'subagent' } }, false), false)
  assert.equal(isForeground({ header: { origin: 'user' } }, true), false)
  assert.equal(isForeground({ header: { origin: 'user' } }, false), true)
})

test('tool gate: only memory/skill_manage writes; route pinned/lastUsed/requestHeader/UNKNOWN; exact reason classes', () => {
  const on = snap(true, [A, B])
  assert.deepEqual(managedWriteAction('skill_manage', { action: 'inspect' }), { managed: false, action: 'inspect' })
  assert.deepEqual(managedWriteAction('skill_manage', { action: 'review' }), { managed: false, action: 'review' })
  assert.deepEqual(managedWriteAction('skill_manage', { action: 'patch' }), { managed: true, action: 'patch' })
  assert.deepEqual(managedWriteAction('skill_manage', {}), { managed: true })
  assert.deepEqual(managedWriteAction('memory', {}), { managed: true })
  assert.deepEqual(managedWriteAction('skill_search', {}), { managed: false })
  const call = { tool: 'memory', args: {}, pinned: A, lastUsed: B, requestHeader: C }
  assert.deepEqual(evaluateToolGate(snap(false, []), call), { allow: true })
  assert.deepEqual(evaluateToolGate(on, call), { allow: true })
  assert.deepEqual(evaluateToolGate(on, { ...call, pinned: B }), { allow: true })
  const denied = evaluateToolGate(on, { ...call, pinned: C })
  assert.equal(denied.allow, false); if (!denied.allow) { assert.equal(denied.reasonCode, 'not-allowed'); assert.ok(denied.reason.includes('[PROTECTED] Current model "q/c" is not in the Evolution whitelist')); assert.equal(denied.diagnostic.model, 'q/c') }
  const unk = evaluateToolGate(snap(true, [A]), { ...call, pinned: UNKNOWN, lastUsed: undefined, requestHeader: undefined })
  assert.equal(unk.allow, false); if (!unk.allow) assert.equal(unk.reasonCode, 'model-unknown')
  const unknownToolAction = evaluateToolGate(on, { tool: 'skill_manage', args: { action: 'extract' }, pinned: C, lastUsed: undefined, requestHeader: undefined })
  assert.equal(unknownToolAction.allow, false); if (!unknownToolAction.allow) { assert.equal(unknownToolAction.diagnostic.action, 'extract'); assert.ok(unknownToolAction.reason.includes('action=extract')) }
  const skillUnknownAction = evaluateToolGate(on, { tool: 'skill_manage', args: {}, pinned: C, lastUsed: undefined, requestHeader: undefined })
  assert.equal(skillUnknownAction.allow, false); if (!skillUnknownAction.allow) assert.ok(skillUnknownAction.reason.includes('action=unknown'))
  assert.equal(evaluateToolGate(on, { tool: 'memory', args: {}, pinned: undefined, lastUsed: B, requestHeader: C }).allow, true)
  assert.equal(evaluateToolGate(on, { tool: 'memory', args: {}, pinned: undefined, lastUsed: undefined, requestHeader: B }).allow, true)
  const empty = evaluateToolGate(snap(true, []), call); assert.equal(empty.allow, false); if (!empty.allow) assert.equal(empty.reasonCode, 'empty-list')
  const readErr = evaluateToolGate(readWhitelist({ get: () => { throw new Error('x') }, isReviewActive: () => true }), call); assert.equal(readErr.allow, false); if (!readErr.allow) assert.equal(readErr.reasonCode, 'read-error')
})

test('tool-context: EpochHeader.config and projection lastUsed normalize to ModelRoute|null', () => {
  const session = { requestHeader: () => ({ config: { provider: ' p ', model: ' m ' } }) }
  assert.deepEqual(readRequestHeader(session), { provider: 'p', model: 'm' })
  assert.equal(readRequestHeader({ requestHeader: () => ({ config: { provider: '', model: '' } }) }), undefined)
  assert.equal(readRequestHeader({ requestHeader: () => ({ provider: 'p', model: 'm' }) })?.provider, 'p')
  assert.equal(readRequestHeader(undefined), undefined)
  const get = (name: string) => name === 'sessionProjections' ? { getProjections: () => ({ values: { modelSelection: { lastUsed: { provider: 'p', model: 'a' } } } }) } : undefined
  assert.deepEqual(readLastUsed(get, {}), A)
  assert.equal(readLastUsed(() => undefined, {}), undefined)
})

test('governance gate: off legacy, read-error, empty, config-invalid, route-unreadable, not-allowed, allow; lazy route', () => {
  let reads = 0
  const offGate = createGovernanceGate({ readSnapshot: () => snap(undefined, []), readRoute: () => { reads += 1; return A } })
  assert.deepEqual(offGate(), { allowed: true, legacy: true }); assert.equal(reads, 0)
  assert.deepEqual(createGovernanceGate({ readSnapshot: () => snap(true, []), readRoute: () => { reads += 1; return A } })(), { allowed: false, reason: 'empty-list' }); assert.equal(reads, 0)
  assert.deepEqual(createGovernanceGate({ readSnapshot: () => snap(true, [A]), readRoute: () => { throw new Error('no route') } })(), { allowed: false, reason: 'route-unreadable' })
  assert.deepEqual(createGovernanceGate({ readSnapshot: () => snap(true, [A]), readRoute: () => A })(), { allowed: true, route: A })
  assert.deepEqual(createGovernanceGate({ readSnapshot: () => snap(true, [A]), readRoute: () => B })(), { allowed: false, reason: 'not-allowed', route: B })
  assert.deepEqual(evaluateGovernanceRoute(snap(false, []), A), { allowed: true, legacy: true })
  assert.deepEqual(evaluateGovernanceRoute(readWhitelist({ get: () => { throw new Error('x') }, isReviewActive: () => true })), { allowed: false, reason: 'read-error' })
  assert.ok(curatorSkipMessage('nominate', 'not-allowed', C).includes('（q/c）'))
  assert.ok(!curatorSkipMessage('nominate', 'read-error').includes('加入白名单'))
  assert.ok(curatorSkipMessage('condense', 'route-unreadable').includes('不在设置页'))
})

test('turn pipeline: raw mapping/evidence/routeUnknown/signals/turn fallback/notice filter/peek/discard/TTL', () => {
  let now = 1_000
  const p = createTurnPipeline({ now: () => now })
  assert.equal(p.peek('s'), undefined)
  assert.equal(p.feed('s', { kind: 'user-message', data: { id: 'u1', content: [{ type: 'text', text: 'hello' }] } }), undefined)
  assert.equal(p.feed('s', { kind: 'tool-call', data: { name: 'memory', arguments: { a: 1 } } }), undefined)
  assert.equal(p.feed('s', { kind: 'tool-call', data: { name: 'skill_manage', callId: 'c1', input: 'x' } }), undefined)
  assert.equal(p.feed('s', { kind: 'tool-call', data: { name: 'skill', arguments: {} } }), undefined)
  assert.equal(p.feed('s', { kind: 'tool-result', data: { callId: 'c1', content: 'ok' } }), undefined)
  assert.equal(p.feed('s', { kind: 'assistant-message', data: { message: { role: 'assistant', content: 'hi', source: { kind: 'model', provider: 'p', model: 'a' } }, usage: { inputTokens: 67, outputTokens: 12, cacheReadTokens: 42500 } } }), undefined)
  assert.equal(p.feed('s', { kind: 'assistant-message', data: { message: { role: 'assistant', content: 'x', source: { kind: 'model', provider: '', model: 'a' } } } }), undefined)
  const peeked = p.peek('s'); assert.equal(peeked?.routes.length, 1); assert.equal(peeked?.routeUnknown, true); assert.equal(peeked?.turn, 0)
  assert.equal(peeked?.parentCacheReadTokens, 42500, 'assistant-message usage becomes the aux cache baseline')
  assert.equal(peeked?.messages.length, 7); assert.deepEqual(peeked?.messages[2], { role: 'tool-call', name: 'skill_manage', id: 'c1', arguments: 'x' }); assert.deepEqual(peeked?.messages[4], { role: 'tool-result', data: { callId: 'c1', content: 'ok' } })
  const end = p.feed('s', { kind: 'turn-end', data: { turn: 4, reason: { kind: 'completed' } } })
  assert.equal(end?.turn, 4); assert.equal(end?.reasonKind, 'completed'); assert.equal(end?.signals.toolCalls, 3); assert.equal(end?.signals.memorySignal, true); assert.equal(end?.signals.skillSignal, true)
  assert.equal(p.peek('s'), undefined)
  assert.deepEqual(turnSignals(end!), { toolCalls: 3, userChars: 5, assistantChars: 3, memorySignal: true, skillSignal: true })
  // Notice messages are filtered (never observed/claimed here); inbox owns claimed/discarded.
  const notice = { id: 'n1', content: [{ type: 'text', text: 'review notice' }], source: { kind: 'evolution-review', form: 'notice', summary: 's' } }
  p.feed('t', { kind: 'turn-start', data: { turn: 1 } })
  assert.equal(p.feed('t', { kind: 'user-message', data: notice }), undefined)
  assert.equal(p.peek('t')?.messages.length, 0); assert.equal(p.peek('t')?.signals.userChars, 0)
  // A review RESULT notice is recorded as a notice-only user event (advisory, never real user input).
  const resultNotice = { id: 'n2', content: [{ type: 'text', text: 'self-improvement review (memory): failed — boom' }], source: { kind: 'evolution-review', form: 'notice', summary: 'self-improvement review' } }
  p.feed('r', { kind: 'turn-start', data: { turn: 1 } })
  p.feed('r', { kind: 'user-message', data: resultNotice })
  assert.equal(p.peek('r')?.messages.length, 0); assert.equal(p.peek('r')?.signals.userChars, 0)
  assert.equal(p.peek('r')?.noticeObserved, true); assert.equal(p.peek('r')?.userObserved, false)
  p.feed('r', { kind: 'user-message', data: { id: 'ctx-1', content: [{ type: 'text', text: 'catalog context' }], source: { kind: 'skill-catalog', form: 'catalog', summary: 'skill catalog' } } })
  assert.equal(p.peek('r')?.messages.length, 1); assert.equal(p.peek('r')?.signals.userChars, 15)
  assert.equal(p.peek('r')?.userObserved, false, 'platform context injection is not human input')
  assert.equal(p.feed('r', { kind: 'turn-end', data: { turn: 1, reason: { kind: 'completed' } } })?.noticeTurn, true)
  p.feed('g', { kind: 'turn-start', data: { turn: 1 } })
  p.feed('g', { kind: 'user-message', data: { id: 'u-g', content: [{ type: 'text', text: 'real question' }], source: { kind: 'user' } } })
  assert.equal(p.feed('g', { kind: 'turn-end', data: { turn: 1, reason: { kind: 'completed' } } })?.noticeTurn, false)
  p.feed('m', { kind: 'turn-start', data: { turn: 1 } })
  p.feed('m', { kind: 'user-message', data: resultNotice })
  p.feed('m', { kind: 'user-message', data: { id: 'u-m', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } } })
  assert.equal(p.peek('m')?.noticeTurn, undefined); assert.equal(p.peek('m')?.signals.userChars, 2)
  assert.equal(p.feed('m', { kind: 'turn-end', data: { turn: 1, reason: { kind: 'completed' } } })?.noticeTurn, false)
  // No-state turn-end synthesizes started:false.
  assert.equal(p.feed('gone', { kind: 'turn-end', data: { turn: 9, reason: { kind: 'aborted' } } })?.started, false)
  p.feed('ttl', { kind: 'turn-start', data: { turn: 2 } }); now += 31 * 60_000; p.sweep(); assert.equal(p.peek('ttl'), undefined)
  p.feed('d', { kind: 'turn-start', data: { turn: 1 } }); p.discard('d'); assert.equal(p.peek('d'), undefined)
  p.feed('x', { kind: 'turn-start', data: { turn: 1 } }); p.dispose(); assert.equal(p.peek('x'), undefined)
  assert.equal(p.feed('y', { kind: 'user-message', data: { content: 'no turn-start' } }), undefined)
  assert.equal(p.feed('y', { kind: 'turn-end', data: { reason: { kind: 'completed' } } })?.turn, 0)
})

test('deliverCompletedTurn: non-completed original turnEnd before whitelist read; readError no turnEnd; unknown/not-allowed skip; allow aux pinned; off legacy', async () => {
  const calls: string[] = []
  const plans: unknown[] = []
  let snapshot: WhitelistSnapshot = snap(undefined, [])
  let readCount = 0
  let settingsThrow = false
  const review = {
    turnEnd: async (input: unknown) => { calls.push('turnEnd'); return { plan: { mode: 'aux', trigger: 'cadence', kind: 'skill', summary: 's', prompt: 'p' } } },
    settings: () => { if (settingsThrow) throw new Error('bad settings'); return { reviewEnabled: true, reviewMode: 'aux' } },
    ackDelivery: () => undefined,
  }
  const deps = {
    review: review as unknown as import('../../src/domain/review/service.ts').ReviewService,
    auxQueue: { push: async (...args: unknown[]) => { calls.push('push'); plans.push(args) } },
    diagnostics: (code: string) => { calls.push('diag:' + code) },
    readWhitelist: () => { readCount += 1; return snapshot },
    isForeground: () => true,
    injectNotice: async () => { calls.push('inject'); return true },
    audited: () => true,
    discard: () => { calls.push('discard') },
  }
  const input = { sessionId: 's', session: {}, reasonKind: 'completed', turn: 1, messages: [], signals: { toolCalls: 0, userChars: 0, assistantChars: 0, memorySignal: false, skillSignal: false }, routes: [A], last: A, routeUnknown: false, started: true }
  // non-completed: direct original turnEnd, whitelist never read.
  await deliverCompletedTurn(deps, { ...input, reasonKind: 'aborted' }); assert.deepEqual(calls, ['turnEnd']); assert.equal(readCount, 0)
  calls.length = 0
  // off legacy -> turnEnd + aux push with no pinned model.
  const prefix = { marker: 'frozen-prefix' }
  snapshot = snap(undefined, []); await deliverCompletedTurn(deps, { ...input, prefix }); assert.deepEqual(calls, ['turnEnd', 'push']); assert.equal((plans[0] as unknown[]).length, 7); assert.equal((plans[0] as unknown[])[4], undefined); assert.equal((plans[0] as unknown[])[5], prefix); assert.equal((plans[0] as unknown[])[6], undefined)
  calls.length = 0; plans.length = 0
  // on allow -> aux push carries pinned last route.
  snapshot = snap(true, [A, B]); await deliverCompletedTurn(deps, { ...input, routes: [A, B], last: B, parentCacheReadTokens: 1234 }); assert.deepEqual(calls, ['turnEnd', 'push']); assert.deepEqual((plans[0] as unknown[])[4], B); assert.equal((plans[0] as unknown[])[5], undefined); assert.equal((plans[0] as unknown[])[6], 1234)
  // A review-result-notice turn never plans another review or advances the accounting.
  calls.length = 0; await deliverCompletedTurn(deps, { ...input, noticeTurn: true }); assert.deepEqual(calls, [])
  // on but non-allowed -> skip diag only, no turnEnd.
  calls.length = 0; snapshot = snap(true, [A]); await deliverCompletedTurn(deps, { ...input, routes: [B], last: B }); assert.deepEqual(calls, ['diag:review.model-whitelist-skip'])
  // readError -> skip diag, no turnEnd/settings.
  calls.length = 0; snapshot = readWhitelist({ get: () => { throw new Error('x') }, isReviewActive: () => true }); await deliverCompletedTurn(deps, input); assert.deepEqual(calls, ['diag:review.model-whitelist-skip'])
  // settings throw -> review-settings-error skip, no turnEnd.
  calls.length = 0; snapshot = snap(true, [A]); settingsThrow = true; await deliverCompletedTurn(deps, input); assert.equal(calls[0], 'diag:review.model-whitelist-skip'); settingsThrow = false
  // non-foreground completed -> silent (no read/skip/turnEnd).
  calls.length = 0; snapshot = snap(true, []); const fg = deps.isForeground; deps.isForeground = () => false; await deliverCompletedTurn(deps, input); assert.deepEqual(calls, []); deps.isForeground = fg
})
