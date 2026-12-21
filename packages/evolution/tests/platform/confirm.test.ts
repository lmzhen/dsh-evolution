/**
 * Platform confirm port tests (G3 tools; 28 §5.5 / 16b DCR-007): the real
 * `userQuestions.ask` → `ConfirmPort` adapter composed with the domain `resolveConfirm`.
 * Covers auto (never asks), ask confirmed/declined, dismissals, timeout mode (Host-owned
 * `timeoutMs` → native `ASK_TIMED_OUT`), unavailable (no service / no live root /
 * CALLER_NOT_LIVE retry / NO_PROVIDER / BAD_TIMEOUT / provider error) → proceed +
 * CONFIRM_UNAVAILABLE warning, warn-once, and "never invents confirmed". No real host/home.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONFIRM_QUESTION_ID,
  confirmQuestion,
  createPlatformConfirmPort,
  currentConfirmCall,
  runWithConfirmCall,
  type AskQuestionItem,
  type UserQuestionsPort,
} from '../../src/platform/confirm.ts'
import { resolveConfirm, type ConfirmPort, type ConfirmRequest } from '../../src/domain/policy/confirm.ts'

type AskRequest = { questions: AskQuestionItem[]; agent?: unknown; signal?: AbortSignal; timeoutMs?: number }
type AskHandler = (request: AskRequest) => Promise<{ answers: Array<{ id: string; selected: string[] }> }>

function questionService(handler: AskHandler): { port: UserQuestionsPort; calls: Array<{ request: AskRequest }> } {
  const calls: Array<{ request: AskRequest }> = []
  const port: UserQuestionsPort = { ask: async (request) => { calls.push({ request }); return handler(request) } }
  return { port, calls }
}

function asDomainPort(port: { ask(req: ConfirmRequest): Promise<'confirmed' | 'declined' | 'timeout' | 'unavailable'> }): ConfirmPort {
  return port as unknown as ConfirmPort
}

function errorWith(code: string): Error {
  return Object.assign(new Error(`platform ${code}`), { code })
}

const AGENT = { id: 'session-1', session: { id: 'session-1' } }
const OTHER_AGENT = { id: 'session-2', session: { id: 'session-2' } }

test('confirm: question copy carries action, target and old consequence wording', () => {
  const create = confirmQuestion({ action: 'create', skillId: 'alpha', reason: '创建技能「alpha」' })
  assert.match(create.question, /创建技能「alpha」/)
  assert.match(create.question, /新建一个技能目录/)
  assert.equal(create.detail, undefined)
  const extra = confirmQuestion({ action: 'archive', skillId: 'beta', reason: '合并进 umbrella' })
  assert.match(extra.question, /归档（删除）技能「beta」/)
  assert.match(extra.question, /\.archive/)
  assert.equal(extra.detail, '合并进 umbrella')
})

test('confirm: auto skips the port entirely; ask returns confirmed/declined; dismissals decline; never fakes consent', async () => {
  let asked = 0
  const port: ConfirmPort = { ask: async () => { asked += 1; return 'confirmed' } }
  // auto never reaches the port
  const auto = await resolveConfirm({ settings: { mode: 'auto', timeoutSeconds: 30, origin: 'foreground' }, action: 'create', skillId: 'alpha', port })
  assert.equal(auto.warning, null)
  assert.equal(asked, 0)

  // confirmed: real answer select includes the confirm label; prompt routed to the live agent
  const q = questionService(async () => ({ answers: [{ id: CONFIRM_QUESTION_ID, selected: ['创建'] }] }))
  const confirmedPort = createPlatformConfirmPort({ userQuestions: () => q.port })
  let seenCall: unknown
  const res = await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1', signal: new AbortController().signal }, async () => {
    seenCall = currentConfirmCall()
    assert.equal(seenCall !== undefined, true)
    return await resolveConfirm({ settings: { mode: 'ask', timeoutSeconds: 42, origin: 'foreground' }, action: 'create', skillId: 'alpha', port: asDomainPort(confirmedPort) })
  })
  assert.equal(res.warning, null)
  assert.equal(q.calls.length, 1)
  assert.equal(q.calls[0]!.request.agent, AGENT)
  assert.equal(q.calls[0]!.request.questions[0]!.id, CONFIRM_QUESTION_ID)
  assert.deepEqual(q.calls[0]!.request.questions[0]!.options, [{ label: '创建' }, { label: '取消' }])
  assert.match(q.calls[0]!.request.questions[0]!.question, /「alpha」/)

  // any answer that is not the confirm label is declined → typed SKILL_CONFIRM_DECLINED, no write
  for (const selected of [[], ['取消'], ['其他']]) {
    const decline = questionService(async () => ({ answers: [{ id: CONFIRM_QUESTION_ID, selected }] }))
    const portD = createPlatformConfirmPort({ userQuestions: () => decline.port })
    await assert.rejects(
      runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => resolveConfirm({ settings: { mode: 'ask', timeoutSeconds: 30, origin: 'foreground' }, action: 'create', skillId: 'alpha', port: asDomainPort(portD) })),
      (e: { code?: string }) => e.code === 'SKILL_CONFIRM_DECLINED',
    )
  }

  // platform dismissal codes are not consent → declined (never timeout, never confirmed)
  for (const code of ['ASK_ABORTED', 'ASK_CANCELLED', 'ASK_TIMED_OUT']) {
    const dismissed = questionService(async () => { throw errorWith(code) })
    const portD = createPlatformConfirmPort({ userQuestions: () => dismissed.port })
    const out = await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => portD.ask({ action: 'create', skillId: 'alpha', mode: 'ask', timeoutSeconds: 30 }))
    assert.equal(out, 'declined', code)
    await assert.rejects(
      runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => resolveConfirm({ settings: { mode: 'ask', timeoutSeconds: 30, origin: 'foreground' }, action: 'create', skillId: 'alpha', port: asDomainPort(portD) })),
      (e: { code?: string }) => e.code === 'SKILL_CONFIRM_DECLINED',
    )
  }
})

test('confirm: timeout mode passes the Host deadline, forwards the caller signal and maps ASK_TIMED_OUT → SKILL_CONFIRM_TIMED_OUT', async () => {
  const captured: { signal?: AbortSignal; agent?: unknown; timeoutMs?: number } = {}
  const q = questionService(async (request) => {
    captured.signal = request.signal
    captured.agent = request.agent
    captured.timeoutMs = request.timeoutMs
    throw errorWith('ASK_TIMED_OUT')
  })
  const caller = new AbortController()
  const port = createPlatformConfirmPort({ userQuestions: () => q.port })
  const out = await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1', signal: caller.signal }, () => port.ask({ action: 'archive', skillId: 'beta', mode: 'timeout', timeoutSeconds: 5 }))
  assert.equal(out, 'timeout')
  assert.equal(captured.timeoutMs, 5000)
  assert.equal(captured.agent, AGENT)
  assert.equal(captured.signal, caller.signal)
  assert.equal(caller.signal.aborted, false)

  // A normal ask never requests a Host deadline; an unexpected platform timeout there is not consent.
  const asked = questionService(async (request) => { assert.equal(request.timeoutMs, undefined); throw errorWith('ASK_TIMED_OUT') })
  const askPort = createPlatformConfirmPort({ userQuestions: () => asked.port })
  assert.equal(await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => askPort.ask({ action: 'create', skillId: 'alpha', mode: 'ask', timeoutSeconds: 30 })), 'declined')

  // Composition: the native Host-deadline outcome surfaces as SKILL_CONFIRM_TIMED_OUT (retryable, not a decline).
  const composed = runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => resolveConfirm({ settings: { mode: 'timeout', timeoutSeconds: 7, origin: 'foreground' }, action: 'create', skillId: 'gamma', port: asDomainPort(port) }))
  const err = await composed.then(() => { throw new Error('expected timeout rejection') }, (e: { code?: string; params?: Record<string, unknown> }) => e)
  assert.equal(err.code, 'SKILL_CONFIRM_TIMED_OUT')
  assert.equal(err.params?.skillId, 'gamma')
  assert.equal(q.calls.at(-1)!.request.timeoutMs, 7000)
})

test('confirm: unavailable paths proceed with CONFIRM_UNAVAILABLE warning; CALLER_NOT_LIVE retries the live root; warn-once', async () => {
  // no userQuestions service → unavailable; composition proceeds with CONFIRM_UNAVAILABLE
  const diagnostics: Array<{ area: string; event: { code: string; detail?: string } }> = []
  const noService = createPlatformConfirmPort({ diagnostics: { record: (area, event) => diagnostics.push({ area, event }) } })
  const res = await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => resolveConfirm({ settings: { mode: 'ask', timeoutSeconds: 30, origin: 'foreground' }, action: 'create', skillId: 'alpha', port: asDomainPort(noService) }))
  assert.equal(res.warning, 'CONFIRM_UNAVAILABLE')
  // threshold: warn-once latch across repeated unavailable calls
  await noService.ask({ action: 'create', skillId: 'beta', mode: 'ask', timeoutSeconds: 30 })
  assert.equal(diagnostics.filter((d) => d.area === 'confirm' && d.event.code === 'confirm.unavailable').length, 1)

  // no call context at all (command/background path) → unavailable, prompt never called
  let promptCalls = 0
  const q = questionService(async () => { promptCalls += 1; return { answers: [{ id: CONFIRM_QUESTION_ID, selected: ['创建'] }] } })
  const noContext = createPlatformConfirmPort({ userQuestions: () => q.port })
  assert.equal(await noContext.ask({ action: 'create', skillId: 'alpha', mode: 'ask', timeoutSeconds: 30 }), 'unavailable')
  assert.equal(promptCalls, 0)

  // NO_PROVIDER / DELEGATED_CALLER / PROVIDER_ERROR / generic failure → unavailable (fail-open, not consent)
  for (const [code, message] of [['NO_PROVIDER', 'no answerer'], ['DELEGATED_CALLER', 'delegated'], ['PROVIDER_ERROR', 'boom'], ['BAD_TIMEOUT', 'bad timeout'], ['SOMETHING_ELSE', 'weird']] as const) {
    const failing = questionService(async () => { throw Object.assign(new Error(message), { code }) })
    const port = createPlatformConfirmPort({ userQuestions: () => failing.port })
    assert.equal(await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => port.ask({ action: 'create', skillId: 'alpha', mode: 'ask', timeoutSeconds: 30 })), 'unavailable', code)
  }

  // CALLER_NOT_LIVE: retry once with the registry's live root agent; confirmed by the live one
  const agents: Record<string, unknown> = { 'session-1': OTHER_AGENT }
  const seenAgents: unknown[] = []
  const retry = questionService(async (request) => {
    seenAgents.push(request.agent)
    if (request.agent === AGENT) throw errorWith('CALLER_NOT_LIVE')
    return { answers: [{ id: CONFIRM_QUESTION_ID, selected: ['创建'] }] }
  })
  const retryPort = createPlatformConfirmPort({ userQuestions: () => retry.port, liveAgent: (id) => agents[id] })
  const confirmed = await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => retryPort.ask({ action: 'create', skillId: 'alpha', mode: 'ask', timeoutSeconds: 30 }))
  assert.equal(confirmed, 'confirmed')
  assert.deepEqual(seenAgents, [AGENT, OTHER_AGENT])

  // CALLER_NOT_LIVE and no live root → unavailable (not confirmed)
  const noLive = questionService(async () => { throw errorWith('CALLER_NOT_LIVE') })
  const noLivePort = createPlatformConfirmPort({ userQuestions: () => noLive.port, liveAgent: () => undefined })
  assert.equal(await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => noLivePort.ask({ action: 'create', skillId: 'alpha', mode: 'ask', timeoutSeconds: 30 })), 'unavailable')

  // call cancellation signal is forwarded to the prompt
  const abortController = new AbortController()
  let promptSignal: AbortSignal | undefined
  const forwarding = questionService(async (request) => { promptSignal = request.signal; return { answers: [{ id: CONFIRM_QUESTION_ID, selected: ['取消'] }] } })
  const forwardPort = createPlatformConfirmPort({ userQuestions: () => forwarding.port })
  await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1', signal: abortController.signal }, () => forwardPort.ask({ action: 'create', skillId: 'alpha', mode: 'ask', timeoutSeconds: 30 }))
  assert.ok(promptSignal !== undefined)
})
