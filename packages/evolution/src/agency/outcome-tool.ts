/**
 * Child-scoped outcome protocol: the task agent returns its result by calling
 * `evolution_job_submit` with the task's outcome schema. The tool exists only in that child's
 * agent scope, is registered before the first model assembly through the native `agent/created`
 * lifecycle, and never touches the parent/main agent's tool surface.
 */
import { describeOutcomeError, TASK_OUTPUT_INVALID } from './outcome.ts'
import { TASK_SUBMIT_TOOL } from './definitions.ts'
import { isEvolutionError } from '../shared/error.ts'
import { LIMITS } from '../shared/limits.ts'
import type { TaskDefinition, TaskExecutionRequest } from './types.ts'

export const JOB_TOKEN_OPTION = 'evolutionJobToken' as const
/** Shell/terminal tools are not needed by read-only task children and can stall the host under the 0.4 sandbox. */
export const TASK_CHILD_DENIED_TOOLS = ['pwsh', 'bash', 'terminal'] as const

export interface AgentCreatedPayloadLike {
  readonly agent?: AgentLike | undefined
}
export interface AgentLike {
  readonly id?: unknown
  readonly options?: Record<string, unknown> | undefined
  readonly session?: { readonly header?: { readonly id?: unknown; readonly origin?: unknown } } | undefined
  readonly ctx?: ToolScopeHostLike | undefined
}
export interface ToolScopeHostLike {
  readonly inject?: (deps: readonly string[], callback: (scope: ToolScopeLike) => void) => unknown
  readonly tools?: { readonly restrict?: (filter: { readonly deny: readonly string[] }) => unknown } | undefined
}
export interface ToolScopeLike {
  readonly tools?: { readonly register?: (tool: unknown) => unknown } | undefined
}
export interface OutcomeToolExecLike {
  readonly concludeTurn?: () => void
}

export type EventListener = (payload: unknown) => void
export type EventSubscribe = (name: string, listener: EventListener, options?: { readonly global?: boolean }) => unknown

export interface OutcomeState {
  readonly request: TaskExecutionRequest
  readonly definition: TaskDefinition
  submission?: unknown
  submitted: boolean
  toolRegistered: boolean
  childSessionId?: string
  error?: unknown
}

const SUBMIT_OUTPUT_SCHEMA = {
  type: 'object',
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
  additionalProperties: false,
} as const

function resultBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? 'null').byteLength
}

/** Build the child-scoped submit tool bound to one pending task execution. */
export function createOutcomeTool(state: OutcomeState): Record<string, unknown> {
  return {
    name: TASK_SUBMIT_TOOL,
    description: 'Submit the final result of this Evolution task. The arguments must match this tool schema; validation errors can be corrected and resubmitted. Only the first valid submission is accepted.',
    host: 'independent',
    parameters: state.definition.outputSchema,
    output: {
      schema: SUBMIT_OUTPUT_SCHEMA,
      render: (_args: unknown, value: { ok?: boolean }) => [{
        type: 'text',
        text: value?.ok === true ? 'Result accepted. Stop using tools and finish with a brief plain-text summary.' : 'Result not accepted.',
      }],
    },
    isConcurrencySafe: () => false,
    async execute(rawArgs: unknown, exec?: OutcomeToolExecLike): Promise<{ ok: boolean }> {
      if (state.submitted) {
        throw new Error(`${TASK_OUTPUT_INVALID}: result was already submitted and accepted; do not call ${TASK_SUBMIT_TOOL} again. Finish with a brief plain-text summary.`)
      }
      try {
        state.definition.validateOutput(rawArgs, state.request.input)
        const bytes = resultBytes(rawArgs)
        if (bytes > LIMITS.maxRunResultBytes) {
          throw new Error(`${TASK_OUTPUT_INVALID}: result — max-run-result-bytes (bytes ${bytes}, limit ${LIMITS.maxRunResultBytes}). Shorten the result and call ${TASK_SUBMIT_TOOL} again.`)
        }
      } catch (error) {
        if (isEvolutionError(error)) throw new Error(describeOutcomeError(error))
        throw error
      }
      state.submission = rawArgs
      state.submitted = true
      try { exec?.concludeTurn?.() } catch { /* the turn still ends only via the native loop; completion is checked below */ }
      return { ok: true }
    },
  }
}

/**
 * Owns the `agent/created` subscription and maps each task token to its pending child scope.
 * One injector can serve many rows; each task carries a unique internal token in AgentOptions.
 */
export class OutcomeInjector {
  readonly #pending = new Map<string, OutcomeState>()
  #dispose: (() => void) | undefined
  #listenError: unknown

  constructor(subscribe: EventSubscribe | undefined) {
    if (subscribe !== undefined) {
      try {
        const disposer = subscribe('agent/created', (payload) => { this.#onAgentCreated(payload) }, { global: true })
        if (typeof disposer === 'function') this.#dispose = disposer as () => void
      } catch (error) {
        this.#listenError = error
      }
    }
  }

  /** Register a pending execution before activation; the token is carried in AgentOptions. */
  expect(request: TaskExecutionRequest, definition: TaskDefinition): OutcomeState {
    const state: OutcomeState = { request, definition, submitted: false, toolRegistered: false }
    this.#pending.set(request.token, state)
    return state
  }

  stateOf(token: string): OutcomeState | undefined {
    return this.#pending.get(token)
  }

  /** Forget a pending execution once the run settled (or activation failed before the child existed). */
  release(token: string): void {
    this.#pending.delete(token)
  }

  listenError(): unknown {
    return this.#listenError
  }

  dispose(): void {
    try { this.#dispose?.() } catch { /* best-effort teardown */ }
    this.#dispose = undefined
    this.#pending.clear()
  }

  #onAgentCreated(payload: unknown): void {
    const agent = (payload as AgentCreatedPayloadLike | undefined)?.agent
    if (agent === undefined || agent === null || typeof agent !== 'object') return
    const token = agent.options?.[JOB_TOKEN_OPTION]
    if (typeof token !== 'string') return
    const state = this.#pending.get(token)
    if (state === undefined) return
    if (agent.session?.header?.origin !== 'subagent') {
      state.error = new Error(`agent ${String(agent.id ?? '?')} is not a subagent`)
      return
    }
    const ctx = agent.ctx
    if (ctx === undefined || typeof ctx.inject !== 'function') {
      state.error = new Error('subagent scope does not expose tools.inject')
      return
    }
    try {
      const childId = typeof agent.id === 'string' ? agent.id : undefined
      ctx.inject(['tools'], (scope) => {
        const tools = scope?.tools
        if (tools === undefined || typeof tools.register !== 'function') {
          state.error = new Error('subagent scope has no tools registry')
          return
        }
        tools.register(createOutcomeTool(state))
        state.toolRegistered = true
        if (childId !== undefined) state.childSessionId = childId
      })
      if (state.error !== undefined) return
      // Defence in depth: the task only needs skill/file reads + the submit tool. Denying shell/terminal tools in the
      // child scope prevents the observed 0.4 pwsh/sandbox stall when a model ignores the prompt and explores the host.
      // This is fail-closed: a task child without a working scoped restriction is not started (all three tasks can
      // deliver through the submit tool without a shell, so the capability loss is intentional and bounded).
      if (typeof ctx.tools?.restrict !== 'function') {
        state.error = new Error('subagent scope does not expose tools.restrict for task shell hardening')
        return
      }
      try {
        ctx.tools.restrict({ deny: TASK_CHILD_DENIED_TOOLS })
      } catch (error) {
        state.error = error
      }
    } catch (error) {
      state.error = error
    }
  }
}
