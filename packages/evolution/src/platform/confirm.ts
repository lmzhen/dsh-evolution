/**
 * Platform confirmation port: `ctx.userQuestions.ask` → `ConfirmPort` (28 §5.5; 16b DCR-007).
 *
 * The domain's `resolveConfirm` decides WHETHER to ask (`auto`/`policy=never`/not foreground
 * skip; foreground create and bare archive ask) and turns the returned outcome into
 * `confirmed`/`declined`/`timeout`/`unavailable`; this platform adapter is the real prompt:
 * it builds the question from `{action, skillId, reason}`, routes it through the platform
 * `userQuestions.ask` service for the exact live root agent of the calling tool, and maps the
 * platform's answers/errors without ever inventing consent.
 *
 * Outcome mapping (native DSH 0.3.0-rc.4 `userQuestions.ask` semantics, 28 §5.5):
 * - answer selects the confirm label → `confirmed`; any other answer → `declined`;
 * - `ASK_ABORTED` / `ASK_CANCELLED` (platform dismissals) → `declined`;
 * - `timeout` mode: pass `timeoutMs` to the platform; the Host owns the deadline and rejects with
 *   `ASK_TIMED_OUT` → `timeout`. The platform's own question card shows the native auto-reject
 *   countdown (and holds it on pointer/focus/key input) — the plugin keeps no timer of its own;
 * - `CALLER_NOT_LIVE` → retry once with the live root agent from the agent registry; no live
 *   root → `unavailable`;
 * - no `userQuestions` service / `NO_PROVIDER` / `DELEGATED_CALLER` / `PROVIDER_ERROR` /
 *   `BAD_TIMEOUT` / any other failure → `unavailable` (the domain proceeds and reports
 *   `CONFIRM_UNAVAILABLE`; never a fake yes).
 *
 * The calling tool supplies its live agent/session/signal through `runWithConfirmCall`
 * (AsyncLocalStorage) around the service call: `ConfirmPort.ask` carries only the domain
 * request, so the call context is ambient, per call, and not captured at row apply time.
 * `userQuestions` and `agents` are resolved through accessors per ask (late provide/HMR safe).
 *
 * Layering: platform may not import `domain`; the types below are structural copies of
 * `domain/policy/confirm.ts` (and the 0.3.0-rc.4 `userQuestions.ask` request/answer shape), so
 * the port is assignable to the domain `ConfirmPort` at the rows seam.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

/* ---------------- domain-compatible confirm vocabulary (structural) ---------------- */

export type ConfirmAction = 'create' | 'archive'
export type ConfirmMode = 'auto' | 'ask' | 'timeout'
export type ConfirmOutcome = 'confirmed' | 'declined' | 'timeout' | 'unavailable'

/** Structural copy of `domain/policy/confirm.ts` `ConfirmRequest`. */
export interface ConfirmRequest {
  action: ConfirmAction
  skillId: string
  reason?: string
  timeoutSeconds?: number
  mode: 'ask' | 'timeout'
  signal?: AbortSignal
}

/** Structural copy of `domain/policy/confirm.ts` `ConfirmPort`. */
export interface ConfirmPort {
  ask(req: ConfirmRequest): Promise<ConfirmOutcome>
}

/* ---------------- 0.3.0-rc.4 `userQuestions.ask` structural contract ---------------- */

/** One question item (`AskUserQuestionItem` subset the prompt uses). */
export interface AskQuestionItem {
  id: string
  question: string
  detail?: string
  header?: string
  options?: Array<{ label: string }>
}

/** One structured answer item (`AskUserQuestionAnswerItem` subset). */
export interface AskAnswerItem {
  readonly id: string
  readonly selected: readonly string[]
}

/** 0.3.0-rc.4 `UserQuestionService.ask` subset (the live answerer waterfall). */
export interface UserQuestionsPort {
  ask(request: {
    questions: AskQuestionItem[]
    agent?: unknown
    signal?: AbortSignal
    /** Host-enforced blocking deadline; omitted waits until the human answers or the signal aborts. */
    timeoutMs?: number
  }): Promise<{ readonly answers: readonly AskAnswerItem[] }>
}

/* ---------------- call context (ambient, per tool call) ---------------- */

/** Live calling context of one tool entry; `runWithConfirmCall` binds it for the ask. */
export interface ConfirmCallContext {
  /** Exact calling agent object (passed to `userQuestions.ask`; non-live → CALLER_NOT_LIVE). */
  readonly agent?: unknown
  /** Session id used to resolve the live root agent after CALLER_NOT_LIVE. */
  readonly sessionId?: string
  /** The tool call's cancellation signal (forwarded to the prompt). */
  readonly signal?: AbortSignal
}

const CALL_CONTEXT = new AsyncLocalStorage<ConfirmCallContext>()

