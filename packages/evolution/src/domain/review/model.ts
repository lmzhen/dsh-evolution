/**
 * Review model (pure): cadence/debt accounting, delivery plan, notice window and the persisted
 * per-session review state (old `review-executor`/`debt-book`/`delivery`/`signals.advanceReview`
 * semantics, 03 §A1; 10 §6.6).
 *
 * Review stays in-process (`reviewMode: 'aux'`): the frozen parent prefix is reused inside the
 * plugin's own tool loop, no child session is created and nothing is appended to the parent
 * conversation. `inject` is the compatibility channel driven by the platform adapter. This module
 * has no IO, no clock and no host — every transition is a pure function; the service owns the
 * persistence (`review.state` meta) and the debt book store.
 */
import type { ReviewKind } from '../../shared/review-prompts.ts'
export type ReviewMode = 'aux' | 'inject'
export type ReviewTrigger = 'cadence' | 'completion'
export type DebtDomain = 'memory' | 'skill'

/** Work owed at the next completed boundary (persisted mirror: `ReviewState.pendingDebt`). */
export interface ReviewDebt {
  memory: boolean
  skill: boolean
}

/** One completed turn's measured signals (platform fold: tool calls, chars, memory/skill signals). */
export interface TurnSignals {
  toolCalls: number
  userChars: number
  assistantChars: number
  memorySignal: boolean
  skillSignal: boolean
}

/** Persisted per-session counters (`meta('review.state:<sessionId>')`). */
export interface ReviewState {
  turnsSinceMemory: number
  turnsSinceSkill: number
  lastTurn: number
  pendingDebt?: ReviewDebt
  /** Completed-turn tool-call accumulator for the completion review channel. */
  completionToolCalls?: number
  /** Completion review one-shot latch; survives service restart. */
  completionFired?: boolean
}

/** The cadence knobs `advanceReview` consumes. */
export interface SignalConfig {
  memoryInterval: number
  skillInterval: number
  substantiveMinToolCalls: number
  substantiveMinUserChars: number
  substantiveMinAgentChars: number
  /** false (0.3.40 semantics): counters stay monotonic and are zeroed at the consumption point. */
  resetOnFire?: boolean
}

export const REVIEW_DEFAULTS = {
  reviewMemoryInterval: 10,
  reviewSkillInterval: 10,
  reviewTimeoutMs: 300_000,
  reviewMaxRounds: 12,
  reviewMaxToolCalls: 50,
  skillReviewTrigger: 'cadence' as const,
  skillReviewCompletionMinToolCalls: 20,
  substantiveMinToolCalls: 3,
  substantiveMinUserChars: 200,
  substantiveMinAgentChars: 500,
  maxRounds: 200,
  maxToolCalls: 500,
} as const

/** The row knobs resolved once per boundary (`review.*` config; defaults above). */
export interface ReviewSettings {
  reviewEnabled: boolean
  reviewMode: ReviewMode
  reviewMemoryInterval: number
  reviewSkillInterval: number
  reviewTimeoutMs: number
  reviewMaxRounds: number
  reviewMaxToolCalls: number
  skillReviewTrigger: 'cadence' | 'completion' | 'both'
  skillReviewCompletionMinToolCalls: number
  reviewWakeInject: boolean
  reviewNotice: ReviewNoticeMode
  /** Substantive-turn thresholds (policy snapshot in 0.69.1; deployment constants in 1.0). */
  substantiveMinToolCalls: number
  substantiveMinUserChars: number
  substantiveMinAgentChars: number
}

/** How result notices enter the parent conversation: only non-completed outcomes, all outcomes, or none. */
export type ReviewNoticeMode = 'errors' | 'all' | 'off'

/** Whether one finished aux review result notice should be delivered. */
export function reviewNoticeAllowed(mode: ReviewNoticeMode, status: string): boolean {
  return mode === 'all' || (mode === 'errors' && status !== 'completed')
}

/** One delivered review prompt that has not settled yet (queue-backed window). */
export interface ReviewNotice {
  messageId: string
  turn: number | null
}

/** One session's whole review-work account (`DebtBookStore` is the single in-process owner). */
export interface DebtBook {
  owed: ReviewDebt
  notice: ReviewNotice | undefined
  completionFired: boolean
  revision: number
}

export const REVIEW_NOTICE_KIND = 'evolution-review'
export const REVIEW_NOTICE_LEGACY_KIND = 'plugin:dsh-evolution-review'
export const REVIEW_RESULT_SUMMARY = 'self-improvement review'

/** The subset of a platform inbox message the notice window reads. */
export interface NoticeMessage {
  id: string
  source?: { kind?: string; form?: string; summary?: string } | undefined
}

export type NoticeEventKind = 'inserted' | 'claimed' | 'discarded'

/** Whether a message is a review PROMPT notice of ours (result notices never occupy the window). */
export function isReviewNotice(message: NoticeMessage): boolean {
  const source = message.source
  if (source?.form !== 'notice') return false
  if (source.kind !== REVIEW_NOTICE_KIND && source.kind !== REVIEW_NOTICE_LEGACY_KIND) return false
  return source.summary === undefined || !source.summary.startsWith(REVIEW_RESULT_SUMMARY)
}

