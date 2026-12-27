/**
 * In-memory run ledger implementing the durable RunStore contract. Production uses the
 * Vault-backed ledger (`vault/run-ledger.ts`); this implementation keeps the same
 * semantic guarantees for tests and lightweight hosts.
 */
import type { RunStore, TaskRun } from './types.ts'

export class MemoryRunLedger implements RunStore {
  readonly #runs = new Map<string, TaskRun>()

  insert(run: TaskRun): void { this.#runs.set(run.id, run) }

  update(id: string, patch: Partial<TaskRun>): boolean {
    const current = this.#runs.get(id)
    if (current === undefined || current.status !== 'running') return false
    this.#runs.set(id, { ...current, ...patch })
    return true
  }

  get(id: string): TaskRun | null { return this.#runs.get(id) ?? null }

  list(limit = 100): TaskRun[] {
    return [...this.#runs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
  }

  findRunningByChildSession(childSessionId: string): TaskRun | null {
    for (const run of this.#runs.values()) {
      if (run.status === 'running' && run.childSessionId === childSessionId) return run
    }
    return null
  }
}
