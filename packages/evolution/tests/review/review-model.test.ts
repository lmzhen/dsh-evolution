/**
 * Review pure model: cadence/debt accounting, delivery table, notice window, persisted-state
 * normalization, state-key hashing and prompt selection (old signals.advanceReview / debt-book /
 * delivery / review-notice semantics).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  advanceReview, cadenceSummary, createDebtBook, consumeDue, emptyState, kindOfDebt, markCompletion, mergeDue, normalizeReviewState,
  noticeAfter, planDelivery, REVIEW_DEFAULTS, rollbackCompletion, setNotice, shouldCompletionReview, shouldCompletionReview as completionReview,
  type DebtBook, type SignalConfig, type TurnSignals,
} from '../../src/domain/review/model.ts'
import { REVIEW_PROMPTS, reviewPrompt } from '../../src/shared/review-prompts.ts'
import { reviewResultRef, reviewArtifactId, reviewStateKey } from '../../src/domain/review/report.ts'
import { parseCuratorNominations } from '../../src/domain/curator/report.ts'
import { sha256Hex } from '../../src/shared/content.ts'

const signal = (over: Partial<TurnSignals> = {}): TurnSignals => ({ toolCalls: 1, userChars: 10, assistantChars: 10, memorySignal: false, skillSignal: false, ...over })
const config = (over: Partial<SignalConfig> = {}): SignalConfig => ({
  memoryInterval: 10, skillInterval: 10, substantiveMinToolCalls: 3, substantiveMinUserChars: 200, substantiveMinAgentChars: 500, resetOnFire: false, ...over,
})

test('advanceReview: non-substantive turn does not count, and a repeated turn number is ignored', () => {
  const state = emptyState()
  assert.equal(advanceReview(state, 1, signal({ toolCalls: 2, userChars: 20, assistantChars: 20 }), config()), null)
  assert.equal(state.lastTurn, 1)
  assert.equal(state.turnsSinceSkill, 0)
  const debt = advanceReview(state, 1, signal({ toolCalls: 50, userChars: 0, assistantChars: 0 }), config())
  assert.equal(debt, null, 'same turn number never advances twice')
  assert.equal(state.turnsSinceSkill, 0)
})

test('advanceReview: substantive by tool calls, user chars or agent chars; counters advance by tool calls (min 1)', () => {
  const s = emptyState()
  assert.equal(advanceReview(s, 1, signal({ toolCalls: 3, userChars: 0, assistantChars: 0 }), config()), null)
  assert.equal(s.turnsSinceSkill, 3)
  assert.equal(advanceReview(s, 2, signal({ toolCalls: 0, userChars: 250, assistantChars: 0 }), config()), null)
  assert.equal(s.turnsSinceSkill, 4, 'a zero-tool substantive turn counts as 1')
  assert.equal(advanceReview(s, 3, signal({ toolCalls: 0, userChars: 0, assistantChars: 600 }), config()), null)
  assert.equal(s.turnsSinceSkill, 5)
})

test('advanceReview: skill/memory signals advance their own counter by 1; thresholds fire the debt', () => {
  const s = emptyState()
  const cfg = config({ memoryInterval: 3, skillInterval: 2 })
  assert.equal(advanceReview(s, 1, signal({ toolCalls: 0, userChars: 300, skillSignal: true, memorySignal: true }), cfg), null)
  assert.equal(s.turnsSinceSkill, 1)
  assert.equal(s.turnsSinceMemory, 1)
  let debt = advanceReview(s, 2, signal({ toolCalls: 0, userChars: 300, skillSignal: true }), cfg)
  assert.deepEqual(debt, { memory: false, skill: true })
  assert.equal(s.turnsSinceSkill, 2, 'resetOnFire=false keeps counters monotonic until the consumption point')
  debt = advanceReview(s, 3, signal({ toolCalls: 0, userChars: 300, memorySignal: true }), cfg)
  assert.deepEqual(debt, { memory: true, skill: true })
  assert.equal(s.turnsSinceMemory, 3, 'the memory threshold (3) fires on the third signal')
})

test('advanceReview: resetOnFire=true zeros the fired counters', () => {
  const s = emptyState()
  const cfg = config({ memoryInterval: 4, skillInterval: 4, resetOnFire: true, substantiveMinToolCalls: 1 })
  assert.equal(advanceReview(s, 1, signal({ toolCalls: 2 }), cfg), null)
  const debt = advanceReview(s, 2, signal({ toolCalls: 2 }), cfg)
  assert.deepEqual(debt, { memory: true, skill: true })
  assert.equal(s.turnsSinceSkill, 0)
  assert.equal(s.turnsSinceMemory, 0)
})

test('debt book transitions: OR merge, monotone consume, completion one-shot, due warning, revision CAS', () => {
  let book: DebtBook = createDebtBook()
  book = mergeDue(book, { memory: true, skill: false })
  assert.equal(book.owed.memory, true)
  const rev1 = book.revision
  book = mergeDue(book, { memory: false, skill: true })
  assert.deepEqual(book.owed, { memory: true, skill: true })
  assert.ok(book.revision > rev1)
  const rev2 = book.revision
  assert.equal(mergeDue(book, null).revision, rev2, 'empty merge is a no-op and keeps the revision')
  book = consumeDue(book, { memory: true, skill: false })
  assert.deepEqual(book.owed, { memory: false, skill: true })
  book = consumeDue(book, { memory: true, skill: false })
  assert.deepEqual(book.owed, { memory: false, skill: true }, 'consume is monotone: never adds')
  book = markCompletion(book)
  assert.equal(book.completionFired, true)
  book = rollbackCompletion(book)
  assert.equal(book.completionFired, false)
  book = setNotice(book, { messageId: 'm1', turn: null })
  assert.equal(book.notice?.messageId, 'm1')
  assert.equal(book.revision > rev2, true)
})

test('notice window: only review prompts occupy it; result notices and foreign messages are ignored', () => {
  const reviewPromptNotice = { id: 'm1', source: { kind: 'evolution-review', form: 'notice', summary: 'auto-review:skill' } }
  const resultNotice = { id: 'm2', source: { kind: 'evolution-review', form: 'notice', summary: 'self-improvement review' } }
  const inserted = noticeAfter(undefined, { kind: 'inserted', message: reviewPromptNotice })
  assert.deepEqual(inserted.notice, { messageId: 'm1', turn: null })
  assert.equal(inserted.settled, false)
  assert.equal(noticeAfter(inserted.notice, { kind: 'inserted', message: resultNotice }).notice?.messageId, 'm1')
  const claimed = noticeAfter(inserted.notice, { kind: 'claimed', message: reviewPromptNotice, turn: 7 })
  assert.deepEqual(claimed.notice, { messageId: 'm1', turn: 7 })
  assert.equal(noticeAfter(claimed.notice, { kind: 'discarded', message: { id: 'other', source: reviewPromptNotice.source } }).settled, false)
  const settled = noticeAfter(claimed.notice, { kind: 'discarded', message: reviewPromptNotice })
  assert.equal(settled.settled, true)
  assert.equal(settled.notice, undefined)
  assert.equal(noticeAfter(undefined, { kind: 'discarded', message: reviewPromptNotice }).settled, true, 'a discard with no record still settles the window')
})

test('kindOfDebt reports combined/skill/null', () => {
  assert.equal(kindOfDebt({ memory: true, skill: true }), 'combined')
  assert.equal(kindOfDebt({ memory: false, skill: true }), 'skill')
  assert.equal(kindOfDebt({ memory: false, skill: false }), null)
})

test('shouldCompletionReview: only a completed turn that is proven long', () => {
  assert.equal(shouldCompletionReview('completed', 20, 20), true)
  assert.equal(shouldCompletionReview('completed', 19, 20), false)
  assert.equal(shouldCompletionReview('aborted', 100, 20), false)
  assert.equal(completionReview(undefined, 100, 20), false)
})

test('planDelivery table: mode x trigger; cadence requires debt; prompts/channels/oneShot are exact', () => {
  const prompts = REVIEW_PROMPTS
  assert.equal(planDelivery({ mode: 'aux', trigger: 'cadence', debt: { memory: false, skill: false }, prompts }), undefined)
  const auxCadence = planDelivery({ mode: 'aux', trigger: 'cadence', debt: { memory: true, skill: true }, prompts })
  assert.deepEqual(auxCadence, { mode: 'aux', trigger: 'cadence', kind: 'combined', tasks: ['memory', 'skill'], prompt: '', summary: '', channel: 'aux', oneShot: 'cadence-debt' })
  const injectCadence = planDelivery({ mode: 'inject', trigger: 'cadence', debt: { memory: false, skill: true }, prompts })
  assert.equal(injectCadence?.kind, 'skill')
  assert.equal(injectCadence?.channel, 'inject')
  assert.equal(injectCadence?.prompt, prompts.skill)
  assert.equal(injectCadence?.summary, cadenceSummary('skill'))
  assert.equal(injectCadence?.oneShot, 'cadence-debt')
  const injectCompletion = planDelivery({ mode: 'inject', trigger: 'completion', debt: undefined, prompts })
  assert.equal(injectCompletion?.prompt, prompts.completion)
  assert.equal(injectCompletion?.summary, 'completion review')
  assert.equal(injectCompletion?.channel, 'completion')
  assert.equal(injectCompletion?.oneShot, 'completion')
  const auxCompletion = planDelivery({ mode: 'aux', trigger: 'completion', debt: undefined, prompts })
  assert.deepEqual(auxCompletion, { mode: 'aux', trigger: 'completion', kind: 'skill', tasks: ['skill'], prompt: '', summary: '', channel: 'aux', oneShot: 'completion' })
})

test('normalizeReviewState: NaN/negative/foreign values fall back; pendingDebt survives only when non-empty', () => {
  assert.deepEqual(normalizeReviewState(null), emptyState())
  assert.deepEqual(normalizeReviewState({ turnsSinceMemory: -3, turnsSinceSkill: 'x', lastTurn: 2.9 }), { turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: 2 })
  assert.deepEqual(normalizeReviewState({ turnsSinceMemory: 4, turnsSinceSkill: 5, lastTurn: 9, pendingDebt: { memory: true, skill: false } }).pendingDebt, { memory: true, skill: false })
  assert.equal(normalizeReviewState({ pendingDebt: { memory: false, skill: false } }).pendingDebt, undefined)
})

test('prompts: manual review prompt picks the kind; defaults are the old frozen constants', () => {
  assert.equal(reviewPrompt('memory'), REVIEW_PROMPTS.memory)
  assert.equal(reviewPrompt('skill'), REVIEW_PROMPTS.skill)
  assert.equal(reviewPrompt('combined'), REVIEW_PROMPTS.combined)
  assert.match(REVIEW_PROMPTS.skill, /Review the conversation above/)
  assert.ok(!REVIEW_PROMPTS.skill.includes('[oversize]'), 'no dangling [oversize] marker in the prompt')
  const order = ['Signals include:', 'Read before writing.', 'Update when an existing class-level owner', 'A skill body contains reusable decisions:', 'Write skills only through skill_manage.'].map((text) => REVIEW_PROMPTS.skill.indexOf(text))
  assert.ok(order.every((index) => index >= 0), 'all prompt sections present')
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'prompt sections follow the decision order')
  assert.equal(REVIEW_DEFAULTS.reviewMemoryInterval, 10)
  assert.equal(REVIEW_DEFAULTS.reviewSkillInterval, 10)
  assert.equal(REVIEW_DEFAULTS.skillReviewCompletionMinToolCalls, 20)
  assert.equal(REVIEW_DEFAULTS.substantiveMinToolCalls, 3)
  assert.equal(REVIEW_DEFAULTS.substantiveMinUserChars, 200)
  assert.equal(REVIEW_DEFAULTS.substantiveMinAgentChars, 500)
})

test('artifact/resultRef/state key: deterministic ids and safe hashed session keys', () => {
  assert.equal(reviewArtifactId('run_abc'), 'review-run_abc')
  assert.equal(reviewResultRef('run_abc'), 'artifact:review-run_abc')
  assert.equal(reviewStateKey('sess-1:abc', sha256Hex), 'review.state:sess-1:abc')
  const unsafe = reviewStateKey('session/with spaces', sha256Hex)
  assert.match(unsafe, /^review\.state:h\.[0-9a-f]{32}$/)
  assert.equal(unsafe, reviewStateKey('session/with spaces', sha256Hex), 'hashed key is stable')
})

test('curator nominations: JSON only, invalid/self entries dropped with warnings, names validated', () => {
  const ok = parseCuratorNominations('```json\n{"prunings":[{"name":"old-skill"},"bad name"],"consolidations":[{"from":"a","into":"b"},"x",{"from":"c","into":"c"}]}\n```')
  assert.deepEqual(ok.prunings, ['old-skill'])
  assert.deepEqual(ok.consolidations, [{ from: 'a', into: 'b' }])
  assert.ok(ok.warnings.length >= 3)
  assert.deepEqual(parseCuratorNominations('not json').prunings, [])
  assert.match(parseCuratorNominations('not json').warnings[0] ?? '', /not valid JSON/)
  const ref = parseCuratorNominations(JSON.stringify({ consolidations: [{ from: 'a', into: 'b', mode: 'reference' }] }))
  assert.deepEqual(ref.consolidations, [{ from: 'a', into: 'b', mode: 'reference' }])
  const badMode = parseCuratorNominations(JSON.stringify({ consolidations: [{ from: 'a', into: 'b', mode: 'weird' }] }))
  assert.deepEqual(badMode.consolidations, [{ from: 'a', into: 'b' }])
  assert.ok(badMode.warnings.some((w) => w.includes('unknown mode')))
})
