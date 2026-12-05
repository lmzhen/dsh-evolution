/**
 * Process-local events emitted by the evolution family on the cordis event
 * bus. Consumers subscribe with `ctx.on(...)`; producers dispatch with
 * `ctx.emit(...)`.
 *
 * These are deliberately NOT session events: a persisted session log may only
 * contain types from the host's generated `KNOWN_SESSION_EVENT_TYPES` set —
 * the persistence read path refuses to interpret a log carrying any other
 * type unless the envelope marks it `ignorable`, and `Session.append` offers
 * no channel to write that marker. Appending any `evolution/*` type therefore
 * made the whole session unresumable (A-line P0-1, fixed in rc.42 by moving
 * these events off `session.append`). Plan-outcome durability lives in the
 * evolution-activity store, not the session log.
 */

import type {} from '@deepseek-ai/cordis'
import type { EvolutionPlanAppliedEvent, EvolutionSkillMutatedEvent } from './contract.ts'
export type { EvolutionPlanAppliedEvent, EvolutionSkillMutatedEvent } from './contract.ts'
import type { ReviewKind } from './signals.ts'

/** Minimal emitter shape: one event name and an optional payload. */
interface EvolutionEmitContext {
  emit(name: string, payload?: unknown): void
  logger?: { warn?(line: string): void }
}

/**
 * Emit one family event without letting a listener exception unwind the
 * producer (API-3-05). Cordis `emit` calls every listener synchronously with no
 * isolation, so a throwing consumer used to fail the write that emitted it;
 * the warning keeps the failure observable without turning it into the
 * producer's error.
 * @param ctx - the emitting context.
 * @param name - event name.
 * @param payload - optional event payload.
 */
export function emitEvolution(ctx: EvolutionEmitContext, name: string, payload?: unknown): void {
  try {
    ctx.emit(name, payload)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger?.warn?.('evolution: listener for ' + name + ' threw: ' + message)
  }
}

export interface EvolutionReviewScheduledEvent {
  /** Owning session (payload v2): process events carry no session envelope. */
  sessionId: string
  /** F-20 (v18): single definition point — `ReviewKind` in signals.ts. */
  kind: ReviewKind
  toolCalls: number
  userChars: number
  assistantChars: number
  /** V24-15 (v24): which delivery channel actually sent the review. The
   * emission point was previously covered on only two of the four delivery
   * paths (subagent success + completion inject), so a consumer on the
   * default inject-mode deployment would have silently missed every cadence
   * review. Every delivery path now emits with its channel:
   * `'subagent'` (spawned review run), `'inject'` (prompt injected into the
   * parent — direct, fallback, or deferred-drain), `'completion'`
   * (completion-trigger prompt, direct or deferred-drain). */
  channel?: 'subagent' | 'inject' | 'completion' | 'aux' | undefined
}

/** One normalized skill/memory action performed by a review branch. */
export interface EvolutionReviewAction {
  readonly type: 'skill' | 'memory' | 'tool'
  readonly action: string
  readonly target: string
  readonly status: 'ok' | 'staged' | 'error'
  /** Machine-readable failure class for concurrent skill writes; absent on success. */
  readonly errorKind?: 'stale' | 'busy' | 'unobserved' | 'ambiguous' | 'not-found' | undefined
  readonly revision?: string | undefined
  readonly summary?: string | undefined
}

