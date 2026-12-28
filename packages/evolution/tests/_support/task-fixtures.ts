/**
 * Test fixtures for the Agency Runtime: a controllable TaskExecutorPort for coordinator
 * lifecycle tests, and a platform-shaped subagent/event harness that exercises the real
 * child-scoped outcome-tool injection path without importing platform packages.
 */
import type {
  TaskExecutionHandle, TaskExecutionRequest, TaskExecutorPort, TaskKind,
} from '../../src/agency/index.ts'

export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

export interface CapturedExecutorRequest extends TaskExecutionRequest {
  readonly signal: AbortSignal
}
export interface FakeExecutor {
  readonly port: TaskExecutorPort
  readonly requests: CapturedExecutorRequest[]
  readonly settles: Array<ReturnType<typeof deferred<unknown>>>
  readonly cancelled: string[]
  settle(index: number, value: unknown): void
  reject(index: number, error: unknown): void
  setAvailable(value: boolean): void
  failNext(error: unknown): void
}

export function createFakeExecutor(options: { childSessionId?: string; available?: boolean; onRequest?: (request: CapturedExecutorRequest) => void } = {}): FakeExecutor {
  let available = options.available ?? true
  let nextStartError: unknown
  const requests: CapturedExecutorRequest[] = []
  const settles: Array<ReturnType<typeof deferred<unknown>>> = []
  const cancelled: string[] = []
  const port: TaskExecutorPort = {
    available: () => available,
    async start(request: TaskExecutionRequest): Promise<TaskExecutionHandle> {
      if (nextStartError !== undefined) {
        const error = nextStartError
        nextStartError = undefined
        throw error
      }
      const captured = request as CapturedExecutorRequest
      requests.push(captured)
      options.onRequest?.(captured)
      const settle = deferred<unknown>()
      settles.push(settle)
      return {
        ...(options.childSessionId === undefined ? {} : { childSessionId: options.childSessionId }),
        result: settle.promise,
        cancel: (reason?: string) => { cancelled.push(reason ?? '') },
      }
    },
  }
  return {
    port, requests, settles, cancelled,
    settle(index, value) { settles[index]!.resolve(value) },
    reject(index, error) { settles[index]!.reject(error) },
    setAvailable(value) { available = value },
    failNext(error) { nextStartError = error },
  }
}

export function createEventBus(): {
  subscribe(name: string, listener: (payload: unknown) => void, options?: unknown): () => void
  emit(name: string, payload: unknown): void
  listenerCount(name?: string): number
} {
  const listeners = new Map<string, Array<(payload: unknown) => void>>()
  return {
    subscribe(name, listener) {
      const list = listeners.get(name) ?? []
      list.push(listener)
      listeners.set(name, list)
      return () => {
        const current = listeners.get(name)
        if (current === undefined) return
        const at = current.indexOf(listener)
        if (at >= 0) current.splice(at, 1)
      }
    },
    emit(name, payload) {
      for (const listener of [...(listeners.get(name) ?? [])]) listener(payload)
    },
    listenerCount(name) {
      if (name === undefined) return [...listeners.values()].reduce((sum, list) => sum + list.length, 0)
      return listeners.get(name)?.length ?? 0
    },
  }
}

export interface FakeChildTool {
  readonly name?: string
  execute(args: unknown, exec?: unknown): Promise<unknown>
}
export interface FakeChildAgent {
  readonly id: string
  readonly options: Record<string, unknown>
  readonly session: { readonly header: { readonly id: string; readonly origin: string; readonly parentSession: string } }
  readonly ctx: {
    inject(deps: readonly string[], callback: (scope: { tools: { register(tool: FakeChildTool): () => void } }) => void): void
    tools: { restrict(filter: unknown): void }
  }
}
export interface FakeActivation {
  readonly spec: Record<string, unknown>
  readonly childId: string
  readonly child: FakeChildAgent
  readonly tools: FakeChildTool[]
  readonly result: ReturnType<typeof deferred<unknown>>
  readonly disposeCount: () => number
  readonly submitted: unknown[]
  readonly restrictCalls: unknown[]
  readonly concluded: () => number
  resolveCompleted(): void
  resolve(stopReason: string, diagnostic?: string): void
  submit(args: unknown, exec?: { concludeTurn?: () => void }): Promise<unknown>
}

export interface FakeSubmitPlatform {
  readonly agents: { get(id: string): unknown }
  readonly subagents: { startActivation(spec: Record<string, unknown>): Promise<Record<string, unknown>> }
  readonly activations: FakeActivation[]
  readonly parent: { id: string }
  readonly disposed: number[]
}

/**
 * Platform-shaped fake: startActivation creates a child whose AgentOptions carry the runtime's
 * token, emits `agent/created` so the real OutcomeInjector registers the child-scoped tool, then
 * waits for the test (or autoSubmit) to call that tool and complete the native turn.
 */
