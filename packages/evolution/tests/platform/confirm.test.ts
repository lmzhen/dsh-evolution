/**
 * Platform confirm port tests (G3 tools; 28 §5.5 / 16b DCR-007): the real
 * `userQuestions.ask` → `ConfirmPort` adapter composed with the domain `resolveConfirm`.
 * Covers auto (never asks), ask confirmed/declined, dismissals, timeout-mode deadline
 * (adapter-enforced race + aborted prompt signal), unavailable (no service / no live root
 * / CALLER_NOT_LIVE retry / NO_PROVIDER / provider error) → proceed + CONFIRM_UNAVAILABLE
 * warning, warn-once, and "never invents confirmed". No real host/home.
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
  type ConfirmTimer,
  type UserQuestionsPort,
} from '../../src/platform/confirm.ts'
import { resolveConfirm, type ConfirmPort, type ConfirmRequest } from '../../src/domain/policy/confirm.ts'

type AskHandler = (request: { questions: AskQuestionItem[]; agent?: unknown; signal?: AbortSignal }) => Promise<{ answers: Array<{ id: string; selected: string[] }> }>

function questionService(handler: AskHandler): { port: UserQuestionsPort; calls: Array<{ request: { questions: AskQuestionItem[]; agent?: unknown; signal?: AbortSignal } }> } {
  const calls: Array<{ request: { questions: AskQuestionItem[]; agent?: unknown; signal?: AbortSignal } }> = []
  const port: UserQuestionsPort = { ask: async (request) => { calls.push({ request }); return handler(request) } }
  return { port, calls }
}

function asDomainPort(port: { ask(req: ConfirmRequest): Promise<'confirmed' | 'declined' | 'timeout' | 'unavailable'> }): ConfirmPort {
  return port as unknown as ConfirmPort
}

function errorWith(code: string): Error {
  return Object.assign(new Error(`platform ${code}`), { code })
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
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
  assert.equal(auto.proceed, true)
  assert.equal(auto.outcome, 'skipped')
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
  assert.equal(res.proceed, true)
  assert.equal(res.outcome, 'confirmed')
  assert.equal(res.warning, null)
  assert.equal(res.audit.confirmed, true)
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

test('confirm: timeout mode enforces its own deadline, aborts the prompt signal and maps to timeout → SKILL_CONFIRM_TIMED_OUT', async () => {
  const captured: { signal?: AbortSignal; agent?: unknown } = {}
  const pending = deferred<{ answers: Array<{ id: string; selected: string[] }> }>()
  const q = questionService(async (request) => {
    captured.signal = request.signal
    captured.agent = request.agent
    return await pending.promise
  })
  const timers: Array<() => void> = []
  let timeoutMsSeen: number | undefined
  const port = createPlatformConfirmPort({
    userQuestions: () => q.port,
    schedule: (fire, ms): ConfirmTimer => { timeoutMsSeen = ms; timers.push(fire); return { cancel() {} } },
  })
  const asking = runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => port.ask({ action: 'archive', skillId: 'beta', mode: 'timeout', timeoutSeconds: 5 }))
  // wait until the prompt was issued, then fire the deadline
  for (let i = 0; i < 50 && timers.length === 0; i += 1) await new Promise((r) => setTimeout(r, 1))
  assert.equal(timers.length, 1)
  assert.equal(timeoutMsSeen, 5000)
  assert.equal(captured.agent, AGENT)
  assert.equal(captured.signal?.aborted, false)
  timers[0]!()
  const out = await asking
  assert.equal(out, 'timeout')
  assert.equal(captured.signal?.aborted, true)
  // a rejected late answer must not turn the deadline into a decline or crash
  pending.reject(errorWith('ASK_ABORTED'))
  await new Promise((r) => setTimeout(r, 5))

  // an ASK_ABORTED raised by our own deadline abort is still a timeout, not a dismissal
  const abortAware = questionService(async (request) => await new Promise((_resolve, reject) => {
    request.signal?.addEventListener('abort', () => reject(errorWith('ASK_ABORTED')))
  }))
  let fireAbort: (() => void) | undefined
  const portAbort = createPlatformConfirmPort({
    userQuestions: () => abortAware.port,
    schedule: (fn): ConfirmTimer => { fireAbort = fn; return { cancel() {} } },
  })
  const abortAsk = runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => portAbort.ask({ action: 'create', skillId: 'gamma', mode: 'timeout', timeoutSeconds: 3 }))
  for (let i = 0; i < 50 && fireAbort === undefined; i += 1) await new Promise((r) => setTimeout(r, 1))
  fireAbort!()
  assert.equal(await abortAsk, 'timeout')

  // composition: the timeout outcome surfaces as SKILL_CONFIRM_TIMED_OUT (retryable, not a decline)
  let fireComposed: (() => void) | undefined
  const hanging = questionService(async () => await new Promise(() => {}))
  const portComposed = createPlatformConfirmPort({
    userQuestions: () => hanging.port,
    schedule: (fn): ConfirmTimer => { fireComposed = fn; return { cancel() {} } },
  })
  const composed = runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => resolveConfirm({ settings: { mode: 'timeout', timeoutSeconds: 7, origin: 'foreground' }, action: 'create', skillId: 'gamma', port: asDomainPort(portComposed) }))
  for (let i = 0; i < 50 && fireComposed === undefined; i += 1) await new Promise((r) => setTimeout(r, 1))
  fireComposed!()
  const err = await composed.then(() => { throw new Error('expected timeout rejection') }, (e: { code?: string; params?: Record<string, unknown> }) => e)
  assert.equal(err.code, 'SKILL_CONFIRM_TIMED_OUT')
  assert.equal(err.params?.skillId, 'gamma')
})

test('confirm: unavailable paths proceed with CONFIRM_UNAVAILABLE warning; CALLER_NOT_LIVE retries the live root; warn-once', async () => {
  // no userQuestions service → unavailable; composition proceeds + CONFIRM_UNAVAILABLE + audit confirmed:false
  const warnings: string[] = []
  const diagnostics: Array<{ area: string; event: { code: string; detail?: string } }> = []
  const noService = createPlatformConfirmPort({ warn: (m) => warnings.push(m), diagnostics: { record: (area, event) => diagnostics.push({ area, event }) } })
  const res = await runWithConfirmCall({ agent: AGENT, sessionId: 'session-1' }, () => resolveConfirm({ settings: { mode: 'ask', timeoutSeconds: 30, origin: 'foreground' }, action: 'create', skillId: 'alpha', port: asDomainPort(noService) }))
  assert.equal(res.proceed, true)
  assert.equal(res.outcome, 'unavailable')
  assert.equal(res.warning, 'CONFIRM_UNAVAILABLE')
  assert.equal(res.audit.confirmed, false)
  // threshold: warn-once latch across repeated unavailable calls
  await noService.ask({ action: 'create', skillId: 'beta', mode: 'ask', timeoutSeconds: 30 })
  assert.equal(warnings.length, 1)
  assert.equal(diagnostics.filter((d) => d.area === 'confirm' && d.event.code === 'confirm.unavailable').length, 1)

  // no call context at all (command/background path) → unavailable, prompt never called
  let promptCalls = 0
  const q = questionService(async () => { promptCalls += 1; return { answers: [{ id: CONFIRM_QUESTION_ID, selected: ['创建'] }] } })
  const noContext = createPlatformConfirmPort({ userQuestions: () => q.port })
  assert.equal(await noContext.ask({ action: 'create', skillId: 'alpha', mode: 'ask', timeoutSeconds: 30 }), 'unavailable')
  assert.equal(promptCalls, 0)

  // NO_PROVIDER / DELEGATED_CALLER / PROVIDER_ERROR / generic failure → unavailable (fail-open, not consent)
  for (const [code, message] of [['NO_PROVIDER', 'no answerer'], ['DELEGATED_CALLER', 'delegated'], ['PROVIDER_ERROR', 'boom'], ['SOMETHING_ELSE', 'weird']] as const) {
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
