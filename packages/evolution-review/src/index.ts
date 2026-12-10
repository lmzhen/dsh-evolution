/**
 * Background review orchestration: signal gate → one-shot subagent → trusted plan execution.
 * @module @deepseek-ai/dsh-evolution-review
 */

import { agentsPort, llmPort, onEvent, optionalPort, platformEvents, settingsPort, toolsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-evolution-platform/values'
import type { Agent, ContextFormed } from '@deepseek-ai/dsh-evolution-platform/contract'
import { AUX_COMPLETION_INSTRUCTION, captureReviewBoundary, ptcNestedAction, runReview, type ReviewAction, type ReviewBoundary, type ReviewReport, type ReviewRoundTrace } from './review-executor.ts'
import { nativeReviewToolChannel, type ReviewToolChannel } from './review-tool-channel.ts'
import { PtcReviewToolHost } from './review-ptc-channel.ts'
import { createReviewChildAgent } from '@deepseek-ai/dsh-evolution-platform/review-child'
import { ReviewWriteLocks } from './review-write-locks.ts'
// 0.2.x replaced the shared `{ kind: 'plugin', plugin }` source with a merge-extensible
// map: each producer declares its own kind in its own module, and there is no shared
// catch-all plugin kind (llm/src/message.ts:103-115).
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'evolution-review': { kind: 'evolution-review' } & ContextFormed
  }
}
import { SessionId } from '@deepseek-ai/dsh-evolution-platform/values'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-evolution-platform/contract'
import { advanceReview, clearReviewChannel, makeKeyedSerialQueue, markReviewChannel, sweepReviewChannelSessions, withReviewContext, emitEvolution, readPtcNestedDispatch, type EvolutionReviewScheduledEvent, type ReviewDebt, type ReviewState } from '@deepseek-ai/dsh-evolution-core'
import { assertSkillsRootAliasRetired } from '@deepseek-ai/dsh-evolution-core/skills'
import type {} from '@deepseek-ai/dsh-evolution-core/state'
import { liveBool, unwrapLive, PROMPT_BUNDLE, reviewPrompt, verifyPromptBundle, MAX_TIMER_DELAY_MS, DEFAULT_REVIEW_MEMORY_INTERVAL, DEFAULT_REVIEW_SKILL_INTERVAL, DEFAULT_REVIEW_TIMEOUT_MS, DEFAULT_SKILL_REVIEW_TRIGGER, DEFAULT_SKILL_REVIEW_COMPLETION_MIN_TOOL_CALLS, DEFAULT_SUBSTANTIVE_MIN_AGENT_CHARS, DEFAULT_SUBSTANTIVE_MIN_TOOL_CALLS, DEFAULT_SUBSTANTIVE_MIN_USER_CHARS, clampOnce, pickWithPolicy, userSetKeys } from '@deepseek-ai/dsh-evolution-core'
import type { LiveValue } from '@deepseek-ai/dsh-evolution-core'
// v37 P7a: the platform dispatch vocabulary is read in ONE place —
// evolution-core's tool-dispatch module, which owns the event types, the
// per-dispatch dedup and the skill-read tool names. This file matches on
// `ToolDispatchSignal` fields instead of on an event type.
import { classifySessionEvent, paramRowId, sessionAudited, sessionTurnSignals } from '@deepseek-ai/dsh-evolution-core'

import { isReviewNotice, REVIEW_RESULT_SUMMARY, type NoticeEventKind, type NoticeMessage } from './review-notice.ts'
import { DebtBookStore, kindOfDebt, orDebt } from './debt-book.ts'
import { planDelivery, type DeliveryPlan } from './delivery.ts'

/** Model requests per auxiliary review run. One skill of incremental edits may need many rounds. */
const DEFAULT_REVIEW_MAX_ROUNDS = 12
/** Tool calls per auxiliary review run; completion is still required before this bound. */
const DEFAULT_REVIEW_MAX_TOOL_CALLS = 50
const MAX_REVIEW_MAX_TOOL_CALLS = 500
/** R1b-02: plugin-wide in-flight bound for auxiliary reviews. No queue: an
 * over-cap boundary is refused and its debt stays latched for the next one. */
export const MAX_INFLIGHT_AUX_REVIEWS = 8
export function auxReviewAdmission(inflight: number): boolean {
  return inflight < MAX_INFLIGHT_AUX_REVIEWS
}
/** Keep a mistyped deployment value from turning one review into an unbounded loop. */
const MAX_REVIEW_MAX_ROUNDS = 200

// The read-before-write RULE moved to evolution-core (ONE rule for both enforcement points: the
// tool path and this plan path — design dsh-evolution-write-gate-design.md §4.2); the READER is
// core's reader (the `evolutionReads` projection for a real Session, the structural accessor for a
// bare stub view). Re-exported so this package's published surface keeps naming the rule.
export { filterUnreadSkillOps } from '@deepseek-ai/dsh-evolution-core/skills'
import type { PolicySnapshot } from '@deepseek-ai/dsh-evolution-core/policy'
import { SessionScopedState } from './session-state.ts'

/** Emit one `evolution/review-scheduled` inside its OWN protection domain (V8-03, V5-19③/F-334).
 *
 * Every delivery path must enter that domain, and five hand-copied try/emit/catch blocks had
 * already drifted twice: V24-15 had to add the emit to two injection paths that never had it, and
 * V25-02 fixed a cross-session attribution bug that lived in one of the copies. The fields, the
 * channel and the domain now travel together.
 * @param ctx - the plugin context the event is emitted on.
 * @param event - the payload. `sessionId` is the session the review was scheduled FOR — on the
 * deferred drain that is the entry's session, never the in-flight review's.
 */
function emitReviewScheduled(ctx: Context, event: EvolutionReviewScheduledEvent): void {
  try {
    emitEvolution(ctx, 'evolution/review-scheduled', event)
  } catch (emitError) {
    ctx.logger.warn(`dsh-evolution-review: review-scheduled emit failed: ${emitError instanceof Error ? emitError.message : String(emitError)}`)
  }
}


/** S2-6 (FLOW1-1): the settle-grace margin a subagent handle gets beyond its
 * own deadline before the review abandons it. As the dispose watchdog's WHOLE
 * budget it is capped by the review timeout so a short (test) budget stays
 * short; the result watchdog adds it AFTER the full timeout (PLAN S1.1,
 * 2026-09-16) and caps the sum at the timer ceiling (PLAN-R2 P2-1). The
 * `run.dispose` arm point counts this margin ALONE — its clock starts after
 * the result settled, not at the review timeout (PLAN-R2 P2-2, 2026-09-16). */
/** Error name marking the S2-6 watchdog expiry (see the catch in trySubagentReview). */

export const name = 'evolution-review'
export { inject } from './index.inject.generated.ts'

/** Result notices are optional; a review PROMPT is the review itself in inject mode. */
export function noticeAllowed(reviewPrompt: boolean, notice: boolean): boolean {
  return reviewPrompt || notice
}

// V27 G2.4: `MAX_TIMER_DELAY_MS` comes from evolution-core/constants.ts — the
// ONE definition (this file used to carry a second copy of the literal). Node's
// 32-bit timer-delay ceiling (`AbortSignal.timeout`/`setTimeout`) throws
// RangeError above it: B-2 (v18) — without a max, a misconfigured
// `reviewTimeoutMs` made `AbortSignal.timeout` throw inside the subagent start
// call, and the outer catch logged it and silently degraded the review to the
// inject path. The schema and the assembly clamp both reject it (same bound as
// commands/maintenance).

export interface Config {
  reviewEnabled?: Volatile<boolean>
  /** How the flush delivers the review. `'aux'` (default) is the plugin-owned
   * manual loop: parent prefix, no child Session, no parent append.
   * `'inject'` remains a debugging/compatibility mode that runs the review as
   * an ordinary parent turn and therefore appends prompt/tool events. */
  reviewMode?: Volatile<'inject' | 'aux'>
  /** Review cadence in TOOL CALLS — the CANONICAL registry id (G1, signals.ts:
   * a turn advances by its tool-call count, minimum 1, or by 1 when the turn
   * itself carried the memory signal). Shadowed by the policy snapshot in every
   * shipped composition — configure `reviewMemoryInterval` on the
   * `evolution-policy` row instead (v37 P2-24). G0/S0.3: the removed live-row
   * aliases `memoryInterval`/`skillInterval` are migration input only; live
   * writes name `reviewMemoryInterval`/`reviewSkillInterval`. */
  reviewMemoryInterval?: Volatile<number | undefined>
  /** Skill-channel review cadence — the CANONICAL registry id (G1); shadowed by
   * the policy snapshot like the memory cadence. */
  reviewSkillInterval?: Volatile<number | undefined>
  reviewTimeoutMs?: number
  /** Model requests per aux review run (E2 internal). Default 12; set dozens for incremental condense. */
  reviewMaxRounds?: number
  /** Tool calls per aux review run. Default 50; a smaller budget fails to partial, never completed. */
  reviewMaxToolCalls?: number
  /** E3/P1-8 (v11) — TRUE semantics: this flag gates ONLY the completion
   * channel. The cadence latch stays active regardless of the value (a
   * completion-gated deployment still fires at the policy cadence), so
   * 'completion' does NOT mean "cadence off", and 'both' is effectively
   * "completion on top of the always-on cadence". The mutually-exclusive
   * channel reading in earlier docs was wrong. */
  skillReviewTrigger?: Volatile<'cadence' | 'completion' | 'both'>
  /** Cumulative session tool calls before a session counts as proven-long for the completion channel. */
  skillReviewCompletionMinToolCalls?: Volatile<number>
  /** 0.3.40: deliver the deferred review with a WAKING inject for a summary the
   * model starts immediately (agent.followup — same send() queue, wakeup bit
   * differs). Default true; false degrades to the non-waking inject (the
   * summary then waits for the next driver wake). */
  reviewWakeInject?: Volatile<boolean>
  /** Deliver result notices into the parent conversation. Default true. A review PROMPT is the
   * review itself in inject mode, so this never suppresses prompt delivery — only the result
   * notice (and late/zero-landing notices) that wakes a turn just to report a count. */
  reviewNotice?: Volatile<boolean>
  /** V10-11 (P2-7): skill tree root for the review's direct skill writes.
   * Empty (the default) resolves through `resolveSkillsRoot` to the shared
   * default root — the historical behavior. A custom root keeps review-created
   * skills in the SAME tree the catalog/tools read instead of writing a
   * parallel tree the rest of the family cannot see. E-7 (v18): canonical key. */
  root?: string
  /** V27 G2.4 (M-08): the retired `skillsRoot` alias, kept in the schema so a
   * config that still sets it reaches {@link assertSkillsRootAliasRetired} and
   * fails the load instead of being silently dropped. Never read. */
  skillsRoot?: string
  /**
   * Act only on sessions that carry the family's model tools (evolution-core's
   * per-session probe). The shipped bundles set it: at profile root every
   * session carries them, inside a variant preset only the sessions that
   * selected one do. False — a bare library mount, the host-only infrastructure
   * mode, and every deployment that predates this field — acts on every session.
   */
  sessionScoped?: boolean
}

