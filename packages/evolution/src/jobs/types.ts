import type { Actor, Origin } from '../shared/model.ts'

export type JobName = 'review.deep' | 'merge.author' | 'curator.nominate'
export type RunStatus = 'running' | 'completed' | 'failed' | 'aborted'

export interface JobSpec {
  readonly name: JobName
  readonly description: string
  readonly prompt: string
  readonly outputSchema: Record<string, unknown>
  readonly maxSources: number
  readonly maxInputBytes: number
  readonly timeoutMs: number
  readonly maxConcurrent: number
  validateInput(input: unknown): void
}

export interface SubagentActivationRequest {
  readonly kind: JobName
  readonly prompt: string
  readonly input: unknown
  readonly outputSchema: Record<string, unknown>
  readonly signal: AbortSignal
  readonly actor: Actor
  readonly sessionId: string
  readonly model?: string
}

export interface SubagentActivationHandle {
  readonly childSessionId?: string
  readonly result: Promise<unknown>
  cancel?(reason?: string): Promise<void> | void
}

export interface SubagentPort {
  activate(request: SubagentActivationRequest): Promise<SubagentActivationHandle>
  available?(): boolean
  capacityOf?(): number
}

export interface RunError {
  readonly code: string
  readonly params?: Record<string, unknown>
}

export interface JobRun {
  readonly id: string
  readonly kind: JobName
  readonly status: RunStatus
  readonly actor: Actor
  readonly origin: Origin
  readonly trigger: 'session-command'
  readonly sessionId: string
  readonly childSessionId?: string
  readonly input: unknown
  readonly result?: unknown
  readonly proposalIds?: readonly string[]
  readonly createdAt: number
  readonly timeoutAt: number
  readonly finishedAt?: number
  readonly error?: RunError
}

export interface RunStore {
  insert(run: JobRun): void
  /** Apply the patch only while the stored run is still `running`; returns whether it was applied. Missing or terminal rows are never rewritten (false). */
  update(id: string, patch: Partial<JobRun>): boolean
  heartbeat?(id: string, ttlMs: number): boolean
  get(id: string): JobRun | null
  list(limit?: number): JobRun[]
  findRunningByChildSession(childSessionId: string): JobRun | null
}

export interface JobStartOptions {
  readonly actor: Actor
  readonly origin: Origin
  readonly sessionId?: string
  readonly model?: string
  readonly parentSignal?: AbortSignal
}

export interface JobHandle {
  readonly runId: string
  readonly status: RunStatus
  readonly childSessionId?: string
}

export interface ProposalDraft {
  readonly kind: JobName
  readonly runId: string
  readonly candidate: unknown
  readonly target?: string
}

/** Optional bridge that turns a Job-authored merge candidate into a Proposal; Jobs never write Vault directly. */
export interface JobProposalPort {
  stageMergeDraft(draft: ProposalDraft): Promise<{ readonly proposalId: string }>
}
