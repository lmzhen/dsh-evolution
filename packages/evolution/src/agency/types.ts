/**
 * Agency Runtime — product contract for Evolution's model-driven tasks.
 *
 * The three explicitly started agent tasks (deep review, merge authoring, curation nomination)
 * are ordinary live-session tasks whose outcomes are consumed by existing product services.
 * This module defines the Runtime's own vocabulary; it intentionally does not depend on the old
 * job/port abstractions. Wire values (task kinds, run fields, error codes) remain the published
 * 0.79 contract so runs, diagnostics and command results stay compatible.
 */
import type { Actor, Origin } from '../shared/model.ts'

export type TaskKind = 'review.deep' | 'merge.author' | 'curator.nominate'
export type RunStatus = 'running' | 'completed' | 'failed' | 'aborted'

export interface RunError {
  readonly code: string
  readonly params?: Record<string, unknown>
}

/** Durable run record (persisted in the Vault `runs` table; fields are part of the 0.79 contract). */
export interface TaskRun {
  readonly id: string
  readonly kind: TaskKind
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
  insert(run: TaskRun): void
  /** Patch a row only while it is still `running`; terminal rows are never rewritten. */
  update(id: string, patch: Partial<TaskRun>): boolean
  heartbeat?(id: string, ttlMs: number): boolean
  get(id: string): TaskRun | null
  list(limit?: number): TaskRun[]
  findRunningByChildSession(childSessionId: string): TaskRun | null
}

export interface TaskStartOptions {
  readonly actor: Actor
  readonly origin: Origin
  readonly sessionId?: string
  readonly model?: string
  readonly parentSignal?: AbortSignal
}

export interface TaskHandle {
  readonly runId: string
  readonly status: RunStatus
  readonly childSessionId?: string
}

export interface ProposalDraft {
  readonly kind: TaskKind
  readonly runId: string
  readonly candidate: unknown
  readonly target?: string
}

/** Bridge that lets a completed task stage a merge candidate as a Proposal. Tasks never write Vault directly. */
export interface TaskProposalPort {
  stageMergeDraft(draft: ProposalDraft): Promise<{ readonly proposalId: string }>
}

/** Task definition: product-owned input/outcome rules and prompt, independent of execution mechanics. */
export interface TaskDefinition {
  readonly kind: TaskKind
  readonly description: string
  readonly prompt: string
  readonly outputSchema: Record<string, unknown>
  readonly maxSources: number
  readonly maxInputBytes: number
  readonly timeoutMs: number
  readonly maxConcurrent: number
  validateInput(input: unknown): void
  /** Full task prompt sent to the agent: task instruction, canonical input and outcome-tool guidance. */
  buildPrompt(input: unknown): string
  /** Validate a submitted outcome against the schema and task-specific semantic bounds. */
  validateOutput(output: unknown, input: unknown): unknown
}

/* ── execution ports ─────────────────────────────────────────────────────────────────────────── */

export interface TaskExecutionRequest {
  readonly kind: TaskKind
  readonly prompt: string
  readonly input: unknown
  readonly outputSchema: Record<string, unknown>
  readonly signal: AbortSignal
  readonly sessionId: string
  readonly token: string
  readonly model?: string
}

export interface TaskExecutionHandle {
  readonly childSessionId?: string
  /** Resolves with the validated outcome submitted by the task child; rejects on failure/cancel/non-completion. */
  readonly result: Promise<unknown>
  cancel?(reason?: string): Promise<void> | void
}

/** Execution backend used by the Coordinator. Production backend is the native platform subagent executor. */
export interface TaskExecutorPort {
  available(): boolean
  start(request: TaskExecutionRequest): Promise<TaskExecutionHandle>
}

/** Outcome returned by the high-level task runner for product consumers. */
export type TaskRunOutcome =
  | { readonly ok: true; readonly runId: string; readonly result: unknown }
  | { readonly ok: false; readonly code: string; readonly params: Record<string, unknown> }

export interface TaskRunOptions {
  readonly sessionId: string
  readonly signal?: AbortSignal
}