// G1: the seven E3 keys carry `.volatile()`, so the platform hands the plugin a
// stable reference it updates in place and the settings surface edits them live. The
// schema keeps NO annotation: a volatile field's output is a reference, which the
// annotated `z<Config>` reading cannot express (TS2375).
export const Config = z.object({
  reviewEnabled: z.boolean().default(true).volatile(),
  // 0.3.74: default is 'aux' — see the Config JSDoc. 'inject' stays a
  // debug/compatibility mode that runs in the parent session.
  reviewMode: z.union([z.const('inject'), z.const('aux')]).default('aux').volatile(),
  // G1: the canonical registry ids, merged into the row Config. No .default(): the
  // resolver applies DEFAULT_REVIEW_* when the row carries no value.
  reviewMemoryInterval: z.number().min(1).volatile(),
  reviewSkillInterval: z.number().min(1).volatile(),
  reviewTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_REVIEW_TIMEOUT_MS),
  reviewMaxRounds: z.number().min(1).max(MAX_REVIEW_MAX_ROUNDS).default(DEFAULT_REVIEW_MAX_ROUNDS),
  reviewMaxToolCalls: z.number().min(1).max(MAX_REVIEW_MAX_TOOL_CALLS).default(DEFAULT_REVIEW_MAX_TOOL_CALLS),
  // V7-15 (0.3.44): the trigger is closed to the three known values — a typo
  // cannot silently select a fourth behavior. Note: schemastery is tolerant
  // (it STRIPS an unmatching value and keeps the default), so the runtime
  // degradation is silent by design; the union keeps the TYPE surface closed
  // for config authors.
  skillReviewTrigger: z.union([z.const('cadence'), z.const('completion'), z.const('both')]).default(DEFAULT_SKILL_REVIEW_TRIGGER).volatile(),
  reviewWakeInject: z.boolean().default(true).volatile(),
  reviewNotice: z.boolean().default(true).volatile(),
  sessionScoped: z.boolean().default(false),
  skillReviewCompletionMinToolCalls: z.number().min(1).default(DEFAULT_SKILL_REVIEW_COMPLETION_MIN_TOOL_CALLS).volatile(),
  // V10-11 (P2-7): empty string keeps the default root (resolveSkillsRoot
  // trims and falls back) — the schema default mirrors the Config contract.
  // E-7 (v18) → V27 G2.4: `root` is canonical. The retired `skillsRoot` alias
  // stays declared so a stale config reaches assertSkillsRootAliasRetired()
  // and fails the load; nothing reads the value.
  root: z.string().default(''),
  skillsRoot: z.string().default(''),
})



/** V8-01 (0.3.45): the minimal start() request shape the review passes — the
 * OUTPUT SCHEMA part is typed against the raw JSON-Schema subset vocabulary,
 * so a defineTool DSL value like `'json'` fails at the type surface instead
 * of silently rejecting every spawn at runtime (the historical defect the
 * mock-based tests and the previous `unknown` request type could not see). */

/**
 * S2-8 (FLOW1-3): the platform `Inbox` surface (public `Agent.inbox`,
 * `core/agent/src/runtime-types.ts`) read by the delivery path to see whether
 * HUMAN input is already queued ahead of the review prompt.
 *
 * T2-04/A72: this is a MINIMAL VIEW on purpose, not a stale copy. The platform's `Inbox` is
 * importable from `@deepseek-ai/dsh-agent` (its index re-exports `runtime-types.ts`), so the earlier
 * claim that the type is "not importable here" was wrong; what the family actually needs is the
 * OPPOSITE typing — a SOFT probe. `Agent.inbox` may be absent on a host that mounts no queue, and
 * every member here stays optional so the delivery path degrades to the historical behavior instead
 * of throwing on a surface a partial composition does not carry. Using the platform's own (all-
 * required) interface would move that optionality onto the wrong side of the seam. The coupling is
 * kept honest by a contract anchor (`agent-inbox-surface` in verify-platform-contract.mjs), so a
 * rename of `Inbox`/`nextTurn`/`nextStep` turns the gate red instead of silently degrading.
 */
interface InboxLike {
  readonly nextTurn?: readonly PendingMessageLike[]
  readonly nextStep?: readonly PendingMessageLike[]
}

/** The parts of a pending `UserMessage` the delivery path reads: its identity and its source. */
interface PendingMessageLike {
  readonly id: string
  readonly source?: { kind?: string; plugin?: string; form?: string; summary?: string }
}

/** Foreground delivery combines both due domains into one prompt; `kindOfDebt` in debt-book.ts owns the mapping. */

/** Split one debt by which kinds actually scheduled; failed kinds are retried next boundary. */
export function splitScheduledDebt(debt: ReviewDebt, result: { readonly memory: boolean; readonly skill: boolean }): { scheduled?: ReviewDebt; failed?: ReviewDebt } {
  const scheduled = { memory: debt.memory && result.memory, skill: debt.skill && result.skill }
  const failed = { memory: debt.memory && !result.memory, skill: debt.skill && !result.skill }
  return {
    ...scheduled.memory || scheduled.skill ? { scheduled } : {},
    ...failed.memory || failed.skill ? { failed } : {},
  }
}

// 0.3.19 (W1.2): ApprovalLike is imported from evolution-approval (the one
// authoritative consumer shape) instead of this local view.

// G4.5 (F-209): the evolution-state service is optional. When it is absent the
// memory/skill cadence state is not persisted and every turn restarts from a
// clean baseline — a silent "memory/skill review never adapts across turns".
// P3 (v15): the warn flag moved from module scope into the `apply` closure —
// the module-level one stayed true forever across plugin re-mounts, so a
// re-mounted stateless review was PERMANENTLY silent; per-apply matches the
// curator's per-instance v14 flag (warn once per mount, again after re-mount).
// A per-turn warn on an intentionally stateless deployment is still noise.

/** F5 (P2-16, v11): the clamp sets exactly these four numeric fields — the
 * old `as Required<Config>` lied about `reviewToolAllow` etc. being populated
 * (`[...undefined]` TypeErrors under a direct `apply(ctx, {})`).
 * G1: the seven E3 keys left this list — they are live and resolved at USE time by
 * {@link resolveReviewSettings}, which clamps its own numerics. */
type ClampedReviewConfig = Config & {
  reviewTimeoutMs: number
  reviewMaxRounds: number
  reviewMaxToolCalls: number
}

/**
 * The DEPLOYMENT layer of this row, clamped once at assembly: the restart-only
 * numerics (registry tier E2) whose consumers read them from this snapshot. The
 * seven E3 keys are NOT resolved here — they are live (G1 §8.3), and
 * {@link resolveReviewSettings} resolves them (once per turn for the turn-end
 * pipeline).
 * @param rawConfig - the row config as the platform resolved it.
 * @param ctx - the plugin context, for the clamp warning.
 * @returns the deployment layer with its numerics clamped.
 */
export function clampReviewConfig(rawConfig: Config, ctx: Context): ClampedReviewConfig {
  const warned = new Set<string>()
  const warn = (message: string): void => { ctx.logger.warn('dsh-evolution-review: ' + message) }
  const field = (name: string, value: number | undefined, fallback: number, min: number, max?: number): number =>
    clampOnce(warned, warn, name, value, fallback, min, max)
  return Object.assign({}, rawConfig, {
    // B-2 (v18): the 32-bit ceiling is enforced here as well as in the schema
    // (the schema may be bypassed by a programmatic assembly; clampedNumber
    // also catches NaN/±Infinity, which z.number() lets through).
    reviewTimeoutMs: field('reviewTimeoutMs', rawConfig.reviewTimeoutMs, DEFAULT_REVIEW_TIMEOUT_MS, 1, MAX_TIMER_DELAY_MS),
    reviewMaxRounds: field('reviewMaxRounds', rawConfig.reviewMaxRounds, DEFAULT_REVIEW_MAX_ROUNDS, 1, MAX_REVIEW_MAX_ROUNDS),
    reviewMaxToolCalls: field('reviewMaxToolCalls', rawConfig.reviewMaxToolCalls, DEFAULT_REVIEW_MAX_TOOL_CALLS, 1, MAX_REVIEW_MAX_TOOL_CALLS),
  })
}

/** Review behaviour a user may change (G3/S3.1). Field names are the CANONICAL
 * parameter ids from the registry, so the settings document, the params output,
 * the doctor report and the cards all spell one name. */
export interface ReviewSettings {
  /** Tool calls between skill-review injections (a turn with no tool call counts as one; a turn
   * that itself used a skill advances the counter by 1). */
  reviewSkillInterval: number
  /** Tool calls between memory-review injections (a turn with no tool call counts as one; a turn
   * that itself touched memory advances the counter by 1). */
  reviewMemoryInterval: number
  /** Which channel may inject a skill review. */
  skillReviewTrigger: 'cadence' | 'completion' | 'both'
  /** Tool calls a task needs before the completion channel injects. */
  skillReviewCompletionMinToolCalls: number
  /** Master switch for the review plugin. */
  reviewEnabled: boolean
  /** Run the review in the parent session (inject) or on a subagent. */
  reviewMode: 'inject' | 'aux'
  /** Deliver the deferred review as a waking follow-up message. */
  reviewWakeInject: boolean
  /** Deliver result notices (not review prompts). */
  reviewNotice: boolean
}

/**
 * The ONE resolution of this row's behavior knobs (SYS-G11-SETTINGS): user >
 * policy > row, with every numeric clamped exactly once.
 *
 * This replaces the old pair `resolveReviewRowSettings` (row clamp) + `params()`
 * (user/policy pick, no clamp): one turn-end used to re-read the row clamp, the
 * user-key set and the policy snapshot on every read — up to eleven times per
 * boundary. The turn-end handler now resolves ONCE per turn and hands the
 * snapshot down; live edits still apply at the next boundary (the fields are
 * live references, resolved at read time, never cached across turns).
 * @param rawConfig - the row config as the platform resolved it.
 * @param snapshot - the mounted policy snapshot, when there is one.
 * @param userSet - the keys the user set in this row's settings namespace.
 * @param warn - sink for the once-per-key clamp warning.
 * @param warned - the caller-owned once-per-key warning set.
 * @returns the resolved review knobs.
 */
