import { isEvolutionError } from '../shared/error.ts'
import type { JobManager } from './manager.ts'
import type { JobName } from './types.ts'

export interface SessionJobOptions {
  readonly sessionId: string
  readonly signal?: AbortSignal
}

export type SessionJobOutcome =
  | { readonly ok: true; readonly runId: string; readonly result: unknown }
  | { readonly ok: false; readonly code: string; readonly params: Record<string, unknown> }

/** Start an explicit live-session Job and wait for its validated result or terminal failure. */
export async function runSessionJob(jobs: JobManager | undefined, kind: JobName, input: unknown, options: SessionJobOptions): Promise<SessionJobOutcome> {
  if (jobs === undefined) return { ok: false, code: 'JOB_UNAVAILABLE', params: { kind, reason: 'no-subagent' } }
  try {
    const handle = await jobs.startJob(kind, input, {
      actor: { kind: 'human' },
      origin: 'cli',
      sessionId: options.sessionId,
      ...(options.signal === undefined ? {} : { parentSignal: options.signal }),
    })
    const run = await jobs.wait(handle.runId)
    if (run.status !== 'completed') {
      return { ok: false, code: run.error?.code ?? 'JOB_FAILED', params: { kind, runId: run.id, ...(run.error?.params ?? {}) } }
    }
    return { ok: true, runId: run.id, result: run.result }
  } catch (error) {
    if (isEvolutionError(error)) return { ok: false, code: error.code, params: error.params }
    return { ok: false, code: 'JOB_UNAVAILABLE', params: { kind, reason: error instanceof Error ? error.message : String(error) } }
  }
}
