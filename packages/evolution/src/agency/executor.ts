/**
 * Native subagent task executor.
 *
 * Uses the platform's real spawn subagent on the independent `standard` preset (so a PTC/chat parent
 * cannot drag the child into its run_code/restricted tool surface, while the child still gets the
 * platform persona, system prompt, tools, compaction, route/cwd, evidence accounting and catalog),
 * attaches one internal AgentOptions token, and lets the OutcomeInjector add the child-scoped
 * submit tool. The platform structured-output protocol is not used: completion requires a native
 * `completed` stop reason plus a validated submitted outcome.
 */
import { EvolutionError } from '../shared/error.ts'
import { getTaskDefinition } from './definitions.ts'
import { JOB_TOKEN_OPTION, OutcomeInjector, type EventSubscribe } from './outcome-tool.ts'
import type { TaskExecutionHandle, TaskExecutionRequest, TaskExecutorPort } from './types.ts'

/** Task children run on the independent platform `standard` preset (spawn supports `agentPreset`). */
export const TASK_CHILD_PRESET = 'standard' as const

interface AgentCreatedHostLike {
  readonly get?: (id: string) => unknown
}
interface SubagentsHostLike {
  readonly startActivation?: (spec: Record<string, unknown>) => Promise<Record<string, unknown>>
}
interface ActivationLike {
  readonly childId?: unknown
  readonly result?: unknown
  readonly dispose?: unknown
}

export interface PlatformTaskExecutor extends TaskExecutorPort {
  readonly injector: OutcomeInjector
  dispose(): void
}

function lookup(get: (name: string) => unknown, name: string): Record<string, unknown> | undefined {
  try {
    const value = get(name)
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
  } catch { return undefined }
}

export function createPlatformTaskExecutor(get: (name: string) => unknown, subscribe: EventSubscribe | undefined): PlatformTaskExecutor {
  const injector = new OutcomeInjector(subscribe)
  const current = (): { agents: AgentCreatedHostLike & { get: (id: string) => unknown }; subagents: SubagentsHostLike & { startActivation: (spec: Record<string, unknown>) => Promise<Record<string, unknown>> } } | undefined => {
    const agents = lookup(get, 'agents') as (AgentCreatedHostLike & { get?: unknown }) | undefined
    const subagents = lookup(get, 'subagents') as SubagentsHostLike | undefined
    return typeof agents?.get === 'function' && typeof subagents?.startActivation === 'function'
      ? { agents: agents as AgentCreatedHostLike & { get: (id: string) => unknown }, subagents: subagents as SubagentsHostLike & { startActivation: (spec: Record<string, unknown>) => Promise<Record<string, unknown>> } }
      : undefined
  }
  return {
    available: () => current() !== undefined,
    injector,
    dispose: () => injector.dispose(),
    async start(request: TaskExecutionRequest): Promise<TaskExecutionHandle> {
      const live = current()
      if (live === undefined) throw new EvolutionError('JOB_UNAVAILABLE', { kind: request.kind, reason: 'no-subagent' })
      const parent = live.agents.get(request.sessionId)
      if (parent === undefined || parent === null) throw new EvolutionError('JOB_UNAVAILABLE', { kind: request.kind, reason: 'no-live-session', sessionId: request.sessionId })
      const listenError = injector.listenError()
      if (listenError !== undefined || subscribe === undefined) {
        throw new EvolutionError('JOB_UNAVAILABLE', { kind: request.kind, reason: 'submit-tool-unavailable', detail: listenError instanceof Error ? listenError.message : 'agent/created subscription is unavailable' })
      }
      const definition = getTaskDefinition(request.kind)
      const state = injector.expect(request, definition)
      let activation: ActivationLike
      try {
        activation = await live.subagents.startActivation({
          provider: 'spawn',
          agentPreset: TASK_CHILD_PRESET,
          parent,
          prompt: [{ type: 'text', text: request.prompt }],
          agentOptions: { [JOB_TOKEN_OPTION]: request.token },
          signal: request.signal,
          delivery: 'caller',
          label: request.kind,
        }) as ActivationLike
      } catch (error) {
        injector.release(request.token)
        throw error
      }
      const dispose = typeof activation.dispose === 'function'
        ? async (): Promise<void> => { await (activation.dispose as () => Promise<void>).call(activation) }
        : undefined
      if (state.error !== undefined || !state.toolRegistered) {
        injector.release(request.token)
        try { await dispose?.() } catch { /* startup failure: keep the original cause */ }
        const detail = state.error instanceof Error ? state.error.message : state.error !== undefined ? String(state.error) : 'outcome submit tool was not registered before the first model step'
        throw new EvolutionError('JOB_UNAVAILABLE', { kind: request.kind, reason: 'submit-tool-unavailable', detail })
      }
      const childSessionId = typeof activation.childId === 'string'
        ? activation.childId
        : state.childSessionId
      const result = (async (): Promise<unknown> => {
        try {
          const raw = await Promise.resolve(activation.result as Promise<Record<string, unknown> | undefined>)
          if (raw?.stopReason !== 'completed') {
            const detail = typeof raw?.diagnostic === 'string' && raw.diagnostic !== '' ? `: ${raw.diagnostic}` : ''
            throw new Error(`subagent stopped without completing (${String(raw?.stopReason ?? 'missing stopReason')})${detail}`)
          }
          if (!state.submitted || state.submission === undefined) {
            throw new Error('subagent finished without submitting a task result via evolution_job_submit')
          }
          return state.submission
        } finally {
          injector.release(request.token)
        }
      })()
      // Detached observers (stored run rows / cancellation) must never surface an unhandled rejection.
      result.catch(() => undefined)
      return {
        ...(childSessionId === undefined ? {} : { childSessionId }),
        result,
        ...(dispose === undefined ? {} : { cancel: async (_reason?: string): Promise<void> => { await dispose() } }),
      }
    },
  }
}