export function resolveReviewSettings(
  rawConfig: Config,
  snapshot: PolicySnapshot | undefined,
  userSet: ReadonlySet<string>,
  warn: (message: string) => void,
  warned: Set<string> = new Set<string>(),
): ReviewSettings {
  const number = (key: string, value: LiveValue<number>, fallback: number): number =>
    clampOnce(warned, warn, key, value, fallback, 1)
  const row: ReviewSettings = {
    reviewSkillInterval: number('reviewSkillInterval', rawConfig.reviewSkillInterval, DEFAULT_REVIEW_SKILL_INTERVAL),
    reviewMemoryInterval: number('reviewMemoryInterval', rawConfig.reviewMemoryInterval, DEFAULT_REVIEW_MEMORY_INTERVAL),
    skillReviewTrigger: unwrapLive(rawConfig.skillReviewTrigger) ?? DEFAULT_SKILL_REVIEW_TRIGGER,
    skillReviewCompletionMinToolCalls: number('skillReviewCompletionMinToolCalls', rawConfig.skillReviewCompletionMinToolCalls, DEFAULT_SKILL_REVIEW_COMPLETION_MIN_TOOL_CALLS),
    reviewEnabled: liveBool(rawConfig.reviewEnabled, true),
    reviewMode: unwrapLive(rawConfig.reviewMode) ?? 'aux',
    reviewWakeInject: liveBool(rawConfig.reviewWakeInject, true),
    reviewNotice: liveBool(rawConfig.reviewNotice, true),
  }
  // The two cadence knobs have a policy carrier. The precedence itself stays the
  // ONE core rule (`pickWithPolicy`); the picked value is clamped in the same
  // `clampOnce` pass, so a malformed policy value cannot fold into a comparison.
  const pickInterval = (key: 'reviewSkillInterval' | 'reviewMemoryInterval', fallback: number): number => {
    const picked = pickWithPolicy(userSet, row, snapshot, key)
    return number(key, picked, fallback)
  }
  return {
    ...row,
    reviewSkillInterval: pickInterval('reviewSkillInterval', DEFAULT_REVIEW_SKILL_INTERVAL),
    reviewMemoryInterval: pickInterval('reviewMemoryInterval', DEFAULT_REVIEW_MEMORY_INTERVAL),
    reviewMode: userSet.has('reviewMode') ? row.reviewMode : snapshot?.reviewMode ?? row.reviewMode,
  }
}

