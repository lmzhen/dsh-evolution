/**
 * Public facade of the Agency Runtime used by capability rows. It binds the platform executor
 * (real spawn subagent + child-scoped submit tool) to the TaskCoordinator and exposes a small,
 * stable gateway for the three consumers.
 */
import { EvolutionError, isEvolutionError } from '../shared/error.ts'
import { TaskCoordinator, type TaskCoordinatorOptions } from './coordinator.ts'
import { createPlatformTaskExecutor } from './executor.ts'
import type { EventSubscribe } from './outcome-tool.ts'
import type {
  RunStore, TaskExecutionRequest, TaskExecutorPort, TaskHandle, TaskProposalPort, TaskRun, TaskRunOptions,
  TaskRunOutcome, TaskStartOptions,
} from './types.ts'

export interface AgencyRuntimeOptions {
  /** Platform service lookup (`ctx.get`). */
  readonly get?: (name: string) => unknown
  /** Platform event subscription for `agent/created` (global listener). */
  readonly on?: EventSubscribe | undefined
  /** Optional test/custom executor; when omitted the native platform executor is created. */
  readonly executor?: TaskExecutorPort
  readonly store?: RunStore
  readonly proposals?: TaskProposalPort
  readonly now?: () => number
  readonly newId?: () => string
  readonly timeoutMsOverride?: number
}

export interface AgencyRuntime {
  readonly coordinator: TaskCoordinator
  readonly executor: TaskExecutorPort
  available(): boolean
  start(kind: string, input: unknown, options: TaskStartOptions): Promise<TaskHandle>
  wait(runId: string): Promise<TaskRun>
  cancel(runId: string): Promise<void>
  get(runId: string): TaskRun | null
  list(limit?: number): TaskRun[]
  /** High-level product gateway: start a live-session task, wait for its terminal run, map to outcome. */
  runTask(kind: string, input: unknown, options: TaskRunOptions): Promise<TaskRunOutcome>
  dispose(): void
}

export function createAgencyRuntime(options: AgencyRuntimeOptions = {}): AgencyRuntime {
  const on = options.on
  const platform = options.executor === undefined && options.get !== undefined
    ? createPlatformTaskExecutor(options.get, on)
    : undefined
  const executor: TaskExecutorPort | undefined = options.executor ?? platform
  const coordinatorOptions: TaskCoordinatorOptions = {
    ...(executor === undefined ? {} : { executor }),
    ...(options.store === undefined ? {} : { store: options.store }),
    ...(options.proposals === undefined ? {} : { proposals: options.proposals }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.newId === undefined ? {} : { newId: options.newId }),
    ...(options.timeoutMsOverride === undefined ? {} : { timeoutMsOverride: options.timeoutMsOverride }),
  }
  const coordinator = new TaskCoordinator(coordinatorOptions)

  const runTask = async (kind: string, input: unknown, runOptions: TaskRunOptions): Promise<TaskRunOutcome> => {
    try {
      const handle = await coordinator.start(kind, input, {
        actor: { kind: 'human' }, origin: 'cli', sessionId: runOptions.sessionId,
        ...(runOptions.signal === undefined ? {} : { parentSignal: runOptions.signal }),
      })
      const run = await coordinator.wait(handle.runId)
      if (run.status !== 'completed') {
        return { ok: false, code: run.error?.code ?? 'JOB_FAILED', params: { kind, runId: run.id, ...(run.error?.params ?? {}) } }
      }
      return { ok: true, runId: run.id, result: run.result }
    } catch (error) {
      if (isEvolutionError(error)) return { ok: false, code: error.code, params: error.params }
      return { ok: false, code: 'JOB_UNAVAILABLE', params: { kind, reason: error instanceof Error ? error.message : String(error) } }
    }
  }

  const dispose = (): void => {
    if (platform !== undefined) platform.dispose()
  }

  return {
    coordinator,
    executor: executor ?? createUnavailableExecutor(),
    available: () => coordinator.available(),
    start: (kind, input, startOptions) => coordinator.start(kind, input, startOptions),
    wait: (runId) => coordinator.wait(runId),
    cancel: (runId) => coordinator.cancel(runId),
    get: (runId) => coordinator.get(runId),
    list: (limit) => coordinator.list(limit),
    runTask,
    dispose,
  }
}

function createUnavailableExecutor(): TaskExecutorPort {
  return {
    available: () => false,
    async start(request: TaskExecutionRequest): Promise<never> {
      throw new EvolutionError('JOB_UNAVAILABLE', { kind: request.kind, reason: 'no-executor' })
    },
  }
}