/** Whether a message is a review RESULT notice (advisory outcome report; never occupies the prompt window). */
export function isReviewResultNotice(message: NoticeMessage): boolean {
  const source = message.source
  if (source?.form !== 'notice') return false
  if (source.kind !== REVIEW_NOTICE_KIND && source.kind !== REVIEW_NOTICE_LEGACY_KIND) return false
  return typeof source.summary === 'string' && source.summary.startsWith(REVIEW_RESULT_SUMMARY)
}

/** Short, direct review result notice text: outcome plus a clipped failure reason when present. */
export function reviewNoticeText(kind: string, status: string, detail?: string | undefined): string {
  const base = `self-improvement review (${kind}): ${status}`
  const flat = typeof detail === 'string' ? detail.replace(/\s+/g, ' ').trim() : ''
  if (flat === '' || flat.toLowerCase() === status.toLowerCase()) return `${base}.`
  return `${base} — ${flat.length <= 160 ? flat : `${flat.slice(0, 157)}...`}`
}

/** Fold one inbox notification into the outstanding notice (old `noticeAfter` rules). */
export function noticeAfter(
  current: ReviewNotice | undefined,
  event: { kind: NoticeEventKind; message: NoticeMessage; turn?: number | undefined },
): { notice: ReviewNotice | undefined; settled: boolean } {
  if (!isReviewNotice(event.message)) return { notice: current, settled: false }
  if (event.kind === 'inserted') return { notice: { messageId: event.message.id, turn: null }, settled: false }
  if (event.kind === 'claimed') return { notice: { messageId: event.message.id, turn: event.turn ?? null }, settled: false }
  if (current !== undefined && current.messageId !== event.message.id) return { notice: current, settled: false }
  return { notice: undefined, settled: true }
}

export function emptyDebt(): ReviewDebt {
  return { memory: false, skill: false }
}

export function emptyState(): ReviewState {
  return { turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: -1 }
}

export function createDebtBook(): DebtBook {
  return { owed: emptyDebt(), notice: undefined, completionFired: false, revision: 0 }
}

export function hasDebt(debt: ReviewDebt | null | undefined): debt is ReviewDebt {
  return debt !== null && debt !== undefined && (debt.memory || debt.skill)
}

/** The ONE OR rule: every debt source is combined here; empty input is undefined. */
export function orDebt(...debts: ReadonlyArray<ReviewDebt | null | undefined>): ReviewDebt | undefined {
  let memory = false
  let skill = false
  for (const debt of debts) {
    if (debt === null || debt === undefined) continue
    memory = memory || debt.memory
    skill = skill || debt.skill
  }
  return memory || skill ? { memory, skill } : undefined
}

/** The domains one debt covers, in stable memory→skill order. */
export function debtDomains(debt: ReviewDebt | null | undefined): readonly DebtDomain[] {
  if (!hasDebt(debt)) return []
  return [...(debt.memory ? ['memory' as const] : []), ...(debt.skill ? ['skill' as const] : [])]
}

/** The one review kind a combined delivery reports. */
export function kindOfDebt(debt: ReviewDebt | null | undefined): ReviewKind | null {
  if (!hasDebt(debt)) return null
  if (debt.memory && debt.skill) return 'combined'
  return debt.memory ? 'memory' : 'skill'
}

function transition(book: DebtBook, next: Omit<DebtBook, 'revision'>): DebtBook {
  const owedSame = next.owed.memory === book.owed.memory && next.owed.skill === book.owed.skill
  const noticeSame = next.notice?.messageId === book.notice?.messageId && next.notice?.turn === book.notice?.turn
  if (owedSame && noticeSame && next.completionFired === book.completionFired) return book
  return { ...next, revision: book.revision + 1 }
}

export function mergeDue(book: DebtBook, debt: ReviewDebt | null | undefined): DebtBook {
  const merged = orDebt(book.owed, debt)
  return transition(book, { ...book, owed: merged ?? emptyDebt() })
}

export function consumeDue(book: DebtBook, taken: ReviewDebt): DebtBook {
  return transition(book, {
    ...book,
    owed: { memory: book.owed.memory && !taken.memory, skill: book.owed.skill && !taken.skill },
  })
}

export function setNotice(book: DebtBook, notice: ReviewNotice | undefined): DebtBook {
  return transition(book, { ...book, notice })
}

export function markCompletion(book: DebtBook): DebtBook {
  return transition(book, { ...book, completionFired: true })
}

export function rollbackCompletion(book: DebtBook): DebtBook {
  return transition(book, { ...book, completionFired: false })
}