/** One durable review outcome emitted after a branch settles. */
export interface EvolutionReviewCompletedEvent {
  readonly version: 1
  readonly reviewId: string
  readonly taskId?: string | undefined
  readonly sessionId: string
  readonly branchSessionId?: string | undefined
  readonly kind: ReviewKind
  readonly status: 'completed' | 'partial' | 'failed' | 'timeout' | 'aborted'
  /** Tool transport used by an auxiliary review; absent for foreground inject. */
  readonly toolMode?: 'native' | 'ptc' | undefined
  /** Session preset id carried by the parent header, when one exists. */
  readonly preset?: string | undefined
  readonly trigger: { readonly reason: string; readonly toolCalls: number; readonly userChars: number; readonly assistantChars: number }
  readonly finalText: string
  readonly actions: readonly EvolutionReviewAction[]
  /** Model requests actually spent, and tool calls issued inside them. */
  readonly requests?: number | undefined
  readonly toolCalls?: number | undefined
  readonly waitCount?: number | undefined
  readonly hitRoundLimit?: boolean | undefined
  readonly report?: { readonly summary: string; readonly memoryChanged: boolean; readonly skillsChanged: readonly string[]; readonly unresolved: readonly string[] } | undefined
  readonly partialReason?: string | undefined
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number; readonly cacheReadTokens: number; readonly cacheWriteTokens: number } | undefined
  /** Per-round cost/attribution trace; bounded by the review executor. */
  readonly trace?: readonly EvolutionReviewRoundTrace[] | undefined
  /** The first review round billed uncached input without reading a cached prefix. */
  readonly cacheMiss?: boolean | undefined
  readonly startedAt: number
  readonly finishedAt: number
  readonly model?: { readonly provider: string; readonly model: string } | undefined
  readonly promptVersion?: string | undefined
  readonly error?: string | undefined
}

/** One model round's cost and first-token/tool-wait attribution inside an auxiliary review. */
export interface EvolutionReviewRoundTrace {
  readonly round: number
  readonly durationMs: number
  /** Milliseconds from round start to the first streamed chunk, when one arrived. */
  readonly firstTokenMs?: number | undefined
  /** Milliseconds this round blocked on tool execution or `review_wait`. */
  readonly toolWaitMs: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outcome: 'ok' | 'round-timeout' | 'timeout' | 'aborted' | 'error'
}


/** 0.3.18 (E-6): a turn-end review pipeline failure was caught (never an
 * unhandled rejection); this event lets operators/observability see it. The
 * reason is already logged by the emitter — the event is a timestamped signal. */
interface EvolutionReviewErrorEvent {
  sessionId: string
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * A review was scheduled and delivered on some channel. An ANNOUNCEMENT: consumers observe
     * that the cadence fired, they do not decide anything (A98 / O-1).
     * @param event - the scheduled review: owning session, kind, the turn's counts, delivery channel.
     * @mode emit
     */
    'evolution/review-scheduled'(event: EvolutionReviewScheduledEvent): void
    /**
     * One review branch settled with its durable result. An ANNOUNCEMENT: the
     * activity ledger folds it into review history; it decides nothing.
     * @param event - the review identity, status, summary, actions, and usage.
     * @mode emit
     */
    'evolution/review-completed'(event: EvolutionReviewCompletedEvent): void
    /**
     * A reviewed plan finished its write leg, with the counts that describe what landed. An
     * ANNOUNCEMENT: the family's own ledger of plan outcomes (A98 / O-1).
     * @param event - the outcome counts, the first failure message, and the policy fingerprint.
     * @mode emit
     */
    'evolution/plan-applied'(event: EvolutionPlanAppliedEvent): void
    /**
     * One skill mutation landed (the cache-invalidation signal every catalog consumer reads). An
     * ANNOUNCEMENT: it names what changed, it decides nothing (A98 / O-1).
     * @param event - the action, the skill name, and the file for support-file operations.
     * @mode emit
     */
    'evolution/skill-mutated'(event: EvolutionSkillMutatedEvent): void
    /** 0.3.18 (E-71): explicit catalog refresh request (`/evolution skills
     * refresh`). Out-of-band tree edits (manual, git) may bypass the mutation
     * event; listeners drop caches and invalidate downstream catalogs. No
     * payload — it is a bare "re-read" signal, never a mutation record.
     * @mode emit */
    'evolution/skills-refresh'(): void
    /**
     * A review pipeline failure was caught (never an unhandled rejection). An ANNOUNCEMENT for
     * operators and observability — the reason is already logged by the emitter (A98 / O-1).
     * @param event - the session whose review pipeline failed.
     * @mode emit
     */
    'evolution/review-error'(event: EvolutionReviewErrorEvent): void
  }
}
