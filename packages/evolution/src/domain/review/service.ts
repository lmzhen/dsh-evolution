/**
 * ReviewService — the review domain service (old `evolution-review` orchestration ported to the
 * 1.0 kernel; 10 §6.5/§6.6, DCR-G3-CUR-2).
 *
 * Scope: deterministic trigger/cadence/completion planning over one completed turn (`turnEnd`),
 * the in-process aux review run (`run` → executor over injected ports, or typed
 * `NEEDS_LIVE_SESSION` when no live model/tool port exists), completion recording (`run` row +
 * `review.completed`/`review.failed` event + `review.report` artifact), the persisted per-session
 * counters (`review.state:<sid>` meta), the debt book / notice window, and the read-only analyzer
 * report (`analyze`/`view`). No child session is created and nothing is appended to the parent;
 * inject-mode delivery is the platform adapter's job (the service returns the delivery plan and
 * ack hooks). Every write goes through `home.state` (B tx) / `home.run`; there is no second store.
 */
import { sha256Hex } from '../../shared/content.ts'
import { isEvolutionError } from '../../shared/errors.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { DomainHost } from '../policy/ports.ts'
import { FeedbackService } from '../skills/feedback-service.ts'
import { HealthService } from '../skills/health/health.ts'
import { GraphService } from '../skills/learning-graph.ts'
import { ReplayService } from '../skills/replay.ts'
import { SkillService } from '../skills/skill-service.ts'
import { UsageService } from '../skills/usage-service.ts'
import { analyzeReview, findingsOf, type AnalyzerDeps, type AnalyzerReport, type ReviewFinding } from './analyzers.ts'
import { DebtBookStore } from './debt.ts'
import { isReviewUnavailable, runReview, type ReviewBoundary, type ReviewExecutionResult, type ReviewPorts, type ReviewUnavailable } from './executor.ts'
import {
  advanceReview, hasDebt, kindOfDebt, normalizeReviewState, planDelivery, REVIEW_DEFAULTS,
  shouldCompletionReview, type DeliveryPlan, type ReviewDebt, type ReviewKind, type ReviewMode, type ReviewNotice, type ReviewSettings,
  type ReviewState, type ReviewTrigger, type TurnSignals,
} from './model.ts'
import { REVIEW_PROMPTS } from './prompts.ts'
import { buildRunReport, isCompletedRun, reviewStateKey, runEventPayload, type ReviewRunReport } from './report.ts'

export const REVIEW_CONFIG = {
  enabled: 'review.reviewEnabled',
  mode: 'review.reviewMode',
  memoryInterval: 'review.reviewMemoryInterval',
  skillInterval: 'review.reviewSkillInterval',
  timeoutMs: 'review.reviewTimeoutMs',
  maxRounds: 'review.reviewMaxRounds',
  maxToolCalls: 'review.reviewMaxToolCalls',
  trigger: 'review.skillReviewTrigger',
  completionMinToolCalls: 'review.skillReviewCompletionMinToolCalls',
  wakeInject: 'review.reviewWakeInject',
  notice: 'review.reviewNotice',
  sessionScoped: 'review.sessionScoped',
} as const

function cfgBool(config: DomainHost['config'] | undefined, key: string, fallback: boolean): boolean {
  const raw = config?.get<unknown>(key)
  return typeof raw === 'boolean' ? raw : fallback
}

function cfgNumber(config: DomainHost['config'] | undefined, key: string, fallback: number, min: number, max?: number): number {
  const raw = config?.get<unknown>(key)
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min) return fallback
  return max === undefined ? raw : Math.min(raw, max)
}