/** Whether the persisted review state can be read without NaN/negative counters. */
export function normalizeReviewState(raw: unknown): ReviewState {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return emptyState()
  const value = raw as Record<string, unknown>
  const num = (input: unknown, fallback: number): number =>
    typeof input === 'number' && Number.isFinite(input) && input >= 0 ? Math.floor(input) : fallback
  const pending = value.pendingDebt
  const pendingDebt: ReviewDebt | undefined = typeof pending === 'object' && pending !== null
    ? { memory: (pending as { memory?: unknown }).memory === true, skill: (pending as { skill?: unknown }).skill === true }
    : undefined
  return {
    turnsSinceMemory: num(value.turnsSinceMemory, 0),
    turnsSinceSkill: num(value.turnsSinceSkill, 0),
    lastTurn: typeof value.lastTurn === 'number' && Number.isFinite(value.lastTurn) ? Math.floor(value.lastTurn) : -1,
    ...(pendingDebt !== undefined && hasDebt(pendingDebt) ? { pendingDebt } : {}),
    ...(typeof value.completionToolCalls === 'number' && Number.isFinite(value.completionToolCalls) && value.completionToolCalls > 0 ? { completionToolCalls: Math.floor(value.completionToolCalls) } : {}),
    ...(value.completionFired === true ? { completionFired: true } : {}),
  }
}

/**
 * Compute review cadence after `turn/end` (old `advanceReview`). One call per turn number;
 * `substantive` is recomputed from the measured turn; counters advance by the turn's tool-call
 * count (min 1) or by 1 when the turn carried the domain's signal; with `resetOnFire: false`
 * the counters stay monotonic and the caller resets them at the consumption point.
 */
export function advanceReview(state: ReviewState, turn: number, signal: TurnSignals, config: SignalConfig): ReviewDebt | null {
  if (turn === state.lastTurn) return null
  state.lastTurn = turn
  const substantive = signal.toolCalls >= config.substantiveMinToolCalls
    || signal.userChars >= config.substantiveMinUserChars
    || signal.assistantChars >= config.substantiveMinAgentChars
  if (!substantive) return null
  state.turnsSinceMemory += signal.memorySignal ? 1 : Math.max(1, signal.toolCalls)
  state.turnsSinceSkill += signal.skillSignal ? 1 : Math.max(1, signal.toolCalls)
  const memoryDue = state.turnsSinceMemory >= config.memoryInterval
  const skillDue = state.turnsSinceSkill >= config.skillInterval
  if (!memoryDue && !skillDue) return null
  if (config.resetOnFire !== false) {
    if (memoryDue) state.turnsSinceMemory = 0
    if (skillDue) state.turnsSinceSkill = 0
  }
  return { memory: memoryDue, skill: skillDue }
}

/** Completion-channel decision: task finished normally AND the session is proven long. */
export function shouldCompletionReview(reasonKind: string | undefined, sessionToolCalls: number, minToolCalls: number): boolean {
  return reasonKind === 'completed' && sessionToolCalls >= minToolCalls
}

/** One delivery the executor must perform (`mode × trigger → kind/tasks/prompt/summary/channel/oneShot`). */
export interface DeliveryPlan {
  mode: ReviewMode
  trigger: ReviewTrigger
  kind: ReviewKind
  tasks: readonly DebtDomain[]
  prompt: string
  summary: string
  channel: 'inject' | 'aux' | 'completion'
  oneShot: 'cadence-debt' | 'completion'
  cadenceSummary?: string
}

export const COMPLETION_REVIEW_SUMMARY = 'completion review'

/** Queue summary naming the review kind (old `cadenceSummary`). */
export function cadenceSummary(kind: ReviewKind): string {
  return `auto-review:${kind}`
}

/** The four delivery rows as one pure plan table (old `planDelivery`; inject stays supported). */
export function planDelivery(input: {
  mode: ReviewMode
  trigger: ReviewTrigger
  debt: ReviewDebt | null | undefined
  prompts: { memory: string; skill: string; combined: string; completion: string }
}): DeliveryPlan | undefined {
  if (input.trigger === 'completion') {
    if (input.mode === 'inject') {
      return {
        mode: 'inject',
        trigger: 'completion',
        kind: 'skill',
        tasks: ['skill'],
        prompt: input.prompts.completion,
        summary: COMPLETION_REVIEW_SUMMARY,
        channel: 'completion',
        oneShot: 'completion',
      }
    }
    return { mode: 'aux', trigger: 'completion', kind: 'skill', tasks: ['skill'], prompt: '', summary: '', channel: 'aux', oneShot: 'completion' }
  }
  if (!hasDebt(input.debt)) return undefined
  const kind = kindOfDebt(input.debt)
  if (kind === null) return undefined
  const tasks: readonly DebtDomain[] = debtDomains(input.debt)
  if (input.mode === 'inject') {
    return {
      mode: 'inject',
      trigger: 'cadence',
      kind,
      tasks,
      prompt: input.prompts[kind],
      summary: cadenceSummary(kind),
      channel: 'inject',
      oneShot: 'cadence-debt',
      cadenceSummary: cadenceSummary(kind),
    }
  }
  return { mode: 'aux', trigger: 'cadence', kind, tasks, prompt: '', summary: '', channel: 'aux', oneShot: 'cadence-debt' }
}