export function createFakeSubmitPlatform(options: {
  readonly parentId: string
  readonly emit: (name: string, payload: unknown) => void
  readonly autoSubmit?: (spec: Record<string, unknown>, tools: FakeChildTool[]) => unknown | Promise<unknown>
  readonly childId?: string
  readonly origin?: string
  readonly restrictThrows?: boolean
}): FakeSubmitPlatform {
  const parent = { id: options.parentId }
  const activations: FakeActivation[] = []
  const disposed: number[] = []
  const agents = {
    get(id: string): unknown {
      return id === options.parentId ? parent : undefined
    },
  }
  const subagents = {
    async startActivation(spec: Record<string, unknown>): Promise<Record<string, unknown>> {
      const index = activations.length
      const childId = options.childId ?? `child-${index + 1}`
      const tools: FakeChildTool[] = []
      const restrictCalls: unknown[] = []
      const child: FakeChildAgent = {
        id: childId,
        options: { ...(spec.agentOptions as Record<string, unknown> | undefined ?? {}) },
        session: { header: { id: childId, origin: options.origin ?? 'subagent', parentSession: options.parentId } },
        ctx: {
          inject(deps, callback) {
            if (deps.includes('tools')) {
              callback({
                tools: {
                  register(tool) { tools.push(tool); return () => { const at = tools.indexOf(tool); if (at >= 0) tools.splice(at, 1) } },
                },
              })
            }
          },
          tools: { restrict(filter: unknown) { if (options.restrictThrows) throw new Error('restrict unavailable'); restrictCalls.push(filter) } },
        },
      }
      const result = deferred<unknown>()
      let disposeCount = 0
      const submitted: unknown[] = []
      let concluded = 0
      let activation!: FakeActivation
      const complete = (stopReason: string, diagnostic?: string): void => {
        result.resolve({ stopReason, output: [{ type: 'text', text: 'summary' }], ...(diagnostic === undefined ? {} : { diagnostic }) })
      }
      activation = {
        spec, childId, child, tools, result, submitted, restrictCalls,
        disposeCount: () => disposeCount,
        concluded: () => concluded,
        resolveCompleted: () => complete('completed'),
        resolve: (stopReason, diagnostic) => complete(stopReason, diagnostic),
        async submit(args, exec) {
          submitted.push(args)
          const tool = tools.find((candidate) => candidate.name === 'evolution_job_submit')
          if (tool === undefined) throw new Error('evolution_job_submit tool is not registered on the child')
          return await tool.execute(args, exec ?? { concludeTurn: () => { concluded += 1 } })
        },
      }
      activations.push(activation)
      options.emit('agent/created', { agent: child })
      if (options.autoSubmit !== undefined) {
        void Promise.resolve().then(async () => {
          const output = await options.autoSubmit!(spec, tools)
          const tool = tools.find((candidate) => candidate.name === 'evolution_job_submit')
          if (tool === undefined) throw new Error('evolution_job_submit tool is not registered on the child')
          await tool.execute(output, { concludeTurn: () => { concluded += 1 } })
          complete('completed')
        }).catch((error) => { result.reject(error) })
      }
      return {
        childId,
        result: result.promise,
        dispose: async () => { disposeCount += 1; disposed.push(index) },
      }
    },
  }
  return { agents, subagents, activations, parent, disposed }
}

export function reviewOutput(summary = 'review summary'): { summary: string; findings: Array<{ skillId: string; severity: 'warn'; message: string }> } {
  return { summary, findings: [{ skillId: 'alpha', severity: 'warn', message: 'check alpha' }] }
}

export function curatorOutput(summary = 'nomination summary'): { summary: string; nominations: Array<{ skillId: string; reason: string; action: 'archive' }> } {
  return { summary, nominations: [{ skillId: 'alpha', reason: 'stale', action: 'archive' }] }
}

export function mergeOutput(target = 'target', content = '# merged'): { target: string; content: string; sources: string[] } {
  return { target, content, sources: ['a', 'b'] }
}

export function outputForKind(kind: TaskKind | string, input: Record<string, unknown>): unknown {
  if (kind === 'review.deep') {
    const ids = Array.isArray(input.skillIds) ? input.skillIds as string[] : []
    return { summary: 'deep review summary', findings: ids.map((skillId) => ({ skillId, severity: 'warn', message: `check ${skillId}` })) }
  }
  if (kind === 'curator.nominate') {
    const ids = Array.isArray(input.skillIds) ? input.skillIds as string[] : []
    return { summary: 'nomination summary', nominations: ids.map((skillId) => ({ skillId, reason: 'stale', action: 'archive' })) }
  }
  if (kind === 'merge.author') {
    const sources = Array.isArray(input.sources) ? input.sources as string[] : []
    return { target: String(input.target ?? 'target'), content: '# merged\n\nMerged body.\n', sources }
  }
  return null
}
