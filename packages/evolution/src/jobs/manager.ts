import { EvolutionError } from '../shared/error.ts'
import type { JobHandle, JobProposalPort, JobRun, JobSpec, JobStartOptions, RunError, RunStore, SubagentActivationHandle, SubagentPort } from './types.ts'
import { getJobSpec } from './specs.ts'
import { toProposalDraft, validateJobOutput } from './output.ts'
import { registerJobChild, unregisterJobChild } from './active-children.ts'
import { LIMITS } from '../shared/limits.ts'

export class MemoryRunStore implements RunStore {
  #runs = new Map<string, JobRun>()
  insert(run: JobRun): void { this.#runs.set(run.id, run) }
  update(id: string, patch: Partial<JobRun>): boolean {
    const current = this.#runs.get(id)
    if (current === undefined || current.status !== 'running') return false
    this.#runs.set(id, { ...current, ...patch })
    return true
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
  readonly run: JobRun
  handle?: SubagentActivationHandle
  childSessionId?: string
  timer?: ReturnType<typeof setTimeout>
  leaseTimer?: ReturnType<typeof setInterval>
  removeParentAbort?: () => void
  cancelReason?: 'cancelled' | 'timeout' | 'parent-aborted'
  readonly done: Promise<JobRun>
  readonly resolve: (run: JobRun) => void
}

/** Live runs are shared by every JobManager over the same run store (rows share host.jobStore): another row's lookup/wait/cancel must see them instead of treating them as orphans. */
const ACTIVE_BY_STORE = new WeakMap<RunStore, Map<string, ActiveJob>>()
function activeOf(store: RunStore): Map<string, ActiveJob> {
  let active = ACTIVE_BY_STORE.get(store)
  if (active === undefined) { active = new Map(); ACTIVE_BY_STORE.set(store, active) }
  return active
}

/** Pure orchestration for explicitly started live-session Jobs. No timers except per-run timeout, no turnEnd, no LLM. */
export class JobManager {
  readonly subagent: SubagentPort | undefined
  readonly store: RunStore
  readonly proposals: JobProposalPort | undefined
  readonly #now: () => number
  readonly #newId: () => string
  readonly #timeoutOverride: number | undefined
  readonly #active: Map<string, ActiveJob>

  constructor(options: JobManagerOptions = {}) {
    this.subagent = options.subagent
    this.store = options.store ?? new MemoryRunStore()
    this.#active = activeOf(this.store)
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
  isChildOfRunningRun(childSessionId: string): boolean { this.#recoverAllOrphans(); return this.store.findRunningByChildSession(childSessionId) !== null }
  runForChildSession(childSessionId: string): JobRun | null { this.#recoverAllOrphans(); return this.store.findRunningByChildSession(childSessionId) }

  #recoverAllOrphans(): void {
    const now = this.#now()
    for (const run of this.store.list(1_000_000)) {
      if (run.status === 'running' && !this.#active.has(run.id) && run.timeoutAt <= now) this.#recoverOrphan(run.id)
    }
  }

  #recoverOrphan(runId: string): JobRun | null {
    const run = this.store.get(runId)
    if (run === null || run.status !== 'running' || this.#active.has(runId)) return run
    // A row that is not live here is only abandoned once its lease expired; a live peer keeps timeoutAt in the future by heartbeat.
    if (run.timeoutAt > this.#now()) return run
    if (run.childSessionId !== undefined) unregisterJobChild(run.childSessionId)
    this.store.update(runId, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_INTERRUPTED', params: { kind: run.kind, reason: 'orphan-running' } } })
    return this.store.get(runId)
  }

  /** Callback-safe running check: a closed or failing store reads as unknown instead of throwing into a host timer. */
  #running(runId: string): boolean | undefined {
    try {
      const run = this.store.get(runId)
      return run === null ? false : run.status === 'running'
    } catch { return undefined }
  }

  /** Callback-safe row read: undefined means the store itself could not be read. */
  #peek(runId: string): JobRun | null | undefined {
    try { return this.store.get(runId) } catch { return undefined }
  }

  /** Stop local timers/registration and settle the local waiter with a terminal snapshot; the store is not written. */
  #settleLocal(active: ActiveJob, patch: Partial<JobRun> & Pick<JobRun, 'status'>): void {
    if (active.childSessionId !== undefined) unregisterJobChild(active.childSessionId)
    this.#cleanupActive(active.run.id, active)
    active.resolve({ ...active.run, ...patch })
  }

  /** A row already terminal elsewhere (finish/reaper) or gone is authoritative: never rewrite it, settle local waiters with it. */
  #applyStored(runId: string, stored: JobRun | null): void {
    const active = this.#active.get(runId)
    if (active === undefined) return
    if (stored !== null && stored.status === 'running') return
    active.controller.abort()
    try { void active.handle?.cancel?.('cancelled') } catch { /* local activation is already settled */ }
    if (stored?.childSessionId !== undefined && stored.childSessionId !== active.childSessionId) unregisterJobChild(stored.childSessionId)
    if (stored === null) {
      this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: active.run.kind, reason: 'run-missing' } } })
      return
    }
    if (active.childSessionId !== undefined) unregisterJobChild(active.childSessionId)
    this.#cleanupActive(runId, active)
    active.resolve(stored)
  }

  /** Detached settlement callbacks must never reject into the host: if the store fails, settle the local waiter now and leave the persisted row to next-open recovery. */
  #settled(runId: string, work: () => void): void {
    try { work() } catch {
      const active = this.#active.get(runId)
      if (active !== undefined) this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: active.run.kind, reason: 'store-unavailable' } } })
    }
  }

  /** Renew the lease while the row is still running; if another writer made it terminal, settle local waiters with that stored snapshot. */
  #watchLease(active: ActiveJob, runId: string, timeoutMs: number): void {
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
        // Another writer already finished/reaped the row (or it vanished): stop renewing and settle the local waiter with that stored snapshot.
        this.#applyStored(runId, current)
      } catch { /* renewal is best effort: a failing store stops renewing and must not escape the timer */ }
    }, Math.max(1, Math.floor(timeoutMs / 3)))
    active.leaseTimer.unref?.()
  }

  /** Business deadline: abort the activation, persist JOB_TIMEOUT when possible, or settle locally when the store is unreadable/unwritable. */
  #watchDeadline(active: ActiveJob, runId: string, spec: JobSpec, timeoutMs: number): void {
    active.timer = setTimeout(() => {
      const current = this.#peek(runId)
      if (current === null || (current !== undefined && current.status !== 'running')) { this.#applyStored(runId, current); return }
      active.cancelReason = 'timeout'
      active.controller.abort()
      try { void active.handle?.cancel?.('timeout') } catch { /* cancellation is best effort */ }
      if (current === undefined) {
        // Store unreadable at the deadline: abort + clean local timers/slot and settle the local waiter; the persisted row is recovered on next open.
        this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: spec.name, reason: 'store-unavailable' } } })
        return
      }
      try { this.#finishFailed(runId, { code: 'JOB_TIMEOUT', params: { kind: spec.name, timeoutMs } }) } catch {
        // The store failed while persisting the timeout: settle the local waiter; next-open recovery owns the persisted row.
        this.#settleLocal(active, { status: 'failed', finishedAt: this.#now(), error: { code: 'JOB_UNAVAILABLE', params: { kind: spec.name, reason: 'store-unavailable' } } })
      }
    }, timeoutMs)
    active.timer.unref?.()
  }

  async startJob(name: string, input: unknown, options: JobStartOptions): Promise<JobHandle> {
    let spec: JobSpec
    try { spec = getJobSpec(name) } catch (error) {
      if (error instanceof EvolutionError) throw error
      throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'unknown-job' })
    }
    spec.validateInput(input)
    if (options.sessionId === undefined || options.sessionId.length === 0) throw new EvolutionError('SESSION_REQUIRED', { command: name })
    if (!this.available() || this.subagent === undefined) throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'no-subagent' })
    this.#recoverAllOrphans()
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
    const active: ActiveJob = { controller, run, done: new Promise<JobRun>((resolve) => { resolveDone = resolve }), resolve: (value) => resolveDone(value) }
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
    this.#watchDeadline(active, runId, spec, timeoutMs)
    try {
      const handle = await this.subagent.activate({
        kind: spec.name, prompt: spec.prompt, input, outputSchema: spec.outputSchema,
        signal: controller.signal, actor: options.actor, sessionId: options.sessionId,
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
        registerJobChild(handle.childSessionId)
      }
      handle.result.then(
        (output) => this.#settled(runId, () => this.#complete(runId, spec, input, output)),
        (error: unknown) => this.#settled(runId, () => this.#finishFailed(runId, { code: 'JOB_FAILED', params: { kind: spec.name, detail: error instanceof Error ? error.message : String(error) } })),
      )
      if (controller.signal.aborted) await this.cancel(runId)
    } catch (error) {
      if (this.store.get(runId)?.status === 'running') {
        this.#finishFailed(runId, {
          code: error instanceof EvolutionError ? error.code : 'JOB_UNAVAILABLE',
          params: error instanceof EvolutionError ? error.params : { kind: spec.name, reason: error instanceof Error ? error.message : String(error) },
        })
        throw error instanceof EvolutionError ? error : new EvolutionError('JOB_UNAVAILABLE', { kind: spec.name, reason: String(error) })
      }
      return this.#handleOf(runId)
    }
    return this.#handleOf(runId)
  }

  #handleOf(runId: string): JobHandle {
    const current = this.store.get(runId)!
    return { runId, status: current.status, ...(current.childSessionId === undefined ? {} : { childSessionId: current.childSessionId }) }
  }

  async wait(runId: string): Promise<JobRun> {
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

  #complete(runId: string, spec: JobSpec, input: unknown, output: unknown): void {
    const run = this.store.get(runId)
    if (run === null || run.status !== 'running') { this.#applyStored(runId, run); return }
    const typed = (error: unknown): error is { code: string; params?: Record<string, unknown> } => typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
    try {
      validateJobOutput(spec.name, output, input, spec.outputSchema)
      const resultBytes = new TextEncoder().encode(JSON.stringify(output) ?? 'null').byteLength
      if (resultBytes > LIMITS.maxRunResultBytes) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'result', reason: 'max-run-result-bytes', bytes: resultBytes, limit: LIMITS.maxRunResultBytes })
      const draft = toProposalDraft(spec.name, runId, output, input)
      if (draft !== null && this.proposals !== undefined) {
        void this.proposals.stageMergeDraft(draft).then(
          (staged) => { this.#settled(runId, () => { this.#finish(runId, { status: 'completed', result: output, proposalIds: [staged.proposalId], finishedAt: this.#now() }) }) },
          (error: unknown) => { this.#settled(runId, () => { this.#finishFailed(runId, { code: typed(error) ? error.code : 'JOB_FAILED', params: { kind: spec.name, reason: 'proposal-stage-failed' } }) }) },
        ).catch(() => undefined)
      } else {
        this.#finish(runId, { status: 'completed', result: output, finishedAt: this.#now() })
      }
    } catch (error) {
      if (typed(error)) this.#finishFailed(runId, { code: error.code, params: error.params ?? {} })
      else this.#finishFailed(runId, { code: 'JOB_OUTPUT_INVALID', params: { kind: spec.name, reason: 'exception' } })
    }
  }

  #finishFailed(runId: string, error: RunError): void {
    this.#finish(runId, { status: 'failed', finishedAt: this.#now(), error })
  }

  #finish(runId: string, patch: Partial<JobRun> & Pick<JobRun, 'status'>): void {
    const run = this.store.get(runId)
    const active = this.#active.get(runId)
    if (active !== undefined) this.#cleanupActive(runId, active)
    if (run === null) { if (active !== undefined) active.resolve({ ...active.run, ...patch }); return }
    if (run.status !== 'running') { active?.resolve(run); return }
    if (run.childSessionId !== undefined) unregisterJobChild(run.childSessionId)
    this.store.update(runId, patch)
    const final = this.store.get(runId)
    // The status-guarded update may reject a late terminal patch (another writer already reaped/finished the row); the stored row wins.
    active?.resolve(final === null ? { ...run, ...patch } : final)
  }

  #cleanupActive(runId: string, active: ActiveJob): void {
    if (active.timer !== undefined) clearTimeout(active.timer)
    delete active.timer
    if (active.leaseTimer !== undefined) clearInterval(active.leaseTimer)
    delete active.leaseTimer
    active.removeParentAbort?.()
    delete active.removeParentAbort
    if (this.#active.get(runId) === active) this.#active.delete(runId)
  }
}
