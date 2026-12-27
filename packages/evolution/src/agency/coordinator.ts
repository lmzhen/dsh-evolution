/**
 * TaskCoordinator — owns the live lifecycle of explicitly started model tasks.
 *
 * Product-visible semantics are frozen to the 0.79 run contract: durable run rows and
 * statuses, live-session requirement, per-kind concurrency, 120s deadline + lease heartbeat,
 * parent/parent-signal cancellation, child-session binding/fencing, orphan recovery and the
 * exact error codes. Execution itself is delegated to an injected TaskExecutorPort; this class
 * contains no platform/subagent knowledge and no LLM/tool logic.
 */
import { EvolutionError } from '../shared/error.ts'
import { LIMITS } from '../shared/limits.ts'
import { getTaskDefinition } from './definitions.ts'
import { toMergeProposalDraft } from './outcome.ts'
import { registerTaskChild, unregisterTaskChild } from './child-fence.ts'
import { MemoryRunLedger } from './run-ledger.ts'
import type {
  ProposalDraft, RunError, RunStore, TaskDefinition, TaskExecutorPort, TaskHandle, TaskProposalPort,
  TaskRun, TaskStartOptions,
} from './types.ts'

export interface TaskCoordinatorOptions {
  readonly executor?: TaskExecutorPort
  readonly store?: RunStore
  readonly proposals?: TaskProposalPort
  readonly now?: () => number
  readonly newId?: () => string
  readonly timeoutMsOverride?: number
}

interface ActiveTask {
  readonly controller: AbortController
  readonly run: TaskRun
  handle?: { childSessionId?: string; result: Promise<unknown>; cancel?(reason?: string): Promise<void> | void }
  childSessionId?: string
  timer?: ReturnType<typeof setTimeout>
  leaseTimer?: ReturnType<typeof setInterval>
  removeParentAbort?: () => void
  cancelReason?: 'cancelled' | 'timeout' | 'parent-aborted'
  readonly done: Promise<TaskRun>
  readonly resolve: (run: TaskRun) => void
}

/** Live runs are shared by every coordinator over the same run store: rows share the Vault ledger. */
const ACTIVE_BY_STORE = new WeakMap<RunStore, Map<string, ActiveTask>>()
function activeOf(store: RunStore): Map<string, ActiveTask> {
  let active = ACTIVE_BY_STORE.get(store)
  if (active === undefined) { active = new Map(); ACTIVE_BY_STORE.set(store, active) }
  return active
}

function isRunError(error: unknown): error is { code: string; params?: Record<string, unknown> } {
  return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
}

export class TaskCoordinator {
  readonly executor: TaskExecutorPort | undefined
  readonly store: RunStore
  readonly proposals: TaskProposalPort | undefined
  readonly #now: () => number
  readonly #newId: () => string
  readonly #timeoutOverride: number | undefined
  readonly #active: Map<string, ActiveTask>

  constructor(options: TaskCoordinatorOptions = {}) {
    this.executor = options.executor
    this.store = options.store ?? new MemoryRunLedger()
    this.#active = activeOf(this.store)
    this.proposals = options.proposals
    this.#now = options.now ?? (() => Date.now())
    this.#newId = options.newId ?? (() => `run_${globalThis.crypto?.randomUUID?.().replaceAll('-', '').slice(0, 16) ?? Math.random().toString(36).slice(2, 18)}`)
    this.#timeoutOverride = options.timeoutMsOverride
  }

  available(): boolean {
    if (this.executor === undefined) return false
    return this.executor.available()
  }

  get(runId: string): TaskRun | null { return this.store.get(runId) }
  list(limit?: number): TaskRun[] { return this.store.list(limit) }

  isChildOfRunningRun(childSessionId: string): boolean {
    this.#recoverAllOrphans()
    return this.store.findRunningByChildSession(childSessionId) !== null
  }

  runForChildSession(childSessionId: string): TaskRun | null {
    this.#recoverAllOrphans()
    return this.store.findRunningByChildSession(childSessionId)
  }

  #recoverAllOrphans(): void {
    const now = this.#now()
    for (const run of this.store.list(1_000_000)) {
      if (run.status === 'running' && !this.#active.has(run.id) && run.timeoutAt <= now) this.#recoverOrphan(run.id)
    }
  }