/** Resolve the review settings from the live `review.*` config (clamped; defaults are frozen constants). */
export function resolveReviewSettings(config: DomainHost['config'] | undefined, substantive?: { minToolCalls?: number; minUserChars?: number; minAgentChars?: number }): ReviewSettings {
  const triggerRaw = config?.get<unknown>(REVIEW_CONFIG.trigger)
  const trigger: ReviewSettings['skillReviewTrigger'] = triggerRaw === 'completion' || triggerRaw === 'both' ? triggerRaw : 'cadence'
  const modeRaw = config?.get<unknown>(REVIEW_CONFIG.mode)
  const mode: ReviewMode = modeRaw === 'inject' ? 'inject' : 'aux'
  return {
    reviewEnabled: cfgBool(config, REVIEW_CONFIG.enabled, true),
    reviewMode: mode,
    reviewMemoryInterval: cfgNumber(config, REVIEW_CONFIG.memoryInterval, REVIEW_DEFAULTS.reviewMemoryInterval, 1),
    reviewSkillInterval: cfgNumber(config, REVIEW_CONFIG.skillInterval, REVIEW_DEFAULTS.reviewSkillInterval, 1),
    reviewTimeoutMs: cfgNumber(config, REVIEW_CONFIG.timeoutMs, REVIEW_DEFAULTS.reviewTimeoutMs, 1, 2_147_483_647),
    reviewMaxRounds: cfgNumber(config, REVIEW_CONFIG.maxRounds, REVIEW_DEFAULTS.reviewMaxRounds, 1, REVIEW_DEFAULTS.maxRounds),
    reviewMaxToolCalls: cfgNumber(config, REVIEW_CONFIG.maxToolCalls, REVIEW_DEFAULTS.reviewMaxToolCalls, 1, REVIEW_DEFAULTS.maxToolCalls),
    skillReviewTrigger: trigger,
    skillReviewCompletionMinToolCalls: cfgNumber(config, REVIEW_CONFIG.completionMinToolCalls, REVIEW_DEFAULTS.skillReviewCompletionMinToolCalls, 1),
    reviewWakeInject: cfgBool(config, REVIEW_CONFIG.wakeInject, true),
    reviewNotice: cfgBool(config, REVIEW_CONFIG.notice, true),
    sessionScoped: cfgBool(config, REVIEW_CONFIG.sessionScoped, false),
    substantiveMinToolCalls: substantive?.minToolCalls ?? REVIEW_DEFAULTS.substantiveMinToolCalls,
    substantiveMinUserChars: substantive?.minUserChars ?? REVIEW_DEFAULTS.substantiveMinUserChars,
    substantiveMinAgentChars: substantive?.minAgentChars ?? REVIEW_DEFAULTS.substantiveMinAgentChars,
  }
}

export interface ReviewServiceDeps {
  skill?: SkillService
  health?: HealthService
  feedback?: FeedbackService
  usage?: UsageService
  graph?: GraphService
  replay?: ReplayService
  now?: () => number
  /** Default ports for aux runs (platform adapter supplies these). */
  ports?: ReviewPorts
  substantive?: { minToolCalls?: number; minUserChars?: number; minAgentChars?: number }
  /** Run owner override (tests); defaults to the kernel instance + this pid. */
  owner?: { instanceId: string; pid: number }
  debt?: DebtBookStore
}

export interface TurnEndInput {
  sessionId: string
  turn: number
  /** Platform turn-end reason kind (`completed`, `aborted`, ...); default completed. */
  reasonKind?: string
  signals: TurnSignals
}

export interface TurnEndResult {
  ok: true
  plan: DeliveryPlan | null
  delivery: 'inject' | 'aux' | 'completion' | null
  owed: ReviewDebt
  state: ReviewState
  dueWarned: boolean
  persisted: boolean
  cumulativeToolCalls: number
}

export interface ReviewView {
  enabled: boolean
  mode: ReviewMode
  settings: ReviewSettings
  state: { sessions: Array<{ key: string } & ReviewState>; count: number; persisted: boolean }
  lastRun: Record<string, unknown> | null
  findings: ReviewFinding[]
  quality: Array<{ skillId: string; score: number; warn: boolean }>
  warnings: string[]
  generatedAt: number
}

export interface ReviewRunInput {
  sessionId: string
  /** Review kind/domain; defaults to the owed debt's kind (or `skill`). */
  kind?: ReviewKind
  trigger?: ReviewTrigger | 'manual'
  boundary?: ReviewBoundary
  ports?: ReviewPorts
  signal?: AbortSignal
  actor?: Actor
  timeoutMs?: number
  maxRounds?: number
  maxToolCalls?: number
  deadlineAt?: number
}

