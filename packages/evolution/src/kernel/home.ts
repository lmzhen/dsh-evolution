import { EvolutionError } from '../shared/errors.ts'
import type { HomeReader } from './read.ts'
import type { HomePaths } from '../shared/paths.ts'
import type { Actor, ProposalView, TxPlan, TxReceipt } from './plan.ts'
import type { StatePlan, StateReceipt } from './state.ts'

export type PlanPhase = 'plan' | 'apply'

export interface ReadEvidence {
  resource: string
  hash: string
  paths: string[]
  source: string
  at: number
}
export interface ReadEvidenceView {
  get(actor: Actor, resource: string): ReadEvidence | null
  list(actor: Actor): ReadEvidence[]
}
export interface ReadLedger extends ReadEvidenceView {
  record(actor: Actor, resource: string, hash: string, paths: string[], source: string, at?: number): void
  clear(actor: Actor): void
}

/** In-memory read evidence (never persisted; 10 §6.4). */
export class InMemoryReadLedger implements ReadLedger {
  #byActor = new Map<string, Map<string, ReadEvidence>>()

  #key(actor: Actor): string {
    return `${actor.type}:${actor.id ?? ''}`
  }

  record(actor: Actor, resource: string, hash: string, paths: string[], source: string, at: number = Date.now()): void {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new EvolutionError('PLAN_INVALID', { reason: 'evidence-hash', resource })
    if (!Array.isArray(paths) || paths.length === 0) throw new EvolutionError('PLAN_INVALID', { reason: 'evidence-paths', resource })
    const key = this.#key(actor)
    let map = this.#byActor.get(key)
    if (!map) {
      map = new Map()
      this.#byActor.set(key, map)
    }
    map.set(resource, { resource, hash, paths: [...paths], source, at })
  }

  get(actor: Actor, resource: string): ReadEvidence | null {
    return this.#byActor.get(this.#key(actor))?.get(resource) ?? null
  }

  list(actor: Actor): ReadEvidence[] {
    return [...(this.#byActor.get(this.#key(actor))?.values() ?? [])]
  }

  clear(actor: Actor): void {
    this.#byActor.delete(this.#key(actor))
  }
}

export interface ValidationContext {
  reader: HomeReader
  now: number
  evidence: ReadEvidenceView
  phase: PlanPhase
}
export type PlanValidator = (plan: TxPlan, ctx: ValidationContext, phase: PlanPhase) => void
export interface PlanHandler {
  kind: string
  validate: PlanValidator
}

export interface SyncOptions {
  paths?: string[]
  mode?: 'fast' | 'hash'
  waitMs?: number
  skipIfBusy?: boolean
  maxItems?: number
  scope?: string
}
export interface SyncReport {
  imported: string[]
  deleted: string[]
  repaired: string[]
  issues: Array<{ path: string; issue: string }>
  skipped: string[]
  busy?: boolean
  rev: number
}

export interface HomeRunPort {
  claim(input: { kind: string; key: string; owner: { instanceId: string; pid: number }; ttlMs: number; stage?: boolean }): Promise<{ claimed: boolean; busy?: boolean; runId?: string; stageDir?: string; activeRun?: { runId: string } }>
  finish(runId: string, owner: { instanceId: string; pid: number }, status: 'succeeded' | 'failed' | 'cancelled' | 'interrupted', result?: Record<string, unknown>): Promise<{ runId: string; status: string; txId: string; rev: number }>
  heartbeat(runId: string, owner: { instanceId: string; pid: number }, ttlMs: number): Promise<boolean>
  get(runId: string): { runId: string; status: string } | null
}

export interface HomeKernel {
  readonly paths: HomePaths
  readonly evidence: ReadLedger
  readonly instanceId: string
  readonly run: HomeRunPort
  registerPlanHandler(handler: PlanHandler): void
  revision(): number
  contentRevision(): number
  subscribe(listener: (event: { rev: number; txId: string; class: 'A' | 'B'; kind: string }) => void): () => void
  read<T>(fn: (reader: HomeReader) => T): T
  validatePlan(plan: TxPlan, phase?: PlanPhase): { ok: boolean; issues: Array<{ code: string; params?: Record<string, unknown>; message?: string }> }
  apply(plan: TxPlan, opts?: { runId?: string }): Promise<TxReceipt>
  propose(plan: TxPlan): Promise<ProposalView>
  decide(proposalId: string, action: 'approve' | 'reject' | 'cancel', actor: Actor, opts?: { now?: number; operatorSessionVerified?: boolean }): Promise<ProposalView>
  state(plan: StatePlan): Promise<StateReceipt>
  syncExternal(opts?: SyncOptions): Promise<SyncReport>
  close(): Promise<void>
}