export function apply(ctx: Context, rawConfig: Config = {}): void {

  // G1: suppress the platform's auto-generated settings page for this row (the
  // family renders its own card from the registry). Probed, not assumed: a host
  // without the capability still loads.
  ctx.inject(['settings'], (injected) => {
    const settings = settingsPort(injected)
    if (settings?.configure === undefined) return
    // v46 S1.12b (finding 6-1): the owner argument is what the platform looks the presentation up by.
    // Omitting it registers the suppression on the settings service's own fiber, so a row that
    // re-mounts keeps a dead key and the auto form can return (platform precedent:
    // settings.configure({ auto: false }, plugin.fiber) — settings/src/index.ts:266).
    const disposer = settings.configure({ auto: false }, ctx.fiber)
    if (typeof disposer === 'function') injected.effect(() => disposer as () => void, 'dsh-evolution-review: settings presentation')
  })
  if (!verifyPromptBundle(PROMPT_BUNDLE)) {
    throw new Error('dsh-evolution prompt bundle integrity check failed; refusing to schedule review work')
  }
  const config = clampReviewConfig(rawConfig, ctx)
  // W5 G3-S3: ONE execution path for both review channels; the channel is fiber-owned (HMR safe).
  // E-7 (v18) → V27 G2.4 (M-08): canonical `root` only; the expired
  // `skillsRoot` alias fails the load instead of being silently ignored.
  assertSkillsRootAliasRetired(rawConfig)
  // P1-9 (S2-2): every per-session collection below registers at its declaration
  // site; the dispose hook clears what was registered instead of a hand-written
  // list (V7-16 fixed such a list after four additions were missing from it).
  const sessionState = new SessionScopedState()
  // G4: no `turnStarts` map any more — the turn window is the family's `evolutionSignals`
  // projection, which resets itself at `turn/start` (the map existed only to remember that seq).
  // G4: the review digest's tool evidence is a BOUNDED tail of dispatch frames, appended as they
  // arrive. Re-reading the session log at every review was the last synchronous log read; the
  // platform's `deriveMessages()` carries native tool blocks, but a PTC sub-dispatch is log-only
  // (it never becomes a message), so the family keeps its own tail instead of losing that evidence.
  // P3 (v15): per-mount one-shot for the stateless warn (was module-level).
  let statelessReviewStateWarned = false
  // S2-8 (FLOW1-3): the mark was withheld because human input was queued ahead.
  let channelMarkSuppressedWarned = false
  // C 组（未结窗口）：闸门挡住一次投递时说一次就够 —— 任务期间每个边界都会被挡，逐次 warn 只会刷屏。
  // 与 channelMarkSuppressedWarned 同款：每次挂载一条，不做 per-session 记账。
  let reviewNoticeOutstandingWarned = false
  // SYS-G11-DEBT: ONE per-session account for the review work this plugin owes.
  // The persisted `pendingDebt` mirror, the in-memory latch, the boundary/delivery
  // latches, the outstanding-notice window and the completion one-shot are all
  // fields of this book now (debt-book.ts owns the transitions). The completion
  // channel's proven-long counter stays a plain per-session counter: it measures
  // the conversation, it is not owed review work.
  const debtBooks = sessionState.add('debtBooks', new DebtBookStore())
  const cumulativeToolCalls = sessionState.add('cumulativeToolCalls', new Map<SessionId, number>())
  // V7-04 (0.3.42): the post-delivery counter reset may fail to persist (state
  // store IO failure) — delivery already happened, so warn once per session
  // about the repeat-review source instead of silently re-delivering forever.
  const cadenceResetWarned = sessionState.add('cadenceResetWarned', new Set<SessionId>())
  // 0.3.18 (E-19): ONE in-flight review subagent process-wide. The shared
  // skill tree and memory have no cross-writer mutex, so two overlapping
  // reviews (a multi-minute window is long) could fuzzyPatch the same file
  // concurrently. While set, turn/end signals still accumulate (state was
  // already advanced above) but never spawn a second subagent.
  // v20 (C-3) cross-layer contract: the ONLY writer exclusion shared with the
  // curator is skill-store's per-file write lock + the F-17 marker probe (a
  // destructive mover refuses a directory whose writer lock is alive) —
  // curator's acquireMutex serializes its OWN package only. Automatic curator
  // passes stay out of the session-active window via the min-idle gate,
  // checked pre-run AND re-checked at the commit boundary (v28 G4.2: a
  // session activating mid-run no longer slips past it); a
  // manual `/evolution curator run` (ignoreGates) is the one realistic
  // interleave window: the loser records a failed op and the snapshot stays
  // the rollback path. Accepted + documented (plan v20 C-3①); the same
  // statement lives on evolution-curator's acquireMutex.
  /** Aux mode runs at most one plugin-side review per parent session and kind: a second boundary for
   * the same kind is refused and its debt stays owed for a later completed boundary. The kind is
   * released only when that review's background run settles, not when its setup returns. */
  const auxRunning = sessionState.add('auxRunning', new Map<SessionId, Set<'memory' | 'skill'>>())
  /** Review ids executing in THIS process; persisted state distinguishes live from orphan. */
  const inFlightReviewIds = new Set<string>()
  const policy = () => (optionalPort(ctx, 'evolutionPolicy') as { get(): PolicySnapshot } | undefined)?.get()

  /**
   * This row's knobs as they stand right now (G1 §8.3): the live fields are resolved
   * per call, so a committed edit needs neither a restart nor a watcher.
   * @returns the row layer of the review settings.
   */
  // SYS-G11-SETTINGS: the warn-once set is INSTANCE state. The turn-end handler
  // resolves the settings ONCE per turn and passes the snapshot down; everything
  // that runs outside a turn (the background result notice, the load warning)
  // resolves at its own moment. The live fields still take effect at the next
  // read, so a committed settings edit is live at the next boundary.
  const warnedSettings = new Set<string>()
  const settingsWarn = (message: string): void => { ctx.logger.warn('dsh-evolution-review: ' + message) }
  const readSettings = (): ReviewSettings =>
    resolveReviewSettings(rawConfig, policy(), userSetKeys(ctx, paramRowId('evolution-review')), settingsWarn, warnedSettings)

  // S2.2 (v37 P2-24) + G1: the policy snapshot shadows these three row knobs in every
  // shipped composition (host/all/preset). "This row set a value" is read as "the live
  // reference resolves to a value". A key the USER set is excluded: that value wins over
  // the policy (G1 §8.4-A), so reporting it as ineffective would be false.
  /** The value the schema fills in when nobody sets the key — for a volatile field the
   * reference is always present, so this is what "the row set nothing" resolves to. */
  const SHADOW_DEFAULTS = { reviewMode: 'aux', reviewMemoryInterval: DEFAULT_REVIEW_MEMORY_INTERVAL, reviewSkillInterval: DEFAULT_REVIEW_SKILL_INTERVAL } as const
  const rowSupplied = (id: keyof typeof SHADOW_DEFAULTS): boolean => {
    // The key is a union of differently-typed volatile fields, so the read is asked as unknown:
    // unwrapLive cannot unify a union of payload types, and this site only compares against defaults.
    const canonical: unknown = unwrapLive(rawConfig[id] as LiveValue<unknown>)
    return canonical !== undefined && canonical !== SHADOW_DEFAULTS[id]
  }
  const shadowedRowFields = (['reviewMode', 'reviewMemoryInterval', 'reviewSkillInterval'] as const)
    .filter(id => !userSetKeys(ctx, paramRowId('evolution-review')).has(id) && rowSupplied(id))
  if (shadowedRowFields.length > 0) {
    let shadowWarned = false
    const warnShadowed = (): void => {
      if (shadowWarned) return
      shadowWarned = true
      ctx.logger.warn(`dsh-evolution-review: this row sets ${shadowedRowFields.join(', ')}, but the mounted evolution-policy service overrides ${shadowedRowFields.length === 1 ? 'it' : 'them'} — these row values have no effect. Set them on the evolution-policy row instead.`)
    }
    // The mounted service shadows them; a host without it keeps the row values,
    // so the warning must wait for the service rather than assume the default.
    if (policy() !== undefined) warnShadowed()
    else ctx.inject(['evolutionPolicy'], () => { warnShadowed() })
  }

  // S2.2 (v37 P1-1③): the 'inject' channel executes the review in the parent
  // session and emits no `evolution/plan-applied` — an empty ledger is a
  // property of the composition, so it is disclosed once at load, not per review.
  if (readSettings().reviewMode === 'inject') {
    ctx.logger.warn('dsh-evolution-review: reviewMode "inject" (debug-only) runs the review in the parent session and emits NO evolution/plan-applied ledger entry — evolution-activity and evolution-replay stay empty in this mode (see the evolution-review README, "Known Limitations and Deferred Work"). Set reviewMode: "aux" on the evolution-policy row to keep the audited plan path; aux review is the shipped path (see the README known limitations).')
  }

  // V24-04 (v24): per-session mutex over the persisted review-state RMW.
  // The keyed queue removes its chain when it drains; no sweep/dispose map.
  const reviewStateSerial = makeKeyedSerialQueue()
  async function withReviewStateLock<T>(id: SessionId, task: () => Promise<T>): Promise<T> {
    return await reviewStateSerial(id, async () => {
      const liveAuthority = () => optionalPort(ctx, 'evolutionMutationAuthority') as {
        lease: {
          acquire(owner: 'foreground', runId: string): Promise<{ ok: true; token: unknown } | { ok: false }>
          release(token: unknown): Promise<void>
        }
      } | undefined
      const authority = liveAuthority()
      let token: unknown
      if (authority !== undefined) {
        for (let attempt = 0; attempt < 50; attempt += 1) {
          const acquired = await authority.lease.acquire('foreground', 'review-state:' + id)
          if (acquired.ok) { token = acquired.token; break }
          await new Promise(resolve => setTimeout(resolve, 10))
        }
        if (token === undefined) ctx.logger.warn('dsh-evolution-review: review-state lease busy for ' + id + '; counters may be refreshed under contention')
      }
      try {
        const state = optionalPort(ctx, 'evolutionState') as { reload?: () => Promise<void> } | undefined
        await state?.reload?.()
        return await task()
      } finally {
        if (token !== undefined && authority !== undefined) await authority.lease.release(token)
      }
    })
  }

  /** One atomic review-state RMW when the provider supports it; legacy providers fall back under the same lock. */
  async function transactReviewState(id: SessionId, task: (current: ReviewState | null) => ReviewState | null): Promise<void> {
    const service = optionalPort(ctx, 'evolutionState') as {
      transactReviewState?(sessionId: string, task: (current: ReviewState | null) => ReviewState | null): Promise<void>
      loadReviewState(sessionId: string): Promise<ReviewState | null>
      saveReviewState(sessionId: string, state: ReviewState): Promise<void>
    } | undefined
    if (service === undefined) return
    await withReviewStateLock(id, async () => {
      if (service.transactReviewState !== undefined) {
        await service.transactReviewState(id, task)
        return
      }
      const current = await service.loadReviewState(id)
      const next = task(current)
      if (next !== null) await service.saveReviewState(id, next)
    })
  }


  /**
   * Persist the review currently owning this session. A live id in this
   * process is a hard conflict; an unknown id is an orphan from a previous
   * process (its debt stays latched) and the stale marker is cleared.
   */
  async function setInFlightReview(sessionId: SessionId, record: { reviewId: string; kind: 'memory' | 'skill'; startedAt: number; boundarySeq: number }): Promise<'ok' | 'conflict' | 'unavailable'> {
    const service = optionalPort(ctx, 'evolutionState') as {
      loadReviewState(id: string): Promise<ReviewState | null>
      saveReviewState(id: string, state: ReviewState): Promise<void>
    } | undefined
    if (service === undefined) return 'unavailable'
    const outcome = { conflict: false }
    await withReviewStateLock(sessionId, async () => {
      const current = await service.loadReviewState(sessionId) ?? { turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: -1 }
      const existing = current.inFlightReview ?? []
      const sameKind = existing.find(entry => entry.kind === record.kind)
      if (sameKind !== undefined) {
        if (inFlightReviewIds.has(sameKind.reviewId)) { outcome.conflict = true; return }
        ctx.logger.warn('dsh-evolution-review: clearing an orphaned in-flight review ' + sameKind.reviewId + ' (kind ' + sameKind.kind + '); its debt stays latched')
      }
      current.inFlightReview = [...existing.filter(entry => entry.kind !== record.kind), record]
      await service.saveReviewState(sessionId, current)
    })
    return outcome.conflict ? 'conflict' : 'ok'
  }

  async function clearInFlightReview(sessionId: SessionId, reviewId: string): Promise<void> {
    const service = optionalPort(ctx, 'evolutionState') as {
      loadReviewState(id: string): Promise<ReviewState | null>
      saveReviewState(id: string, state: ReviewState): Promise<void>
    } | undefined
    if (service === undefined) return
    await withReviewStateLock(sessionId, async () => {
      const current = await service.loadReviewState(sessionId)
      const existing = current?.inFlightReview
      if (current === null || existing === undefined || !existing.some(entry => entry.reviewId === reviewId)) return
      const remaining = existing.filter(entry => entry.reviewId !== reviewId)
      if (remaining.length === 0) delete current.inFlightReview
      else current.inFlightReview = remaining
      await service.saveReviewState(sessionId, current)
    })
  }

  onEvent(ctx, 'session/event', 'emit', (session, event) => {
    try {
    // C axis (v41): only the sessions that actually carry the family's model
    // rows are reviewed. Without this gate a user who installed a variant was
    // still injected with review prompts in a session running the platform's
    // original preset — the family acting on a session that never opted in.
    // A deployment that declares no session scoping is unaffected by construction.
    if (!sessionAudited(ctx, session.id, config.sessionScoped)) return
    // G6-S2/W8 fold: a plugin record is not evidence and not a turn boundary — it is tolerated
    // read-only and never enters the dispatch digest (one classifier: core session-fold).
    if (classifySessionEvent(event) === 'plugin-record') return
    // S2.2 (v37): `{ kind: 'user' }` is the platform's attestation of human
    // input and ends the review window; plugin notices (our prompt included)
    // never do. `data` crosses the durable log, so the guard tolerates garbage.
    if (event.type === 'user/message') {
      const data: unknown = event.data
      const source = (data as { source?: { kind?: unknown } } | null | undefined)?.source
      if (source?.kind === 'user') clearReviewChannel(session.id)
      return
    }
    if (event.type !== 'turn/end') return
    // Counter sweep (rc.42 audit P1-10): the per-session maps grow with every
    // session that ever emitted a turn event, and the platform has no
    // in-process session-end hook to prune against (skill §15). Under size
    // pressure, drop entries whose agent is gone — they can never be read
    // again; live sessions keep their counters.
    // R2 (round-2 audit): the deferred-cadence warning latch is swept below too —
    // an entry that missed the trigger set lingered until another collection
    // crossed the threshold. It lives on the debt book now, so the book's own
    // sweep below covers it.
    // S2.9 (T3-11): ONE condition per swept collection — the trigger list repeats
    // each collection below and nothing else.
    const sweepDue = cumulativeToolCalls.size >= COUNTER_SWEEP_THRESHOLD
      || cadenceResetWarned.size >= COUNTER_SWEEP_THRESHOLD
      || auxRunning.size >= COUNTER_SWEEP_THRESHOLD
      || debtBooks.size() >= COUNTER_SWEEP_THRESHOLD
    if (sweepDue) {
      const isAlive = (id: SessionId): boolean => agentsPort(ctx)?.get(id) !== undefined
      sweepDeadSessionEntries(cumulativeToolCalls, isAlive)
      sweepDeadSessionEntries(cadenceResetWarned, isAlive)
      sweepDeadSessionEntries(auxRunning, isAlive)
      debtBooks.sweepDeadSessions(id => agentsPort(ctx)?.get(SessionId(id)) !== undefined)
      // S2.2 (v37): the review-channel marks are keyed by session as well — a
      // session with no live agent can never execute another write.
      sweepReviewChannelSessions(id => agentsPort(ctx)?.get(SessionId(id)) !== undefined)
    }

    void onTurnEnd(session, event)
    } catch (error) {
      ctx.logger.warn('evolution-review: session/event handler failed: ' + (error instanceof Error ? error.message : String(error)))
    }
  })

  /**
   * Settle the session's outstanding notice: drop the record and restart the counting window.
   *
   * The window restarts when the notice LEAVES — either the queue dropped it unrun (`discarded`) or
   * the turn that claimed it ended. The reset runs under the state lock and re-loads the persisted
   * record before zeroing (V24-04): the in-memory snapshot may be turns old by then, and writing it
   * back would roll a later turn's counters away.
   * @param sessionId - the session whose notice settled.
   * @param why - which exit settled it; carried into the warning only, the effect is the same.
   */
  const settleNotice = async (
    sessionId: SessionId,
    why: 'discarded' | 'turn-end' | 'delivery-no-inbox' | 'queue-lost',
  ): Promise<void> => {
    debtBooks.settleNotice(sessionId)
    // D 组（可观测）：每一次结清都留下归因——窗口什么时候重开、因为什么，是这条链路最难看出的
    // 一件事。正常出口记 info；queue-lost 是「事件漏了一次」的异常，记 warn。
    // warn, not info: this family logs at warn everywhere, and the default host level drops info — the
    // one line that says WHY the window reopened was invisible on a real machine (E8).
    ctx.logger.warn(`dsh-evolution-review: the outstanding review notice settled (${why}) — the review window restarts`)
    try {
      await transactReviewState(sessionId, fresh => {
        if (fresh === null) return null
        fresh.turnsSinceMemory = 0
        fresh.turnsSinceSkill = 0
        return fresh
      })
    } catch (resetError) {
      if (!cadenceResetWarned.has(sessionId)) {
        cadenceResetWarned.add(sessionId)
        ctx.logger.warn(`dsh-evolution-review: the counting window could not be restarted after a settled review (${why}: ${resetError instanceof Error ? resetError.message : String(resetError)}) — the next boundary may deliver a repeat`)
      }
    }
  }

  /**
   * Fold one inbox notification into the session's outstanding-notice record.
   *
   * The platform emits these on the agent scope (plain `ctx.on` receives every agent's, which is
   * how the platform's own plugins consume them); the state machine lives in `review-notice.ts`,
   * so this only routes the payload and keeps the sweep honest.
   * @param kind - which notification arrived.
   * @param payload - the agent, the message and (for a claim) the owning turn.
   */
  const foldNoticeEvent = (
    kind: NoticeEventKind,
    payload: {
      agent: { session: { id: SessionId } }
      message: NoticeMessage
      turn?: number | undefined
    },
  ): void => {
    const sessionId = payload.agent.session.id
    const outcome = debtBooks.foldNoticeEvent(sessionId, { kind, message: payload.message, turn: payload.turn })
    // 被队列丢弃（删除／取消／被替换）＝ 立刻结清，窗口从这里重新开始。
    if (outcome.settled) void settleNotice(sessionId, 'discarded')
  }

  onEvent(ctx, 'agent/inbox/inserted', 'emit', (payload) => { foldNoticeEvent('inserted', payload) })
  onEvent(ctx, 'agent/inbox/claimed', 'emit', (payload) => { foldNoticeEvent('claimed', payload) })
  onEvent(ctx, 'agent/inbox/discarded', 'emit', (payload) => { foldNoticeEvent('discarded', payload) })

  async function onTurnEnd(session: Session, event: SessionEvent<'turn/end'>): Promise<void> {
    // 0.3.18 (E-6): the listener is fire-and-forget (`void`), so EVERYTHING
    // below — state load/save, policy, cadence, the subagent start — must be
    // self-contained. A throw here would surface as an unhandled rejection
    // (the state service is an optional service; its failure used to crash
    // the turn). Catch, log, emit review-error, never propagate.
    try {
      await runOnTurnEnd(session, event)
    } catch (error) {
      ctx.logger.warn(`dsh-evolution-review: turn-end review pipeline failed: ${error instanceof Error ? error.message : String(error)}`)
      // V6-23 (0.3.36): the error signal is its own protection domain — a
      // synchronously-throwing listener (cordis emit calls listeners directly)
      // must not replace the original failure with an unhandled rejection.
      try {
        emitEvolution(ctx, 'evolution/review-error', { sessionId: session.id })
      } catch (emitError) {
        ctx.logger.warn(`dsh-evolution-review: review-error emit failed: ${emitError instanceof Error ? emitError.message : String(emitError)}`)
      }
    }
  }

  /**
   * Write the book's owed value through to its persisted mirror
   * (`ReviewState.pendingDebt`), inside the same state transaction that every
   * other review-state writer uses (SYS-G11-DEBT: the mirror is written through,
   * never read as a second source).
   * @param id - the session whose mirror to update.
   */
  async function persistDebtMirror(id: SessionId): Promise<void> {
    await transactReviewState(id, current => {
      if (current === null) return null
      const owed = debtBooks.read(id).owed
      if (owed.memory || owed.skill) current.pendingDebt = owed
      else delete current.pendingDebt
      return current
    })
  }

  /**
   * SYS-G11-DELIVERY: the ONE executor of a delivery plan. It applies the plan's
   * prompt/summary/channel, settles the plan's one-shot and never throws — the
   * four historical inline blocks (aux/inject × cadence/completion) each repeated
   * these steps with their own ordering.
   * @param plan - the row `planDelivery` selected for this boundary.
   * @param env - the boundary's session, agent, frozen prefix, turn signals and
   * resolved settings.
   * @returns whether the delivery was accepted.
   */
  async function executeDelivery(
    plan: DeliveryPlan,
    env: {
      readonly session: Session
      readonly agent: Agent
      readonly boundary: ReviewBoundary | undefined
      readonly signal: { readonly toolCalls: number; readonly userChars: number; readonly assistantChars: number }
      readonly settings: ReviewSettings
    },
  ): Promise<boolean> {
    const kinds = { memory: plan.tasks.includes('memory'), skill: plan.tasks.includes('skill') }
    if (plan.mode === 'aux') {
      // No boundary means the Session had already advanced past the completed
      // turn (or had no request header): never freeze a later/half-turn prefix.
      // The debt stays owed for the next completed boundary.
      if (env.boundary === undefined) {
        if (plan.oneShot === 'completion') debtBooks.rollbackCompletion(env.session.id)
        return false
      }
      const scheduled: Record<'memory' | 'skill', boolean> = { memory: false, skill: false }
      const reason = plan.trigger === 'completion' ? 'completion' : 'cadence'
      for (const task of plan.tasks) {
        scheduled[task] = await tryAuxReview(env.session, env.agent, env.boundary, task, env.signal, reason)
      }
      const split = splitScheduledDebt(kinds, scheduled)
      // Cadence debt is consumed by the background review when it SETTLES, never
      // here: a crash between schedule and settle must retry at the next boundary
      // (R1b-01). A refused completion delivery rolls its one-shot back.
      if (plan.oneShot === 'completion' && split.scheduled === undefined) debtBooks.rollbackCompletion(env.session.id)
      return split.scheduled !== undefined
    }
    if (!deliverMessage(env.agent, plan.prompt, plan.summary, env.settings, true)) {
      if (plan.oneShot === 'completion') debtBooks.rollbackCompletion(env.session.id)
      return false
    }
    if (plan.oneShot === 'cadence-debt') debtBooks.consume(env.session.id, kinds)
    emitReviewScheduled(ctx, {
      sessionId: env.session.id,
      kind: plan.kind,
      toolCalls: env.signal.toolCalls,
      userChars: env.signal.userChars,
      assistantChars: env.signal.assistantChars,
      channel: plan.channel,
    })
    return true
  }

  async function runOnTurnEnd(session: Session, event: SessionEvent<'turn/end'>): Promise<void> {
    // SYS-G11-SETTINGS: ONE settings resolution for this whole boundary. The old
    // pipeline re-resolved the row clamp, the user-key set and the policy on every
    // per-read settings lookup (up to eleven times per turn-end).
    const settings = readSettings()
    if (!settings.reviewEnabled) return
    if (session.header.origin === 'subagent') return
    if ((session.header as { visibility?: 'background' }).visibility === 'background') return
    const agent = agentsPort(ctx)?.getAgent(session.id)
    if (!agent) return
    // Session seq (the NEXT event's number) at this turn/end boundary. Every
    // await below can let a newer turn append; the boundary capture refuses
    // unless the Session still sits exactly here, so a half-started next turn
    // can never become the reviewed prefix.
    const boundarySeq = session.seq
    const signal = sessionTurnSignals(ctx, session)
    if (signal === undefined) {
      // The session view is not foldable (a structural stub, or a host without the registry):
      // there is no measurement, and an unmeasured boundary must not advance the cadence.
      ctx.logger.warn('dsh-evolution-review: the session cannot be projected (no evolutionSignals state) — this turn is not counted')
      return
    }
    const stateService = optionalPort(ctx, 'evolutionState')
    if (!stateService && !statelessReviewStateWarned) {
      statelessReviewStateWarned = true
      ctx.logger.warn('dsh-evolution-review: evolution-state service not mounted — memory/skill review cadence is not persisted and resets every turn (see README Known Limitations).')
    }
    const snapshot = policy()
    // B 组（未结窗口）：取走本插件通知的那个回合不计数——它跑的是我们自己的复查（V7-02：那种回合
    // 唯一的实质输入就是我们的提示词，interval=1 下再触发一次就是自我连锁），窗口在这个回合结束时
    // 重新开始（settle 清零）。另一个出口是「被队列丢弃」，在 foldNoticeEvent 里立刻结清。
    // 认的是那条消息本身（记录里的 turn 等于本回合号），不是「投递后第一个结束的回合」——忙期里
    // 晚结束的旧回合因此不会误吞抑制（S2-9）。回合号按会话递增，所以「本回合号已越过记录里那个」
    // 只可能是那次 turn/end 没被我们看到：同样结清（宁可少算一个回合，也不能让闸门永久关着）。
    const outstanding = debtBooks.read(session.id).notice
    const settlesHere = outstanding !== undefined && outstanding.turn !== null && event.data.turn >= outstanding.turn
    const completed = event.data.reason.kind === 'completed'
    let state: ReviewState = { turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: -1 }
    // V24-04 (v24): the advanceReview result lives in a holder so the
    // control-flow analysis (which cannot see the lock-callback's assignment,
    // the same reason the v22 drift flag is a holder) does not narrow it to
    // the literal `null` initializer.
    const advanced: { debt: ReviewDebt | null } = { debt: null }
    // ReviewBoundary single source: the prefix is frozen INSIDE the same state
    // transaction that consumed the counters (after advanceReview, before
    // saveReviewState), so a slow save or a later await cannot move the reviewed
    // prefix. The scheduler and executor receive only this boundary; nothing
    // re-reads the live Session header/messages.
    const boundaryHolder: { boundary: ReviewBoundary | undefined } = { boundary: undefined }
    /** The debt this completed boundary persisted; merged into the book only once the save succeeded. */
    let boundaryDebt: ReviewDebt | undefined
    if (settlesHere) {
      await settleNotice(session.id, 'turn-end')
    } else await transactReviewState(session.id, current => {
      state = current ?? { turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: -1 }
      advanced.debt = advanceReview(state, event.data.turn, signal, {
        memoryInterval: settings.reviewMemoryInterval,
        skillInterval: settings.reviewSkillInterval,
        // V27 G2.4: the fallbacks are the SAME core constants the policy schema
        // defaults to — a bare 3/200/500 here silently diverged the moment the
        // policy default changed (a snapshot-less deployment kept the old bar).
        substantiveMinToolCalls: snapshot?.substantiveMinToolCalls ?? DEFAULT_SUBSTANTIVE_MIN_TOOL_CALLS,
        substantiveMinUserChars: snapshot?.substantiveMinUserChars ?? DEFAULT_SUBSTANTIVE_MIN_USER_CHARS,
        substantiveMinAgentChars: snapshot?.substantiveMinAgentChars ?? DEFAULT_SUBSTANTIVE_MIN_AGENT_CHARS,
        // 0.3.40 (user decision): the counting window restarts at the INJECTION —
        // the counters stay monotonic across threshold fires and are zeroed at
        // the flush below (one injection per task segment regardless of how many
        // thresholds fired before the task ended).
        resetOnFire: false,
      })
      // SYS-G11-DEBT: the ONE merge formula. The persisted mirror, the book's
      // in-memory owed value and this boundary's fired debt are OR-combined here
      // (the old code had three different expressions for the same union). The
      // counters reset in the SAME transaction that captured the boundary.
      if (completed && settings.reviewMode === 'aux') {
        const merged = orDebt(state.pendingDebt, debtBooks.read(session.id).owed, advanced.debt)
        if (merged !== undefined) {
          if (merged.memory) state.turnsSinceMemory = 0
          if (merged.skill) state.turnsSinceSkill = 0
          state.pendingDebt = merged
          boundaryHolder.boundary = captureReviewBoundary(agent, event.data.turn, boundarySeq)
          boundaryDebt = merged
        } else delete state.pendingDebt
      }
      return state
    })
    // Cumulative tool-call counter updates on EVERY turn/end — including turns
    // that fired a cadence review — so the completion channel's long-session
    // gate reflects the whole conversation, not only cadence-free turns.
    const cumulative = (cumulativeToolCalls.get(session.id) ?? 0) + signal.toolCalls
    cumulativeToolCalls.set(session.id, cumulative)
    const deliverySignal = { toolCalls: signal.toolCalls, userChars: signal.userChars, assistantChars: signal.assistantChars }
    if (completed) {
      // The book owns the owed value; the boundary transaction above is the only
      // writer of the persisted mirror, so the committed value is merged now that
      // the save succeeded (a throwing save leaves the book untouched).
      if (settings.reviewMode === 'aux') debtBooks.mergeDue(session.id, boundaryDebt)
      else debtBooks.mergeDue(session.id, advanced.debt)
      // V6-53 / 0.3.39: execute a deferred cadence review at conversation END —
      // the default trigger='cadence' runs exactly ONE end-of-conversation review.
      // V10-13 (P2-9): same-turn mutual exclusion: a completing turn served by the
      // cadence flush never also falls through to the completion channel.
      const plan = planDelivery({ mode: settings.reviewMode, trigger: 'cadence', debt: debtBooks.read(session.id).owed })
      if (plan !== undefined) {
        await executeDelivery(plan, { session, agent, boundary: boundaryHolder.boundary, signal: deliverySignal, settings })
        return
      }
    }
    // V6-53 / 0.3.39 + 0.3.40: a threshold-deserved cadence review is NEVER
    // executed mid-task. The debt is latched in the book (one per task segment —
    // repeated threshold fires before the task ends still deliver once; the
    // segment ends at the flush). A fire that arrives ON the completing turn was
    // already handled by the plan above.
    if (advanced.debt !== null && !completed) {
      const owed = debtBooks.mergeDue(session.id, advanced.debt)
      if (!owed.dueWarned) {
        debtBooks.markDueWarned(session.id)
        ctx.logger.warn(`dsh-evolution-review: ${kindOfDebt(advanced.debt)} review threshold reached; the review runs at the end of the conversation (no mid-task execution)`)
      }
      return
    }
    // B-3 (v18) 在未结窗口下的等价形式：取走我们那条通知的回合既不 fire 节奏通道（上面走的是
    // settle 分支，advance 根本没跑），也不许落到完成通道——那是 V10-13 保护的同一个「一处边界
    // 两次复查」。
    if (settlesHere) return
    // Cadence waited; the completion channel fires once per session after a
    // task the conversation has proven long (cumulative tool-call threshold),
    // so short conversations are never adapted to at the cost of long ones.
    const trigger = settings.skillReviewTrigger
    if (trigger !== 'completion' && trigger !== 'both') return
    if (debtBooks.read(session.id).completionFired) return
    if (!shouldCompletionReview(event.data.reason, cumulative, settings.skillReviewCompletionMinToolCalls)) return
    debtBooks.markCompletion(session.id)
    const plan = planDelivery({ mode: settings.reviewMode, trigger: 'completion', debt: undefined })
    if (plan === undefined) return
    const boundary = settings.reviewMode === 'aux' ? captureReviewBoundary(agent, event.data.turn, boundarySeq) : undefined
    await executeDelivery(plan, { session, agent, boundary, signal: deliverySignal, settings })
  }

  /**
   * S2-8 (FLOW1-3): is a HUMAN message already queued ahead of ours? The
   * review-channel mark is a session-level WINDOW, not a claim on one message:
   * if a real user message is pending when the review prompt is delivered, the
   * platform claims that human turn first and the mark would be in effect for
   * the user's own writes — attributing them `background_review` (the pinned /
   * hermes-managed protection would cover human edits). The platform exposes no
   * claim identity to the plugin, so the pre-claim queue is the identity that is
   * readable; this is the plan's documented fallback, and it only ever WITHHOLDS
   * the mark (a host without `inbox` behaves exactly as before).
   */
  const humanQueuedAhead = (inbox: InboxLike | undefined): boolean =>
    [...(inbox?.nextTurn ?? []), ...(inbox?.nextStep ?? [])].some(row => row.source?.kind === 'user')

  /** The one pending row that is a notice of ours, if the host's queue holds one. */
  const queuedNotice = (inbox: InboxLike | undefined): PendingMessageLike | undefined =>
    [...(inbox?.nextTurn ?? []), ...(inbox?.nextStep ?? [])].find(row => isReviewNotice(row))

  /**
   * D 组（兜底）：is one of our notices still outstanding? The record is in-memory, the queue is
   * durable, so the queue is read here as well — it is the only account that survives a restart or
   * a mount that missed the live events.
   *
   * Two directions have to hold. A queue holding one of our notices with no record means the review
   * is still waiting (rebuild the record; the `claimed`/`discarded`/`turn/end` pairing then works
   * as usual). A record saying "still queued" while the queue no longer holds that message means the
   * notice left without us seeing the event — settle it, or the gate would stay shut for good.
   * @param sessionId - the session whose window is judged.
   * @param inbox - the agent's pending-message view; without one the record is all there is.
   * @returns true while this session must not be asked for another review.
   */
  const noticeIsOutstanding = (sessionId: SessionId, inbox: InboxLike | undefined): boolean => {
    const record = debtBooks.read(sessionId).notice
    const queued = queuedNotice(inbox)
    if (record === undefined) {
      if (queued === undefined) return false
      debtBooks.adoptNotice(sessionId, { messageId: queued.id, turn: null })
      return true
    }
    // A claimed notice is outstanding until the turn that took it ends — the queue no longer holds
    // it, so only the record can answer.
    if (record.turn !== null) return true
    if (queued !== undefined && queued.id === record.messageId) return true
    void settleNotice(sessionId, 'queue-lost')
    if (queued === undefined) return false
    debtBooks.adoptNotice(sessionId, { messageId: queued.id, turn: null })
    return true
  }

  /** Mark the delivered review prompt's session — unless human input is queued
   * ahead of it (see humanQueuedAhead). Says so once per mount: an unmarked
   * window silently downgrades that review's writes to foreground attribution. */
  const markReviewChannelForDelivery = (agent: import('@deepseek-ai/dsh-agent').Agent, inbox: InboxLike | undefined): void => {
    if (humanQueuedAhead(inbox)) {

      if (!channelMarkSuppressedWarned) {
        channelMarkSuppressedWarned = true
        ctx.logger.warn('dsh-evolution-review: the review prompt was delivered BEHIND queued human input — the review-channel mark stays unset for this window, so this review\u2019s writes are attributed foreground and the .pinned/.hermes-managed protection does not cover them')
      }
      return
    }
    markReviewChannel(agent.session.id)
  }

  /** V7-03 (0.3.42): the ONE delivery primitive — review prompts AND result
   * notices go through the same followup-first channel (skip the woken turn's
   * cadence fire once, degrade to inject when reviewWakeInject is off or the
   * host lacks followup). The turn-end executor and the background result
   * notice both call it.
   *
   * 0.3.73: returns false when the host refused the delivery, and never throws.
   * Callers that own a one-shot latch or the cadence reset MUST honour the
   * result: the pre-0.3.73 form read `agent.followup` into a local and called
   * the detached reference, so EVERY real delivery threw
   * `TypeError: … reading 'send'` inside the platform's ReactLoopAgent (a
   * prototype method), the caller's catch demoted that to a console warning,
   * and the cadence reset ran anyway — the segment's review was consumed with
   * nothing queued (silent no-delivery window: 2026-09-07 → 0.3.73). */
  const deliverMessage = (agent: import('@deepseek-ai/dsh-agent').Agent, text: string, summary: string, settings: ReviewSettings, reviewPrompt = false): boolean => {
    const wake = agent as { followup?: (message: unknown) => void }
    const inbox = (agent as { inbox?: InboxLike }).inbox
    // Result notices only. A review PROMPT is the review itself in inject mode; suppressing it
    // would silently cancel the work, so `reviewNotice` never touches `reviewPrompt === true`.
    // Returning true means the notice was deliberately handled (no queue, no retry latch).
    if (!noticeAllowed(reviewPrompt, settings.reviewNotice)) {
      ctx.logger.info(`dsh-evolution-review: suppressed a result notice (${summary}) — reviewNotice is off`)
      return true
    }
    // C 组（未结窗口）+ D 组（兜底）：本会话已经有一条未结的复查通知——队列里还排着它（`turn === null`），
    // 或者取走它的那个回合还没结束——就不再投第二条。旧实现靠「同 kind 就就地替换」收敛重复，代价是
    // 被换掉的那条还要补一个唤醒桩；现在直接不投：那条还没跑完，接着再投只会让模型连着做两次复查。
    // 判断走 noticeIsOutstanding：记录缺失时按队列重建，队列里已经没有记录那条时按结清处理，闸门
    // 因此不会因为一次漏掉的事件而永久关着。只作用于复查提示：结果通知是另一回事，必须照发。
    if (reviewPrompt && noticeIsOutstanding(agent.session.id, inbox)) {
      if (!reviewNoticeOutstandingWarned) {
        reviewNoticeOutstandingWarned = true
        ctx.logger.warn('dsh-evolution-review: this session already has an outstanding review notice (still queued, or claimed by a turn that has not ended) — no second prompt is queued; the review runs when that one settles')
      }
      // false ＝「这次什么都没排」：调用方据此回滚它的一次性闩锁/完成标记（true 会让它以为投递成功，
      // 于是立刻再 emit 一次 review-scheduled，把一次复查记成 N 次）。等那条通知结清后的下一个边界再投。
      return false
    }
    const message = createUserMessage({
      content: [{ type: 'text', text }],
      // T3-01/A29: a RESULT notice is not a review prompt — its `inserted` event must not be adopted
      // as an outstanding notice (that used to refuse the next cadence flush). The platform types this
      // `form` as the literal 'notice' (it is the platform's own announcement slot), so the
      // discriminator is the SUMMARY: review-notice.ts refuses the result summary by name.
      source: { kind: 'evolution-review', form: 'notice', summary },
    })
    // The wake primitive is called ON the agent: the platform Agent's
    // `followup` is a prototype method (`this.send(...)`), so a detached
    // reference loses its receiver. Bound arrow stubs in tests cannot show it.
    try {
      if (settings.reviewWakeInject && typeof wake.followup === 'function') {
        wake.followup(message)
      } else agent.inject(message)
      // S2.2 (v37): a review PROMPT makes this session the autonomous review
      // channel (a result notice does not — nothing acts on it); the mark is
      // what tool-skill-manage reads for `.pinned`/`.hermes-managed`.
      if (reviewPrompt) markReviewChannelForDelivery(agent, inbox)
      // 没有 inbox 的宿主上没有任何队列事件可观察 ⇒ 退回改动前的行为：投递即结清。
      if (reviewPrompt && inbox === undefined) void settleNotice(agent.session.id, 'delivery-no-inbox')
      return true
    } catch (error) {
      ctx.logger.warn(`dsh-evolution-review: review delivery failed (${error instanceof Error ? error.message : String(error)}) — nothing was queued; the review is NOT consumed and retries at the next completed boundary`)
      return false
    }
  }


  /** Tools the plugin-side review may call; every name must already be in the parent request head. */
  let inFlightControllers = new Set<AbortController>()
  // R1b-02: a non-queuing admission bound. The slot is held for the WHOLE
  // background execution, not only for setup: the slot is taken before the
  // review starts and released by the run's teardown. An over-cap boundary is
  // refused and its debt stays latched for the next completed boundary.
  let inflightAuxReviews = 0
  const reviewWriteLocks = new ReviewWriteLocks()
  let ptcToolHost: PtcReviewToolHost | undefined


  async function tryAuxReview(session: Session, agent: Agent, boundary: ReviewBoundary | undefined, kind: 'memory' | 'skill', signal: { toolCalls: number; userChars: number; assistantChars: number }, reason: 'cadence' | 'completion'): Promise<boolean> {
    // No boundary means the Session had already advanced past the completed
    // turn (or had no request header): never freeze a later/half-turn prefix.
    if (boundary === undefined) return false
    let running = auxRunning.get(session.id)
    if (running === undefined) { running = new Set(); auxRunning.set(session.id, running) }
    const kinds = running
    // A second boundary for the same kind does not start a second review and
    // does not consume the debt either: return false so the caller keeps the
    // debt latched for the next completed boundary. This is the single-flight
    // rule that prevents the same segment from producing two summaries.
    if (kinds.has(kind)) return false
    kinds.add(kind)
    // ONE release path (R1b-07): the kind latch and the admission slot are
    // released together, and only by the run's teardown. Setup failures and the
    // background run's finally both call it; the guard makes it idempotent.
    let slotTaken = false
    let released = false
    const releaseLatch = (): void => {
      if (released) return
      released = true
      kinds.delete(kind)
      if (kinds.size === 0) auxRunning.delete(session.id)
      if (slotTaken) inflightAuxReviews -= 1
    }
    if (!auxReviewAdmission(inflightAuxReviews)) {
      releaseLatch()
      return false
    }
    slotTaken = true
    inflightAuxReviews += 1
    const header = boundary.header
    const liveAuthority = () => optionalPort(ctx, 'evolutionMutationAuthority') as { lease?: { acquire(owner: 'background_review', runId: string, ttlMs?: number): Promise<{ ok: true; token: { id: string; owner: string; runId: string; epoch: number } } | { ok: false; reason: string }>; release(token: { id: string; owner: string; runId: string; epoch: number }): Promise<void>; renew(token: { id: string; owner: string; runId: string; epoch: number }): Promise<unknown | null> } } | undefined
    const authority = liveAuthority()
    const lease = authority?.lease
    let controller: AbortController | undefined
    let leaseToken: { id: string; owner: string; runId: string; epoch: number } | undefined
    let leaseRenewTimer: ReturnType<typeof setInterval> | undefined
    let reviewChild: Awaited<ReturnType<typeof createReviewChildAgent>> | undefined
    /** Persisted in-flight marker this attempt owns (cleared by teardown). */
    let persistedReviewId: string | undefined
    /** PTC nested writes are log-only session events; collect them for the action ledger. */
    const ptcNestedActions = new Map<string, ReviewAction>()
    let disposePtcNested: (() => void) | undefined
    let channel: (ReviewToolChannel & { dispose?(): void }) | undefined
    const reviewChildSessionId = (child: unknown): string | undefined => {
      const session = (child as { agent?: { session?: { id?: unknown } } } | undefined)?.agent?.session
      return typeof session?.id === 'string' ? session.id : undefined
    }
    // The single lifecycle teardown: timers, abort registration, review-child
    // scope, channel registration, mutation lease, then the kind+slot latch.
    const teardown = async (): Promise<void> => {
      if (persistedReviewId !== undefined) {
        const id = persistedReviewId
        persistedReviewId = undefined
        inFlightReviewIds.delete(id)
        try { await clearInFlightReview(session.id, id) } catch (stateError) {
          ctx.logger.warn('dsh-evolution-review: could not clear in-flight review ' + id + ': ' + (stateError instanceof Error ? stateError.message : String(stateError)))
        }
      }
      disposePtcNested?.()
      disposePtcNested = undefined
      if (leaseRenewTimer !== undefined) { clearInterval(leaseRenewTimer); leaseRenewTimer = undefined }
      if (controller !== undefined) inFlightControllers.delete(controller)
      const childSessionId = reviewChildSessionId(reviewChild)
      if (childSessionId !== undefined) clearReviewChannel(childSessionId)
      try { channel?.dispose?.() } catch (disposeError) {
        ctx.logger.warn('dsh-evolution-review: review channel dispose failed: ' + (disposeError instanceof Error ? disposeError.message : String(disposeError)))
      }
      if (reviewChild !== undefined) {
        try { await reviewChild.dispose() } catch (disposeError) {
          ctx.logger.warn('dsh-evolution-review: PTC review child dispose failed: ' + (disposeError instanceof Error ? disposeError.message : String(disposeError)))
        }
      }
      if (leaseToken !== undefined && lease !== undefined) await lease.release(leaseToken).catch(error => { ctx.logger.warn('evolution-review: lease release failed: ' + (error instanceof Error ? error.message : String(error))) })
      releaseLatch()
    }
    try {
    // The minimal preset deliberately has no skill loader/catalog; the runtime
    // guard hides the family tools, and no auxiliary review should be scheduled.
    const projectedPreset = (optionalPort(ctx, 'sessionProjections') as {
      snapshot?(target: unknown, keys?: readonly string[]): { values?: Record<string, unknown> } | undefined
    } | undefined)?.snapshot?.(session, ['agentPreset'])?.values?.agentPreset
    const headerPreset = (session as { header?: { agentPreset?: unknown } }).header?.agentPreset
    const activePreset = typeof projectedPreset === 'string' ? projectedPreset : typeof headerPreset === 'string' ? headerPreset : undefined
    if (activePreset === 'minimal') {
      ctx.logger.info('dsh-evolution-review: minimal preset has no family review surface')
      await teardown()
      return true
    }
    // The boundary already carries the frozen header/messages/tool history at
    // the completed turn; nothing below re-reads the live Session prefix.
    const llm = llmPort(ctx)?.streamRaw
    const toolsService = toolsPort(ctx)
    const tools = toolsService?.execute
    if (llm === undefined || tools === undefined) {
      ctx.logger.warn('dsh-evolution-review: aux review skipped — llm/tools service is not mounted')
      await teardown()
      return false
    }
    const reviewController = new AbortController()
    controller = reviewController
    inFlightControllers.add(reviewController)
    const startedAt = Date.now()
    const deadlineAt = startedAt + config.reviewTimeoutMs
    if (lease !== undefined) {
      const acquired = await lease.acquire('background_review', 'review:' + session.id + ':' + kind, Math.max(config.reviewTimeoutMs + 30_000, 60_000)).catch(() => undefined)
      if (acquired === undefined || !acquired.ok) {
        ctx.logger.warn(acquired === undefined
          ? 'dsh-evolution-review: aux review skipped — lease acquire failed'
          : 'dsh-evolution-review: aux review already leased (' + acquired.reason + ')')
        await teardown()
        return false
      }
      leaseToken = acquired.token
    }
    const reviewId = 'aux-' + randomUUID()
    const inFlight = await setInFlightReview(session.id, { reviewId, kind, startedAt, boundarySeq: boundary.boundarySeq })
    if (inFlight === 'conflict') {
      ctx.logger.warn('dsh-evolution-review: another live review already owns this session; refusing a second writer')
      await teardown()
      return false
    }
    if (inFlight === 'ok') {
      persistedReviewId = reviewId
      inFlightReviewIds.add(reviewId)
    }
    if (leaseToken !== undefined && lease !== undefined) {
      const token = leaseToken
      leaseRenewTimer = setInterval(() => {
        void lease.renew(token).then(record => { if (record === null) { ctx.logger.warn('evolution-review: lease renew returned null; aborting review'); reviewController.abort() } }).catch(error => { ctx.logger.warn('evolution-review: lease renew failed; aborting review: ' + (error instanceof Error ? error.message : String(error))); reviewController.abort() })
      }, Math.max(5_000, Math.min(30_000, Math.floor(config.reviewTimeoutMs / 2))))
    }
    const AUX_TOOL_ALLOW = new Set(['skill_manage', 'memory', 'skill', 'skill_search', 'read', 'glob', 'grep'])
    const toolAllow = new Set((header.tools ?? []).map(tool => tool.name).filter(name => AUX_TOOL_ALLOW.has(name)))
    const nativeChannel = nativeReviewToolChannel(boundary, toolAllow, { execute: tools }, agent)
    const ptcOnly = toolAllow.size === 0 && (header.tools ?? []).some(tool => tool.name === 'run_code')
    channel = nativeChannel
    try {
      reviewChild = ptcOnly && toolsService !== undefined ? await createReviewChildAgent(agent, reviewId, { ptc: true }) : undefined
      if (reviewChild !== undefined) {
        // R1-03: the PTC child executes in its own Cordis scope, so the review
        // AsyncLocalStorage context is not visible to its tool calls. Marking the
        // child session keeps `resolveExecOrigins` on background_review (pinned /
        // staging semantics) instead of foreground/subagent.
        const childSessionId = reviewChildSessionId(reviewChild)
        if (childSessionId !== undefined) markReviewChannel(childSessionId)
      }
      if (reviewChild !== undefined && toolsService !== undefined && ptcToolHost === undefined) {
        ptcToolHost = new PtcReviewToolHost(toolsService, reviewWriteLocks)
        ptcToolHost.register()
      }
      if (reviewChild !== undefined && ptcToolHost !== undefined) {
        channel = await ptcToolHost.channel(reviewId, header.tools ?? [], reviewChild.agent, { provider: header.config.provider, model: header.config.model }, new Set([...AUX_TOOL_ALLOW, 'run_code', 'review_done', 'review_wait']), reviewChild.agent)
      }
      const childSessionForActions = reviewChildSessionId(reviewChild)
      if (childSessionForActions !== undefined) {
        disposePtcNested = platformEvents(ctx).on('session/event', (eventSession, event) => {
          if (String(eventSession.id) !== childSessionForActions) return
          const nested = readPtcNestedDispatch(event)
          if (nested === null) return
          const action = ptcNestedAction(nested.name, nested.arguments, nested.isError)
          if (action === undefined) return
          ptcNestedActions.set(nested.subCallId, action)
        })
      }
    } catch (error) {
      ctx.logger.warn('dsh-evolution-review: aux review setup failed: ' + (error instanceof Error ? error.message : String(error)))
      await teardown()
      return false
    }
    // Start validation: the live Session must still be exactly at the frozen
    // completed boundary. If it advanced, do NOT run a review over the new
    // prefix; the debt stays latched and the next completed boundary retries.
    if (session.seq !== boundary.boundarySeq) {
      ctx.logger.warn('dsh-evolution-review: aux review skipped — the Session advanced past the completed boundary; its debt stays latched for the next completed boundary')
      await teardown()
      return false
    }
    emitReviewScheduled(ctx, { sessionId: session.id, kind, toolCalls: signal.toolCalls, userChars: signal.userChars, assistantChars: signal.assistantChars, channel: 'aux' })
    void (async () => {
      let finalText = ''
      let status: 'completed' | 'partial' | 'failed' | 'timeout' | 'aborted' = 'failed'
      let actions: ReviewAction[] = []
      let usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } | undefined
      let requests = 0
      let toolCalls = 0
      let waitCount = 0
      let hitRoundLimit = false
      let report: ReviewReport | undefined
      let partialReason: string | undefined
      let error: string | undefined
      let trace: ReviewRoundTrace[] = []
      let cacheMiss = false
      try {
        const prompt = reviewPrompt(kind, 'aux') + '\n\n' + AUX_COMPLETION_INSTRUCTION + (channel.instruction === undefined ? '' : '\n\n' + channel.instruction)
        const result = await withReviewContext({ reviewId, runId: reviewId, reads: new Set<string>() }, () => runReview({
          boundary,
          llm: { stream: options => llm(options) },
          tools: { execute: input => tools({ calls: input.calls, signal: input.signal, agent }) },
          ...(channel === undefined ? {} : { channel }),
          executionAgent: agent,
          writeLocks: reviewWriteLocks,
          owner: reviewId,
          instruction: prompt,
          toolAllow,
          maxRounds: config.reviewMaxRounds,
          maxToolCalls: config.reviewMaxToolCalls,
          deadlineAt,
          signal: reviewController.signal,
        }))
        // runReview always returns its accumulated ledger; the catch below only
        // covers an executor bug, so no status can lose usage/requests/actions.
        status = result.status
        finalText = result.finalText
        actions = [...result.actions, ...ptcNestedActions.values()]
        requests = result.requests
        toolCalls = result.toolCalls
        waitCount = result.waitCount
        hitRoundLimit = result.hitRoundLimit
        report = result.report
        partialReason = result.partialReason
        error = result.error
        trace = [...result.trace]
        cacheMiss = result.cacheMiss
        if (result.usage !== undefined) {
          usage = {
            inputTokens: result.usage.inputTokens ?? 0,
            outputTokens: result.usage.outputTokens ?? 0,
            cacheReadTokens: result.usage.cacheReadTokens ?? 0,
            cacheWriteTokens: result.usage.cacheWriteTokens ?? 0,
          }
        }
        if (channel.mode === 'native' && toolAllow.size === 0) { status = 'failed'; error = 'aux review has no allowed tools for this parent; refusing to report completed' }
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught)
        status = reviewController.signal.aborted ? 'aborted' : 'failed'
        ctx.logger.warn('dsh-evolution-review: aux review executor failed: ' + error)
      } finally {
        const finishedAt = Date.now()
        // R1-08: the default aux mode delivered no result notice at all, so
        // `reviewNotice` was dead outside the debug inject mode. One quiet
        // result notice per completed review, gated by the same knob.
        // SYS-G11-SETTINGS: the background completion resolves its own snapshot
        // (it is not inside a turn); reviewNotice alone gates the notice.
        const noticeSettings = readSettings()
        if (noticeSettings.reviewNotice) {
          try {
            deliverMessage(agent, REVIEW_RESULT_SUMMARY + ' finished (' + kind + '): ' + status + '.', REVIEW_RESULT_SUMMARY, noticeSettings)
          } catch (noticeError) {
            ctx.logger.warn('dsh-evolution-review: aux result notice failed: ' + (noticeError instanceof Error ? noticeError.message : String(noticeError)))
          }
        }
        try {
          emitEvolution(ctx, 'evolution/review-completed', {
            version: 1,
            reviewId,
            taskId: reviewId,
            sessionId: String(session.id),
            kind,
            status,
            toolMode: channel.mode,
            ...(() => {
              // The creation header is only the starting preset; a blank-session
              // mode switch is recorded as `agent-preset/selected` and projected.
              const projected = (optionalPort(ctx, 'sessionProjections') as {
                snapshot?(target: unknown, keys?: readonly string[]): { values?: Record<string, unknown> }
              } | undefined)?.snapshot?.(session, ['agentPreset'])?.values?.agentPreset
              const preset = typeof projected === 'string'
                ? projected
                : typeof (session as { header?: { agentPreset?: unknown } }).header?.agentPreset === 'string'
                  ? (session as { header: { agentPreset: string } }).header.agentPreset
                  : undefined
              return preset === undefined ? {} : { preset }
            })(),
            trigger: { reason, toolCalls: signal.toolCalls, userChars: signal.userChars, assistantChars: signal.assistantChars },
            finalText,
            actions,
            requests,
            toolCalls,
            waitCount,
            hitRoundLimit,
            ...(report === undefined ? {} : { report }),
            ...(status === 'partial' && partialReason !== undefined ? { partialReason } : status === 'timeout' ? { partialReason: partialReason ?? 'review-timeout' } : {}),
            ...(usage === undefined ? {} : { usage }),
            ...(trace.length === 0 ? {} : { trace }),
            ...(trace.length === 0 ? {} : { cacheMiss }),
            startedAt,
            finishedAt,
            model: { provider: header.config.provider, model: header.config.model },
            ...(error === undefined ? {} : { error }),
          })
        } catch (emitError) {
          ctx.logger.warn('dsh-evolution-review: aux review-completed emit failed: ' + (emitError instanceof Error ? emitError.message : String(emitError)))
        }
        try {
          const ok = (action: typeof actions[number]): boolean => action.status === 'ok'
          emitEvolution(ctx, 'evolution/plan-applied', {
            sessionId: String(session.id),
            planId: reviewId,
            memoryApplied: actions.filter(action => action.type === 'memory' && ok(action)).length,
            skillApplied: actions.filter(action => action.type === 'skill' && ok(action)).length,
            rejectedOps: actions.filter(action => action.status === 'error').length,
            stagedOps: actions.filter(action => action.status === 'staged').length,
            ...((error ?? partialReason) === undefined ? {} : { executionError: error ?? partialReason }),
          })
        } catch (emitError) {
          ctx.logger.warn('dsh-evolution-review: aux plan-applied emit failed: ' + (emitError instanceof Error ? emitError.message : String(emitError)))
        }
        // ONE teardown: emits the ledger first, then releases channel/child/lease
        // and the kind+admission latch held for the whole background run.
        if (status === 'completed' || status === 'partial') {
          // SYS-G11-DEBT: the settled review consumes its kinds from the ONE book,
          // then writes the mirror through so a crash cannot replay settled work.
          debtBooks.consume(session.id, { memory: kind === 'memory', skill: kind === 'skill' })
          await persistDebtMirror(session.id).catch((debtError: unknown) => {
            ctx.logger.warn('dsh-evolution-review: could not persist the remaining review debt: ' + (debtError instanceof Error ? debtError.message : String(debtError)))
          })
        }

        await teardown()
      }
    })()
    return true
    } catch (setupError) {
      // Setup failures keep the debt latched: the caller retries at the next
      // completed boundary. teardown is the single release path for every
      // resource claimed above it.
      ctx.logger.warn('dsh-evolution-review: aux review start failed: ' + (setupError instanceof Error ? setupError.message : String(setupError)))
      await teardown()
      return false
    }
  }

  ctx.effect(() => () => {
    // T3-09/A37: unload cancels this fiber's long work FIRST — the subagent leg sees an aborted
    // signal, and the write leg stops at its next op boundary instead of landing writes for a
    // plugin instance that no longer exists (the HMR-reload window the author already recorded for
    // the deferred queue, now closed for the run that is actually in flight).
    // V7-16 (0.3.44) hand-listed these clears because the 0.3.38-0.3.42
    // additions were missing from the list. S2-2 clears what registered at its
    // declaration instead: one collection, one registration, and
    // tests/session-state-ownership.spec.ts fails when a new per-session map
    // skips the registry. the keyed reviewStateSerial queue self-removes when drained;
    // this clear only covers locks still pending at unload.
    for (const controller of inFlightControllers) controller.abort()
    inFlightControllers = new Set<AbortController>()
    reviewWriteLocks.dispose()
    ptcToolHost?.dispose()
    sessionState.dispose()
  }, 'dsh-evolution-review.cleanup')
}