/**
 * Run `run` with the calling tool's live context bound for any `ConfirmPort.ask` it reaches.
 * @param call - calling agent/session/cancellation (extra fields are ignored).
 * @param run - tool execution body.
 * @returns the body's result.
 */
export function runWithConfirmCall<T>(call: ConfirmCallContext, run: () => Promise<T>): Promise<T> {
  return CALL_CONTEXT.run(call, run)
}

/** Current ambient call context (diagnostics/tests); undefined outside a tool call. */
export function currentConfirmCall(): ConfirmCallContext | undefined {
  return CALL_CONTEXT.getStore()
}

/* ---------------- question copy / text ---------------- */

/** User-facing labels for the confirmation prompt (defaults preserve the old zh wording; 8-locale copy is G4). */
interface ConfirmCopy {
  readonly header: string
  readonly confirmCreate: string
  readonly confirmDelete: string
  readonly cancel: string
}

const DEFAULT_CONFIRM_COPY: ConfirmCopy = {
  header: '确认',
  confirmCreate: '创建',
  confirmDelete: '删除',
  cancel: '取消',
}

/** Stable question id echoed in the answer (old `CONFIRM_QUESTION_ID`). */
export const CONFIRM_QUESTION_ID = 'confirm-write'

/**
 * Build the one-line confirmation question (old consequence sentence + target name).
 * `reason` from the domain is the same action phrase; when it adds detail it rides as
 * `detail` (kept out of option labels), never duplicated in the question.
 * @param request - the domain confirm request.
 * @returns question text and optional extra detail line.
 */
export function confirmQuestion(request: Pick<ConfirmRequest, 'action' | 'skillId' | 'reason'>): { question: string; detail?: string } {
  const base = request.action === 'archive' ? `归档（删除）技能「${request.skillId}」` : `创建技能「${request.skillId}」`
  const consequence = request.action === 'archive' ? '它会被归档到 .archive 并离开目录。' : '会在技能库里新建一个技能目录。'
  const reason = typeof request.reason === 'string' ? request.reason.trim() : ''
  const detail = reason !== '' && reason !== base ? reason : undefined
  return { question: `${base}？${consequence}`, ...(detail === undefined ? {} : { detail }) }
}

/* ---------------- error classification ---------------- */

const DEFAULT_TIMEOUT_SECONDS = 120
const MAX_TIMER_MS = 2_147_483_647
/** Platform dismissal codes: the human did not say yes (never consent). */
const DISMISSED_CODES: ReadonlySet<string> = new Set(['ASK_ABORTED', 'ASK_CANCELLED'])