export interface ReviewRunSuccess {
  ok: boolean
  runId: string
  reportId: string
  resultRef: string
  status: ReviewExecutionResult['status']
  event: 'review.completed' | 'review.failed'
  kind: ReviewKind
  sessionId: string
  execution: ReviewExecutionResult
  findings: ReviewFinding[]
  report: ReviewRunReport
  message: string
}

export type ReviewRunResult =
  | ReviewRunSuccess
  | { ok: false; status: 'unavailable'; code: 'NEEDS_LIVE_SESSION'; detail: string }
  | { ok: false; status: 'skipped'; code: 'RUN_ACTIVE'; detail: string; runId?: string }

function parseJsonObject(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function failedExecution(error: string): ReviewExecutionResult {
  return { status: 'failed', finalText: '', actions: [], requests: 0, toolCalls: 0, waitCount: 0, done: false, hitRoundLimit: false, error, trace: [] }
}

export class ReviewService {
  readonly #host: DomainHost
  readonly #skill: SkillService
  readonly #health: HealthService
  readonly #feedback: FeedbackService
  readonly #usage: UsageService
  readonly #graph: GraphService | undefined
  readonly #replay: ReplayService | undefined
  readonly #now: () => number
  readonly #ports: ReviewPorts | undefined
  readonly #substantive: ReviewServiceDeps['substantive']
  readonly #owner: { instanceId: string; pid: number } | undefined
  readonly #debt: DebtBookStore
  readonly #cumulative = new Map<string, number>()
  readonly #inflight = new Map<string, number>()

  constructor(host: DomainHost, deps: ReviewServiceDeps = {}) {
    this.#host = host
    this.#skill = deps.skill ?? new SkillService(host)
    this.#health = deps.health ?? new HealthService(host, { skill: this.#skill })
    this.#feedback = deps.feedback ?? new FeedbackService(host.home, { config: host.config, now: () => this.#now() })
    this.#usage = deps.usage ?? new UsageService(host)
    this.#graph = deps.graph
    this.#replay = deps.replay
    this.#now = deps.now ?? host.now
    this.#ports = deps.ports
    this.#substantive = deps.substantive
    this.#owner = deps.owner
    this.#debt = deps.debt ?? new DebtBookStore()
  }

  /** The G1b FeedbackService used by the review row/commands (`evolutionReview.feedback`). */
  get feedback(): FeedbackService {
    return this.#feedback
  }

  /** Live review settings (clamped). */
  settings(): ReviewSettings {
    return resolveReviewSettings(this.#host.config, this.#substantive)
  }

  /* ---------------- persisted per-session state ---------------- */

  #stateKey(sessionId: string): string {
    return reviewStateKey(sessionId, sha256Hex)
  }

  /** The persisted counters for one session (empty baseline when absent/unreadable). */
  state(sessionId: string): ReviewState {
    const raw = this.#host.home.read((reader) => reader.getMeta(this.#stateKey(sessionId)))
    return normalizeReviewState(parseJsonObject(raw))
  }

  /** All persisted review state rows (bounded by the meta key prefix; newest first by key). */
  states(): Array<{ key: string } & ReviewState> {
    return this.#host.home.read((reader) => Object.entries(reader.listMeta('review.state:')))
      .map(([key, value]) => ({ key, ...normalizeReviewState(parseJsonObject(value)) }))
      .sort((a, b) => a.key.localeCompare(b.key))
  }

  /**
   * Persist one session's counters + the owed mirror (`pendingDebt`) in one `review.state` B tx.
   * A concurrent writer makes the CAS fail; the caller's state is recomputed from the fresh value
   * (the persisted counters are monotonic between consumption points).
   */
  async #persist(sessionId: string, state: ReviewState, owed: ReviewDebt): Promise<ReviewState> {
    const key = this.#stateKey(sessionId)
    const next: ReviewState = {
      turnsSinceMemory: state.turnsSinceMemory,
      turnsSinceSkill: state.turnsSinceSkill,
      lastTurn: state.lastTurn,
      ...(hasDebt(owed) ? { pendingDebt: owed } : {}),
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const prev = this.#host.home.read((reader) => reader.getMeta(key))
      try {
        await this.#host.home.state({
          kind: 'review.state',
          actor: { type: 'system' },
          meta: [{ key, value: JSON.stringify(next), expect: prev }],
        })
        return next
      } catch (error) {
        if (isEvolutionError(error) && error.code === 'STALE' && attempt < 2) continue
        throw error
      }
    }
    throw new Error('review.state persist retry exhausted')
  }

  /* ---------------- debt book + notice window ---------------- */

  debtBook(sessionId: string): ReturnType<DebtBookStore['read']> {
    return this.#debt.read(sessionId)
  }

  /**
   * Fold one inbox notification into the session's outstanding notice window. When the tracked
   * notice leaves the queue (discarded / claimed turn ended), the counting window restarts.
   */
  async noticeEvent(sessionId: string, event: { kind: 'inserted' | 'claimed' | 'discarded'; message: { id: string; source?: { kind?: string; form?: string; summary?: string } }; turn?: number }): Promise<{ settled: boolean; notice: ReviewNotice | null }> {
    const result = this.#debt.foldNoticeEvent(sessionId, event)
    if (result.settled) {
      const state = this.state(sessionId)
      await this.#persist(sessionId, { ...state, turnsSinceMemory: 0, turnsSinceSkill: 0 }, result.book.owed)
    }
    return { settled: result.settled, notice: result.book.notice ?? null }
  }

  /** Acknowledge an inject-mode delivery: accepted consumes cadence debt, refused rolls back the completion one-shot. */
  ackDelivery(sessionId: string, plan: DeliveryPlan, accepted: boolean): { owed: ReviewDebt; completionFired: boolean } {
    if (!accepted) {
      if (plan.oneShot === 'completion') this.#debt.rollbackCompletion(sessionId)
      const book = this.#debt.read(sessionId)
      return { owed: book.owed, completionFired: book.completionFired }
    }
    if (plan.mode === 'inject' && plan.oneShot === 'cadence-debt') {
      this.#debt.consume(sessionId, { memory: plan.tasks.includes('memory'), skill: plan.tasks.includes('skill') })
    }
    const book = this.#debt.read(sessionId)
    return { owed: book.owed, completionFired: book.completionFired }
  }

  /* ---------------- turn-end planning ---------------- */

  /**
   * Process one `turn/end` boundary: advance cadence, settle the notice window, latch debt, and
   * return the delivery plan (`null` when nothing is due). The caller performs the delivery:
   * `inject` → deliver `plan.prompt` and call `ackDelivery`; `aux` → run `run()` per task and let
   * the run's terminal outcome consume/roll back the debt.
   */
  async turnEnd(input: TurnEndInput): Promise<TurnEndResult> {
    const settings = this.settings()
    const sessionId = input.sessionId
    let book = this.#debt.read(sessionId)
    let state = this.state(sessionId)
    if (!settings.reviewEnabled) {
      return { ok: true, plan: null, delivery: null, owed: book.owed, state, dueWarned: book.dueWarned, persisted: false, cumulativeToolCalls: this.#cumulative.get(sessionId) ?? 0 }
    }
    const completed = (input.reasonKind ?? 'completed') === 'completed'
    const outstanding = book.notice
    const settlesHere = outstanding !== undefined && outstanding.turn !== null && input.turn >= outstanding.turn
    let advancedDebt: ReviewDebt | null = null
    let boundaryDebt: ReviewDebt | undefined
    if (settlesHere) {
      book = this.#debt.settleNotice(sessionId)
      state = await this.#persist(sessionId, { ...state, turnsSinceMemory: 0, turnsSinceSkill: 0 }, book.owed)
    } else {
      advancedDebt = advanceReview(state, input.turn, input.signals, {
        memoryInterval: settings.reviewMemoryInterval,
        skillInterval: settings.reviewSkillInterval,
        substantiveMinToolCalls: settings.substantiveMinToolCalls,
        substantiveMinUserChars: settings.substantiveMinUserChars,
        substantiveMinAgentChars: settings.substantiveMinAgentChars,
        resetOnFire: false,
      })
      if (completed && settings.reviewMode === 'aux') {
        const merged = orDebtSafe(state.pendingDebt, book.owed, advancedDebt)
        if (merged !== undefined) {
          if (merged.memory) state.turnsSinceMemory = 0
          if (merged.skill) state.turnsSinceSkill = 0
          state = { ...state, pendingDebt: merged }
          boundaryDebt = merged
        } else {
          const { pendingDebt: _dropped, ...rest } = state
          state = rest
        }
      }
      state = await this.#persist(sessionId, state, completed && settings.reviewMode === 'aux' ? (boundaryDebt ?? book.owed) : book.owed)
    }
    const cumulative = (this.#cumulative.get(sessionId) ?? 0) + input.signals.toolCalls
    this.#cumulative.set(sessionId, cumulative)
    // One outstanding review notice per session: while a delivered prompt is still queued or its
    // claiming turn has not ended, no second prompt is delivered (old `noticeIsOutstanding` gate;
    // the owed debt stays latched for the next boundary).
    const noticeOutstanding = book.notice !== undefined && !settlesHere
    if (completed) {
      this.#debt.mergeDue(sessionId, settings.reviewMode === 'aux' ? boundaryDebt : advancedDebt)
      book = this.#debt.read(sessionId)
      const plan = planDelivery({ mode: settings.reviewMode, trigger: 'cadence', debt: book.owed, prompts: REVIEW_PROMPTS })
      if (plan !== undefined) {
        if (noticeOutstanding) {
          return { ok: true, plan: null, delivery: null, owed: book.owed, state, dueWarned: book.dueWarned, persisted: true, cumulativeToolCalls: cumulative }
        }
        return { ok: true, plan, delivery: plan.mode === 'aux' ? 'aux' : 'inject', owed: book.owed, state, dueWarned: book.dueWarned, persisted: true, cumulativeToolCalls: cumulative }
      }
    }
    if (advancedDebt !== null && !completed) {
      book = this.#debt.mergeDue(sessionId, advancedDebt)
      let dueWarned = book.dueWarned
      if (!dueWarned) {
        this.#debt.markDueWarned(sessionId)
        dueWarned = true
      }
      return { ok: true, plan: null, delivery: null, owed: book.owed, state, dueWarned, persisted: true, cumulativeToolCalls: cumulative }
    }
    if (settlesHere) {
      return { ok: true, plan: null, delivery: null, owed: book.owed, state, dueWarned: book.dueWarned, persisted: true, cumulativeToolCalls: cumulative }
    }
    const trigger = settings.skillReviewTrigger
    if (trigger === 'completion' || trigger === 'both') {
      if (!noticeOutstanding && !book.completionFired && shouldCompletionReview(input.reasonKind ?? 'completed', cumulative, settings.skillReviewCompletionMinToolCalls)) {
        this.#debt.markCompletion(sessionId)
        const plan = planDelivery({ mode: settings.reviewMode, trigger: 'completion', debt: undefined, prompts: REVIEW_PROMPTS })
        if (plan !== undefined) {
          return { ok: true, plan, delivery: plan.mode === 'aux' ? 'aux' : 'completion', owed: this.#debt.read(sessionId).owed, state, dueWarned: book.dueWarned, persisted: true, cumulativeToolCalls: cumulative }
        }
      }
    }
    return { ok: true, plan: null, delivery: null, owed: this.#debt.read(sessionId).owed, state, dueWarned: book.dueWarned, persisted: true, cumulativeToolCalls: cumulative }
  }

  /* ---------------- aux review run ---------------- */

  #analyzerDeps(): AnalyzerDeps {
    return {
      home: this.#host.home,
      config: this.#host.config,
      skill: this.#skill,
      health: this.#health,
      feedback: this.#feedback,
      usage: this.#usage,
      ...(this.#graph === undefined ? {} : { graph: this.#graph }),
      ...(this.#replay === undefined ? {} : { replay: this.#replay }),
      now: this.#now,
    }
  }

  /** Run the aux loop over the injected ports; a thrown executor bug degrades to a failed execution. */
  async #executeAux(input: ReviewRunInput, boundary: ReviewBoundary, ports: ReviewPorts, kind: ReviewKind, deadlineAt: number, timeoutMs: number, maxRounds: number, maxToolCalls: number): Promise<ReviewExecutionResult> {
    this.#inflight.set(input.sessionId, (this.#inflight.get(input.sessionId) ?? 0) + 1)
    try {
      const outcome = await runReview({
        boundary,
        ports,
        instruction: REVIEW_PROMPTS[kind],
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        timeoutMs,
        maxRounds,
        maxToolCalls,
        deadlineAt,
        now: this.#now,
      })
      return isReviewUnavailable(outcome) ? failedExecution('unavailable after claim') : outcome
    } catch (error) {
      return failedExecution(error instanceof Error ? error.message : String(error))
    } finally {
      const remaining = (this.#inflight.get(input.sessionId) ?? 1) - 1
      if (remaining <= 0) this.#inflight.delete(input.sessionId)
      else this.#inflight.set(input.sessionId, remaining)
    }
  }

  /** Persist the run outcome: report artifact + `review.completed/failed` event + state/last meta + run finish. */
  async #persistRunOutcome(
    input: ReviewRunInput,
    context: { runId: string; owner: { instanceId: string; pid: number }; kind: ReviewKind; trigger: ReviewTrigger | 'manual'; startedAt: number; execution: ReviewExecutionResult },
  ): Promise<ReviewRunSuccess> {
    const { runId, owner, kind, trigger, startedAt, execution } = context
    const sessionId = input.sessionId
    const finishedAt = this.#now()
    const analyzers = analyzeReview(this.#analyzerDeps())
    const findings = findingsOf(analyzers)
    const report = buildRunReport({ runId, sessionId, kind, trigger, startedAt, finishedAt, execution, analyzers, findings })
    const completed = isCompletedRun(execution)
    const runStatus: 'succeeded' | 'failed' | 'cancelled' = completed ? 'succeeded' : execution.status === 'aborted' ? 'cancelled' : 'failed'
    const event = runEventPayload(report, runStatus)
    // Debt: cadence/completion reviews consume their kind on completion; a failed/timed-out
    // completion review rolls the one-shot back so the next completed boundary retries (RT-15).
    if (completed && trigger !== 'manual') {
      this.#debt.consume(sessionId, { memory: kind === 'memory' || kind === 'combined', skill: kind === 'skill' || kind === 'combined' })
    } else if (trigger === 'completion') {
      this.#debt.rollbackCompletion(sessionId)
    }
    const owed = this.#debt.read(sessionId).owed
    const stateKey = this.#stateKey(sessionId)
    const actor: Actor = input.actor ?? { type: 'system' }
    const state = this.state(sessionId)
    const lastValue = JSON.stringify({ runId, status: execution.status, success: completed, kind, trigger, at: finishedAt, reportId: report.reportId, resultRef: report.resultRef })
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const prev = this.#host.home.read((reader) => ({ state: reader.getMeta(stateKey), last: reader.getMeta('review.last') }))
      const nextState: ReviewState = { ...state, ...(hasDebt(owed) ? { pendingDebt: owed } : {}) }
      if (!hasDebt(owed)) delete nextState.pendingDebt
      try {
        await this.#host.home.state({
          kind: 'review.state',
          actor,
          runId,
          artifacts: [{ id: report.reportId, kind: 'review.report', content: { text: JSON.stringify(report) } }],
          events: [event],
          meta: [
            { key: stateKey, value: JSON.stringify(nextState), expect: prev.state },
            { key: 'review.last', value: lastValue, expect: prev.last },
          ],
        })
        break
      } catch (error) {
        if (isEvolutionError(error) && error.code === 'STALE' && attempt < 2) continue
        throw error
      }
    }
    await this.#host.home.run.finish(runId, owner, runStatus, {
      reportId: report.reportId,
      resultRef: report.resultRef,
      status: execution.status,
      kind,
      sessionId,
      ...(execution.error === undefined ? {} : { error: execution.error }),
    })
    return {
      ok: completed,
      runId,
      reportId: report.reportId,
      resultRef: report.resultRef,
      status: execution.status,
      event: event.type,
      kind,
      sessionId,
      execution,
      findings,
      report,
      message: completed ? `review completed (${kind}); report ${report.reportId}` : `review ${execution.status} (${kind})${execution.partialReason === undefined ? '' : `: ${execution.partialReason}`}; report ${report.reportId}`,
    }
  }

  /** Run one review action end to end; returns typed unavailable/skipped instead of faking a run. */
  async run(input: ReviewRunInput): Promise<ReviewRunResult> {
    const settings = this.settings()
    const trigger = input.trigger ?? 'cadence'
    const book = this.#debt.read(input.sessionId)
    const kind: ReviewKind = input.kind ?? kindOfDebt(book.owed) ?? 'skill'
    const ports = input.ports ?? this.#ports
    if (ports === undefined || input.boundary === undefined) {
      return {
        ok: false,
        status: 'unavailable',
        code: 'NEEDS_LIVE_SESSION',
        detail: input.boundary === undefined
          ? 'no frozen parent boundary was captured for this review; the platform adapter must capture it at the completed-turn boundary and supply the model/tool ports'
          : 'aux review needs a live session model/tool port (platform native stream or sanctioned PTC review view); none is attached to this runtime, so no review was started',
      }
    }
    const timeoutMs = input.timeoutMs ?? settings.reviewTimeoutMs
    const maxRounds = input.maxRounds ?? settings.reviewMaxRounds
    const maxToolCalls = input.maxToolCalls ?? settings.reviewMaxToolCalls
    const owner = this.#owner ?? { instanceId: this.#host.home.instanceId, pid: process.pid }
    const deadlineAt = input.deadlineAt ?? this.#now() + timeoutMs
    const claim = await this.#host.home.run.claim({ kind: 'review', key: `${input.sessionId}:${kind}`, owner, ttlMs: Math.max(1_000, deadlineAt - this.#now() + 30_000) })
    if (!claim.claimed || claim.runId === undefined) {
      return { ok: false, status: 'skipped', code: 'RUN_ACTIVE', detail: 'another review run for this session/kind is still active', ...(claim.activeRun === undefined ? {} : { runId: claim.activeRun.runId }) }
    }
    const startedAt = this.#now()
    const execution = await this.#executeAux(input, input.boundary, ports, kind, deadlineAt, timeoutMs, maxRounds, maxToolCalls)
    return this.#persistRunOutcome(input, { runId: claim.runId, owner, kind, trigger, startedAt, execution })
  }

  /** True while an in-process aux review is executing for this session (review-channel tool events must not bump usage). */
  isReviewRunActive(sessionId: string): boolean {
    return (this.#inflight.get(sessionId) ?? 0) > 0
  }

  /* ---------------- read models ---------------- */

  /** The read-only analyzer report (threat/feedback/quality/citations/health/graph/replay/activity). */
  analyze(): AnalyzerReport {
    return analyzeReview(this.#analyzerDeps())
  }

  /** `review.view` — the UI/read-model payload (all plain JSON). */
  view(): ReviewView {
    const settings = this.settings()
    const analyzers = this.analyze()
    const findings = findingsOf(analyzers)
    const sessions = this.states()
    const lastRaw = this.#host.home.read((reader) => reader.getMeta('review.last'))
    const lastRun = parseJsonObject(lastRaw)
    const warnings: string[] = []
    if (analyzers.health.scan !== null) warnings.push(...analyzers.health.scan.reasons)
    for (const [label, error] of [
      ['threat', analyzers.threat.error],
      ['feedback', analyzers.feedback.error],
      ['quality', analyzers.quality.error],
      ['health', analyzers.health.error],
      ['learning-graph', analyzers.learningGraph.error],
    ] as const) {
      if (error !== undefined) warnings.push(`${label} analyzer: ${error}`)
    }
    return {
      enabled: settings.reviewEnabled,
      mode: settings.reviewMode,
      settings,
      state: { sessions, count: sessions.length, persisted: true },
      lastRun,
      findings,
      quality: analyzers.quality.scores.map((row) => ({ skillId: row.skillId, score: row.score, warn: row.warn })),
      warnings,
      generatedAt: this.#now(),
    }
  }
}

function orDebtSafe(...debts: ReadonlyArray<ReviewDebt | null | undefined>): ReviewDebt | undefined {
  let memory = false
  let skill = false
  for (const debt of debts) {
    if (debt === null || debt === undefined) continue
    memory = memory || debt.memory
    skill = skill || debt.skill
  }
  return memory || skill ? { memory, skill } : undefined
}

/** Re-exported types for row/command consumers. */
export type { ReviewBoundary, ReviewPorts, ReviewUnavailable }