/** Completion-channel decision: task finished normally AND the session is proven long. */
export function shouldCompletionReview(reason: { kind?: string } | undefined, sessionToolCalls: number, minToolCalls: number): boolean {
  return reason?.kind === 'completed' && sessionToolCalls >= minToolCalls
}

/** Skill names this session loaded (read-before-write source for the background review).
 * Only the real `skill` tool is a read (E-59e): the platform has no `skill_load`/
 * `skill_search` discovery pair, so that branch was dead. `skill_manage` has no
 * per-skill read action (its `list`/`review` are whole-library), so a specific
 * skill read through it cannot be tracked — see README Known Limitations. */
/**
 * v35 C9: the staging anchor of one accepted plan op, in the shape the library
 * verifies against the bytes it reads under the write's own lock. The `absent`
 * sentinel is the same one the tool's staging attaches for a support file that
 * did not exist when the plan was produced.
 * The staged field rides OUTSIDE the plan schema (the staging channel attaches
 * it to the op payload), so it is read defensively rather than typed on SkillOp.
 * @param op - one accepted plan op.
 * @returns the anchor, or `undefined` when the op carries none.
 */

/**
 * Translate the library's anchor refusal into this channel's staging wording.
 * The library reports WHICH drift it saw (drift / missing / unverifiable); the
 * vocabulary ("this plan was produced", "produce a fresh plan") is the review
 * channel's. A body op whose skill vanished keeps the historical not-found
 * report: the former lock-free check only refused on a DRIFTED body, so a
 * deleted target fell through to the write's own not-found result.
 * @param result - the library's stale result.
 * @param name - the skill the op targets.
 * @param filePath - the support-file path for file ops; omitted for body ops.
 * @returns the refusal to return from the direct path.
 */


/** Map/set size that triggers a dead-session counter sweep (bounded, not a hard cap). */
const COUNTER_SWEEP_THRESHOLD = 128

/**
 * Remove every entry whose session is no longer live (rc.42 audit P1-10):
 * `cumulativeToolCalls` / `cadenceResetWarned` / `auxRunning` are keyed by
 * SessionId with no platform session-end hook to prune against, so they grew
 * unbounded over a long-lived host (the debt book has its own sweep). Works for
 * maps and sets; returns the number of removed entries.
 */
export function sweepDeadSessionEntries<K>(entries: Map<K, unknown> | Set<K>, isAlive: (id: K) => boolean): number {
  let removed = 0
  for (const id of [...entries.keys()]) {
    if (!isAlive(id)) {
      entries.delete(id)
      removed += 1
    }
  }
  return removed
}