  #recoverOrphan(runId: string): TaskRun | null {
    const run = this.store.get(runId)
    if (run === null || run.status !== 'running' || this.#active.has(runId)) return run
    // A row without a live owner is abandoned only once its lease expired; a live peer's heartbeat keeps timeoutAt ahead.
    if (run.timeoutAt > this.#now()) return run
    if (run.childSessionId !== undefined) unregisterTaskChild(run.childSessionId)
    this.store.update(runId, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_INTERRUPTED', params: { kind: run.kind, reason: 'orphan-running' } } })
    return this.store.get(runId)
  }

  #running(runId: string): boolean | undefined {
    try {
      const run = this.store.get(runId)
      return run === null ? false : run.status === 'running'
    } catch { return undefined }
  }

  #peek(runId: string): TaskRun | null | undefined {
    try { return this.store.get(runId) } catch { return undefined }
  }

  #settleLocal(active: ActiveTask, patch: Partial<TaskRun> & Pick<TaskRun, 'status'>): void {
    if (active.childSessionId !== undefined) unregisterTaskChild(active.childSessionId)
    this.#cleanupActive(active.run.id, active)
    active.resolve({ ...active.run, ...patch })
  }

  #applyStored(runId: string, stored: TaskRun | null): void {
    const active = this.#active.get(runId)
    if (active === undefined) return
    if (stored !== null && stored.status === 'running') return
    active.controller.abort()
    try { void active.handle?.cancel?.('cancelled') } catch { /* local activation is already settled */ }
    if (stored?.childSessionId !== undefined && stored.childSessionId !== active.childSessionId) unregisterTaskChild(stored.childSessionId)
    if (stored === null) {
      this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: active.run.kind, reason: 'run-missing' } } })
      return
    }
    if (active.childSessionId !== undefined) unregisterTaskChild(active.childSessionId)
    this.#cleanupActive(runId, active)
    active.resolve(stored)
  }

  #settled(runId: string, work: () => void): void {
    try { work() } catch {
      const active = this.#active.get(runId)
      if (active !== undefined) {
        this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: active.run.kind, reason: 'store-unavailable' } } })
      }
    }
  }

  #watchLease(active: ActiveTask, runId: string, timeoutMs: number): void {
    if (this.store.heartbeat === undefined) return
    active.leaseTimer = setInterval(() => {
      try {
        const current = this.store.get(runId)
        if (current !== null && current.status === 'running') {
          if (this.store.heartbeat?.(runId, timeoutMs) === false) {
            const after = this.store.get(runId)
            if (after === null || after.status !== 'running') this.#applyStored(runId, after)
          }
          return
        }
        this.#applyStored(runId, current)
      } catch { /* renewal is best effort; a failing store must not escape the timer */ }
    }, Math.max(1, Math.floor(timeoutMs / 3)))
    active.leaseTimer.unref?.()
  }

  #watchDeadline(active: ActiveTask, runId: string, definition: TaskDefinition, timeoutMs: number): void {
    active.timer = setTimeout(() => {
      const current = this.#peek(runId)
      if (current === null || (current !== undefined && current.status !== 'running')) { this.#applyStored(runId, current); return }
      active.cancelReason = 'timeout'
      active.controller.abort()
      try { void active.handle?.cancel?.('timeout') } catch { /* cancellation is best effort */ }
      if (current === undefined) {
        this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: definition.kind, reason: 'store-unavailable' } } })
        return
      }
      try { this.#finishFailed(runId, { code: 'JOB_TIMEOUT', params: { kind: definition.kind, timeoutMs } }) } catch {
        this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: definition.kind, reason: 'store-unavailable' } } })
      }
    }, timeoutMs)
    active.timer.unref?.()
  }

  async start(name: string, input: unknown, options: TaskStartOptions): Promise<TaskHandle> {
    let definition: TaskDefinition
    try { definition = getTaskDefinition(name) } catch (error) {
      if (error instanceof EvolutionError) throw error
      throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'unknown-job' })
    }
    definition.validateInput(input)
    if (options.sessionId === undefined || options.sessionId.length === 0) throw new EvolutionError('SESSION_REQUIRED', { command: name })
    if (!this.available() || this.executor === undefined) throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'no-subagent' })
    this.#recoverAllOrphans()
    const running = this.store.list(1000).filter((run) => run.kind === definition.kind && run.status === 'running').length
    if (running >= definition.maxConcurrent) throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'busy' })
    const now = this.#now()
    const timeoutMs = this.#timeoutOverride ?? definition.timeoutMs
    const runId = `run_${this.#newId()}`
    const token = globalThis.crypto?.randomUUID?.() ?? `${runId}:${now}:${Math.random().toString(36).slice(2)}`
    const run: TaskRun = {
      id: runId, kind: definition.kind, status: 'running', actor: options.actor, origin: options.origin,
      trigger: 'session-command', sessionId: options.sessionId, input, createdAt: now, timeoutAt: now + timeoutMs,
    }
    this.store.insert(run)
    const controller = new AbortController()
    let resolveDone!: (value: TaskRun) => void
    const active: ActiveTask = { controller, run, done: new Promise<TaskRun>((resolve) => { resolveDone = resolve }), resolve: (value) => resolveDone(value) }
    this.#active.set(runId, active)
    this.#watchLease(active, runId, timeoutMs)
    if (options.parentSignal !== undefined) {
      const onAbort = (): void => {
        if (active.cancelReason === undefined) active.cancelReason = 'parent-aborted'
        controller.abort()
        if (this.#running(runId) === true) void this.cancel(runId).catch(() => undefined)
      }
      if (options.parentSignal.aborted) onAbort()
      else {
        options.parentSignal.addEventListener('abort', onAbort, { once: true })
        active.removeParentAbort = () => options.parentSignal?.removeEventListener('abort', onAbort)
      }
    }
    this.#watchDeadline(active, runId, definition, timeoutMs)
    try {
      const handle = await this.executor.start({
        kind: definition.kind, prompt: definition.buildPrompt(input), input, outputSchema: definition.outputSchema,
        signal: controller.signal, sessionId: options.sessionId, token,
        ...(options.model === undefined ? {} : { model: options.model }),
      })
      if (this.store.get(runId)?.status !== 'running' || !this.#active.has(runId)) {
        const reason = active.cancelReason ?? 'cancelled'
        try { await handle.cancel?.(reason === 'timeout' ? 'timeout' : 'cancelled') } catch { /* best effort for already-settled run */ }
        return this.#handleOf(runId)
      }
      active.handle = handle
      if (handle.childSessionId !== undefined) {
        active.childSessionId = handle.childSessionId
        this.store.update(runId, { childSessionId: handle.childSessionId })
        registerTaskChild(handle.childSessionId)
      }
      handle.result.then(
        (output) => this.#settled(runId, () => { this.#complete(runId, definition, input, output) }),
        (error: unknown) => this.#settled(runId, () => { this.#finishFailed(runId, { code: 'JOB_FAILED', params: { kind: definition.kind, detail: error instanceof Error ? error.message : String(error) } }) }),
      )
      if (controller.signal.aborted) await this.cancel(runId)
    } catch (error) {
      if (this.store.get(runId)?.status === 'running') {
        const typed = error instanceof EvolutionError
        this.#finishFailed(runId, {
          code: typed ? error.code : 'JOB_UNAVAILABLE',
          params: typed ? error.params : { kind: definition.kind, reason: error instanceof Error ? error.message : String(error) },
        })
        throw error instanceof EvolutionError ? error : new EvolutionError('JOB_UNAVAILABLE', { kind: definition.kind, reason: String(error) })
      }
      return this.#handleOf(runId)
    }
    return this.#handleOf(runId)
  }

  #handleOf(runId: string): TaskHandle {
    const current = this.store.get(runId)!
    return { runId, status: current.status, ...(current.childSessionId === undefined ? {} : { childSessionId: current.childSessionId }) }
  }

  async wait(runId: string): Promise<TaskRun> {
    const active = this.#active.get(runId)
    if (active !== undefined) {
      const current = this.#peek(runId)
      if (current !== undefined && (current === null || current.status !== 'running')) this.#applyStored(runId, current)
      return active.done
    }
    const run = this.store.get(runId)
    if (run === null) throw new EvolutionError('NOT_FOUND', { runId })
    if (run.status === 'running') return this.#recoverOrphan(runId)!
    return run
  }

  result(runId: string): unknown {
    const run = this.store.get(runId)
    if (run === null) throw new EvolutionError('NOT_FOUND', { runId })
    return run.result
  }

  async cancel(runId: string): Promise<void> {
    const run = this.store.get(runId)
    if (run === null) throw new EvolutionError('NOT_FOUND', { runId })
    const active = this.#active.get(runId)
    if (run.status !== 'running') {
      if (active !== undefined) this.#applyStored(runId, run)
      return
    }
    if (active !== undefined) active.cancelReason ??= 'cancelled'
    active?.controller.abort()
    try { await active?.handle?.cancel?.('cancelled') } catch { /* best effort */ }
    this.#finish(runId, { status: 'aborted', finishedAt: this.#now() })
  }

  #complete(runId: string, definition: TaskDefinition, input: unknown, output: unknown): void {
    const run = this.store.get(runId)
    if (run === null || run.status !== 'running') { this.#applyStored(runId, run); return }
    try {
      definition.validateOutput(output, input)
      const resultBytes = new TextEncoder().encode(JSON.stringify(output) ?? 'null').byteLength
      if (resultBytes > LIMITS.maxRunResultBytes) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'result', reason: 'max-run-result-bytes', bytes: resultBytes, limit: LIMITS.maxRunResultBytes })
      const draft: ProposalDraft | null = toMergeProposalDraft(definition.kind, runId, output, input)
      if (draft !== null && this.proposals !== undefined) {
        void this.proposals.stageMergeDraft(draft).then(
          (staged) => { this.#settled(runId, () => { this.#finish(runId, { status: 'completed', result: output, proposalIds: [staged.proposalId], finishedAt: this.#now() }) }) },
          (error: unknown) => { this.#settled(runId, () => { this.#finishFailed(runId, { code: isRunError(error) ? error.code : 'JOB_FAILED', params: { kind: definition.kind, reason: 'proposal-stage-failed' } }) }) },
        ).catch(() => undefined)
      } else {
        this.#finish(runId, { status: 'completed', result: output, finishedAt: this.#now() })
      }
    } catch (error) {
      if (isRunError(error)) this.#finishFailed(runId, { code: error.code, params: error.params ?? {} })
      else this.#finishFailed(runId, { code: 'JOB_OUTPUT_INVALID', params: { kind: definition.kind, reason: 'exception' } })
    }
  }

  #finishFailed(runId: string, error: RunError): void {
    this.#finish(runId, { status: 'failed', finishedAt: this.#now(), error })
  }

  #finish(runId: string, patch: Partial<TaskRun> & Pick<TaskRun, 'status'>): void {
    const active = this.#active.get(runId)
    let run: TaskRun | null
    try {
      run = this.store.get(runId)
    } catch {
      // The store became unreadable after the run started: settle local waiters and stop timers/children; next open recovers the persisted row.
      if (active !== undefined) {
        this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: active.run.kind, reason: 'store-unavailable' } } })
      }
      return
    }
    if (run === null) {
      if (active !== undefined) {
        this.#cleanupActive(runId, active)
        active.resolve({ ...active.run, ...patch })
      }
      return
    }
    if (run.status !== 'running') {
      if (active !== undefined) this.#cleanupActive(runId, active)
      active?.resolve(run)
      return
    }
    if (run.childSessionId !== undefined) unregisterTaskChild(run.childSessionId)
    let final: TaskRun | null
    try {
      this.store.update(runId, patch)
      final = this.store.get(runId)
    } catch {
      if (active !== undefined) {
        this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: run.kind, reason: 'store-unavailable' } } })
      }
      return
    }
    if (active !== undefined) this.#cleanupActive(runId, active)
    active?.resolve(final === null ? { ...run, ...patch } : final)
  }

  #cleanupActive(runId: string, active: ActiveTask): void {
    if (active.timer !== undefined) clearTimeout(active.timer)
    delete active.timer
    if (active.leaseTimer !== undefined) clearInterval(active.leaseTimer)
    delete active.leaseTimer
    active.removeParentAbort?.()
    delete active.removeParentAbort
    if (this.#active.get(runId) === active) this.#active.delete(runId)
  }
}