function errorCode(error: unknown): string | undefined {
  try {
    const code = (error as { code?: unknown } | null | undefined)?.code
    return typeof code === 'string' ? code : undefined
  } catch {
    return undefined
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Timeout mode asks the Host to enforce the deadline; normal asks wait indefinitely for the human. */
function timeoutMsOf(request: Pick<ConfirmRequest, 'mode' | 'timeoutSeconds'>): number | undefined {
  if (request.mode !== 'timeout') return undefined
  const seconds = typeof request.timeoutSeconds === 'number' && Number.isFinite(request.timeoutSeconds)
    ? Math.max(1, Math.floor(request.timeoutSeconds))
    : DEFAULT_TIMEOUT_SECONDS
  return Math.min(MAX_TIMER_MS, seconds * 1000)
}

/** Did the operator select the confirm label? Any other/missing answer is not consent. */
function selectedOutcome(answer: { readonly answers?: readonly AskAnswerItem[] } | undefined, confirmLabel: string): ConfirmOutcome {
  const answers = Array.isArray(answer?.answers) ? answer.answers : []
  const selected = answers.find((entry) => entry?.id === CONFIRM_QUESTION_ID)?.selected
  return Array.isArray(selected) && selected.includes(confirmLabel) ? 'confirmed' : 'declined'
}

type Attempt =
  | { readonly kind: 'outcome'; readonly outcome: ConfirmOutcome }
  | { readonly kind: 'caller-not-live' }
  | { readonly kind: 'unavailable'; readonly reason: string }

function classifyFailure(error: unknown, timeoutRequested: boolean): Attempt {
  const code = errorCode(error)
  if (code === 'CALLER_NOT_LIVE') return { kind: 'caller-not-live' }
  if (code === 'NO_PROVIDER' || code === 'DELEGATED_CALLER' || code === 'PROVIDER_ERROR' || code === 'BAD_TIMEOUT') {
    return { kind: 'unavailable', reason: code }
  }
  if (code === 'ASK_TIMED_OUT') return { kind: 'outcome', outcome: timeoutRequested ? 'timeout' : 'declined' }
  if (code !== undefined && DISMISSED_CODES.has(code)) return { kind: 'outcome', outcome: 'declined' }
  return { kind: 'unavailable', reason: code ?? reasonOf(error) }
}

/* ---------------- the adapter ---------------- */

/** Optional capabilities the adapter reads per ask; every one is soft (headless hosts proceed). */
export interface PlatformConfirmDeps {
  /** Accessor for the platform `userQuestions` service (resolved per ask; late provide safe). */
  readonly userQuestions?: () => UserQuestionsPort | undefined
  /** Accessor for the platform agent registry: `get(sessionId)` → live root agent. */
  readonly liveAgent?: (sessionId: string) => unknown
  /** Diagnostics sink subset (warn-once condition is recorded here). */
  readonly diagnostics?: { record(area: string, event: { code: string; detail?: string }): void }
}

function sessionIdOfAgent(agent: unknown): string | undefined {
  const candidate = agent as { session?: { id?: unknown }; id?: unknown } | undefined
  if (typeof candidate?.session?.id === 'string' && candidate.session.id !== '') return candidate.session.id
  if (typeof candidate?.id === 'string' && candidate.id !== '') return candidate.id
  return undefined
}

/** One ad-hoc prompt attempt through native `userQuestions.ask`; the Host owns any timeout. */
async function attemptAsk(
  service: UserQuestionsPort,
  questions: AskQuestionItem[],
  confirmLabel: string,
  agent: unknown,
  call: ConfirmCallContext,
  timeoutMs: number | undefined,
): Promise<Attempt> {
  try {
    const answer = await service.ask({
      questions,
      ...(agent === undefined ? {} : { agent }),
      ...(call.signal === undefined ? {} : { signal: call.signal }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    })
    return { kind: 'outcome', outcome: selectedOutcome(answer, confirmLabel) }
  } catch (error) {
    return classifyFailure(error, timeoutMs !== undefined)
  }
}

/** Ask the live root agent for one confirmation and classify the attempt; never invents consent. */
async function askConfirm(
  deps: PlatformConfirmDeps,
  copy: ConfirmCopy,
  warnOnce: (reason: string) => void,
  request: ConfirmRequest,
): Promise<ConfirmOutcome> {
  const finish = (result: Attempt): ConfirmOutcome => {
    if (result.kind === 'outcome') return result.outcome
    warnOnce(result.kind === 'caller-not-live' ? 'caller-not-live' : result.reason)
    return 'unavailable'
  }
  try {
    const service = deps.userQuestions?.()
    if (service === undefined || typeof service.ask !== 'function') {
      warnOnce('no-user-questions-service')
      return 'unavailable'
    }
    const call = currentConfirmCall() ?? {}
    const confirmLabel = request.action === 'archive' ? copy.confirmDelete : copy.confirmCreate
    const text = confirmQuestion(request)
    const questions: AskQuestionItem[] = [{
      id: CONFIRM_QUESTION_ID,
      header: copy.header,
      question: text.question,
      ...(text.detail === undefined ? {} : { detail: text.detail }),
      options: [{ label: confirmLabel }, { label: copy.cancel }],
    }]
    const timeoutMs = timeoutMsOf(request)
    const declared = call.agent
    if (declared !== undefined) {
      const first = await attemptAsk(service, questions, confirmLabel, declared, call, timeoutMs)
      if (first.kind !== 'caller-not-live') return finish(first)
    }
    const sessionId = call.sessionId ?? sessionIdOfAgent(declared)
    const live = sessionId === undefined ? undefined : deps.liveAgent?.(sessionId)
    if (live === undefined) {
      warnOnce('no-live-root-agent')
      return 'unavailable'
    }
    return finish(await attemptAsk(service, questions, confirmLabel, live, call, timeoutMs))
  } catch (error) {
    warnOnce(reasonOf(error))
    return 'unavailable'
  }
}

/**
 * Create the real `ConfirmPort` over 0.3.0-rc.4 `userQuestions.ask` (host-owned blocking timeout).
 * @param deps - optional capability accessors; a headless deployment (no accessors) always
 *   answers `unavailable` (the domain then proceeds with `CONFIRM_UNAVAILABLE`).
 * @returns a port assignable to the domain `ConfirmPort`.
 */
export function createPlatformConfirmPort(deps: PlatformConfirmDeps = {}): ConfirmPort {
  const copy: ConfirmCopy = DEFAULT_CONFIRM_COPY
  let warned = false
  const warnOnce = (reason: string): void => {
    if (warned) return
    warned = true
    try {
      deps.diagnostics?.record('confirm', { code: 'confirm.unavailable', detail: reason })
    } catch {
      // Diagnostics must never affect the write path.
    }
  }
  return { ask: (request) => askConfirm(deps, copy, warnOnce, request) }
}
