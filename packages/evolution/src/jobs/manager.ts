import { EvolutionError } from '../shared/error.ts'
import type { JobHandle, JobProposalPort, JobRun, JobSpec, JobStartOptions, RunError, RunStore, SubagentActivationHandle, SubagentPort } from './types.ts'
import { getJobSpec } from './specs.ts'
import { toProposalDraft, validateJobOutput } from './output.ts'
import { registerJobChild, unregisterJobChild } from './active-children.ts'

export class MemoryRunStore implements RunStore {
  #runs = new Map<string, JobRun>()
  insert(run: JobRun): void { this.#runs.set(run.id, run) }
  update(id: string, patch: Partial<JobRun>): void {
    const current = this.#runs.get(id)
    if (current === undefined) throw new EvolutionError('NOT_FOUND', { runId: id })
    this.#runs.set(id, { ...current, ...patch })
  }
  get(id: string): JobRun | null { return this.#runs.get(id) ?? null }
  list(limit = 100): JobRun[] { return [...this.#runs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit) }
  findRunningByChildSession(childSessionId: string): JobRun | null {
    for (const run of this.#runs.values()) if (run.status === 'running' && run.childSessionId === childSessionId) return run
    return null
  }
}

export interface JobManagerOptions {
  readonly subagent?: SubagentPort
  readonly store?: RunStore
  readonly proposals?: JobProposalPort
  readonly now?: () => number
  readonly newId?: () => string
  readonly timeoutMsOverride?: number
}

interface ActiveJob {
  readonly controller: AbortController
  handle?: SubagentActivationHandle
  timer?: ReturnType<typeof setTimeout>
  removeParentAbort?: () => void
  readonly done: Promise<JobRun>
  readonly resolve: (run: JobRun) => void
}

/** Pure orchestration for explicitly started live-session Jobs. No timers except per-run timeout, no turnEnd, no LLM. */
export class JobManager {
  readonly subagent: SubagentPort | undefined
  readonly store: RunStore
  readonly proposals: JobProposalPort | undefined
  readonly #now: () => number
  readonly #newId: () => string
  readonly #timeoutOverride: number | undefined
  readonly #active = new Map<string, ActiveJob>()

  constructor(options: JobManagerOptions = {}) {
    this.subagent = options.subagent
    this.store = options.store ?? new MemoryRunStore()
    this.proposals = options.proposals
    this.#now = options.now ?? (() => Date.now())
    this.#newId = options.newId ?? (() => `run_${globalThis.crypto?.randomUUID?.().replaceAll('-', '').slice(0, 16) ?? Math.random().toString(36).slice(2, 18)}`)
    this.#timeoutOverride = options.timeoutMsOverride
  }

  available(): boolean {
    if (this.subagent === undefined) return false
    return this.subagent.available?.() ?? true
  }

  get(runId: string): JobRun | null { return this.store.get(runId) }
  list(limit?: number): JobRun[] { return this.store.list(limit) }
  isChildOfRunningRun(childSessionId: string): boolean { return this.store.findRunningByChildSession(childSessionId) !== null }
  runForChildSession(childSessionId: string): JobRun | null { return this.store.findRunningByChildSession(childSessionId) }

  async startJob(name: string, input: unknown, options: JobStartOptions): Promise<JobHandle> {
    let spec: JobSpec
    try { spec = getJobSpec(name) } catch (error) {
      if (error instanceof EvolutionError) throw error
      throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'unknown-job' })
    }
    spec.validateInput(input)
    if (options.sessionId === undefined || options.sessionId.length === 0) throw new EvolutionError('SESSION_REQUIRED', { command: name })
    if (!this.available() || this.subagent === undefined) throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'no-subagent' })
    const running = this.store.list(1000).filter((run) => run.kind === spec.name && run.status === 'running').length
    if (running >= spec.maxConcurrent) throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'busy' })
    const now = this.#now()
    const timeoutMs = this.#timeoutOverride ?? spec.timeoutMs
    const runId = spec.name === 'review.deep' ? `run_${this.#newId()}` : `run_${this.#newId()}`
    const run: JobRun = {
      id: runId, kind: spec.name, status: 'running', actor: options.actor, origin: options.origin,
      trigger: 'session-command', sessionId: options.sessionId, input, createdAt: now, timeoutAt: now + timeoutMs,
    }
    this.store.insert(run)
    const controller = new AbortController()
    let resolveDone!: (value: JobRun) => void
    const active: ActiveJob = { controller, done: new Promise<JobRun>((resolve) => { resolveDone = resolve }), resolve: (value) => resolveDone(value) }
    this.#active.set(runId, active)
    if (options.parentSignal !== undefined) {
      if (options.parentSignal.aborted) controller.abort()
      else {
        const onAbort = (): void => controller.abort()
        options.parentSignal.addEventListener('abort', onAbort, { once: true })
        active.removeParentAbort = () => options.parentSignal?.removeEventListener('abort', onAbort)
      }
    }
    try {
      const handle = await this.subagent.activate({
        kind: spec.name, prompt: spec.prompt, input, outputSchema: spec.outputSchema,
        signal: controller.signal, actor: options.actor, sessionId: options.sessionId,
        ...(options.model === undefined ? {} : { model: options.model }),
      })
      active.handle = handle
      if (handle.childSessionId !== undefined) {
        this.store.update(runId, { childSessionId: handle.childSessionId })
        registerJobChild(handle.childSessionId)
      }
      active.timer = setTimeout(() => {
        controller.abort()
        try { void handle.cancel?.('timeout') } catch { /* cancellation is best effort */ }
        this.#finishFailed(runId, { code: 'JOB_TIMEOUT', params: { kind: spec.name, timeoutMs } })
      }, timeoutMs)
      active.timer.unref?.()
      handle.result.then(
        (output) => this.#complete(runId, spec, input, output),
        (error: unknown) => this.#finishFailed(runId, { code: 'JOB_FAILED', params: { kind: spec.name, detail: error instanceof Error ? error.message : String(error) } }),
      )
      if (controller.signal.aborted) await this.cancel(runId)
    } catch (error) {
      this.#finishFailed(runId, {
        code: error instanceof EvolutionError ? error.code : 'JOB_UNAVAILABLE',
        params: error instanceof EvolutionError ? error.params : { kind: spec.name, reason: error instanceof Error ? error.message : String(error) },
      })
      throw error instanceof EvolutionError ? error : new EvolutionError('JOB_UNAVAILABLE', { kind: spec.name, reason: String(error) })
    }
    const current = this.store.get(runId)!
    return {
      runId, status: current.status,
      ...(current.childSessionId === undefined ? {} : { childSessionId: current.childSessionId }),
    }
  }

  async wait(runId: string): Promise<JobRun> {
    const active = this.#active.get(runId)
    if (active !== undefined) return active.done
    const run = this.store.get(runId)
    if (run === null) throw new EvolutionError('NOT_FOUND', { runId })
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
    if (run.status !== 'running') return
    const active = this.#active.get(runId)
    active?.controller.abort()
    try { await active?.handle?.cancel?.('cancelled') } catch { /* best effort */ }
    this.#finish(runId, { status: 'aborted', finishedAt: this.#now() })
  }

  #complete(runId: string, spec: JobSpec, input: unknown, output: unknown): void {
    const run = this.store.get(runId)
    if (run === null || run.status !== 'running') return
    try {
      validateJobOutput(spec.name, output, input, spec.outputSchema)
      const draft = toProposalDraft(spec.name, runId, output, input)
      if (draft !== null && this.proposals !== undefined) {
        void this.proposals.stageMergeDraft(draft).then(
          (staged) => { this.#finish(runId, { status: 'completed', result: output, proposalIds: [staged.proposalId], finishedAt: this.#now() }) },
          (error: unknown) => { this.#finishFailed(runId, { code: error instanceof EvolutionError ? error.code : 'JOB_FAILED', params: { kind: spec.name, reason: 'proposal-stage-failed' } }) },
        )
      } else {
        this.#finish(runId, { status: 'completed', result: output, finishedAt: this.#now() })
      }
    } catch (error) {
      if (error instanceof EvolutionError) this.#finishFailed(runId, { code: error.code, params: error.params })
      else this.#finishFailed(runId, { code: 'JOB_OUTPUT_INVALID', params: { kind: spec.name, reason: 'exception' } })
    }
  }

  #finishFailed(runId: string, error: RunError): void {
    this.#finish(runId, { status: 'failed', finishedAt: this.#now(), error })
  }

  #finish(runId: string, patch: Partial<JobRun>): void {
    const run = this.store.get(runId)
    if (run === null || run.status !== 'running') return
    const active = this.#active.get(runId)
    if (active !== undefined) {
      if (active.timer !== undefined) clearTimeout(active.timer)
      active.removeParentAbort?.()
      this.#active.delete(runId)
    }
    if (run.childSessionId !== undefined) unregisterJobChild(run.childSessionId)
    this.store.update(runId, patch)
    const final = this.store.get(runId)!
    active?.resolve(final)
  }
}
