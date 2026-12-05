/**
 * G1 kernel contracts.
 *
 * This module is deliberately TYPE-ONLY except for the few pure helpers that
 * every implementation must agree on (`contentHash`, `expectOf`, `planDigest`,
 * `wireOf`). It does not own business state, IO, locks or scheduling.
 *
 * Reuse rules:
 *  - `Probe<T>` is the family's existing three-state read (`evolution-core/src/probe.ts`).
 *  - `Decision<T>` is the family's existing Result (`platform/contract/result`).
 *  - `Store`/`Run`/`Ledger` are interfaces here; the production implementations
 *    are adapters over StoreKernel/Jobs/RunRegistry/reports, added by G5/G7.
 *  - No second Result/Probe/Store/Run may be introduced.
 */
import type { Probe } from '../probe.ts'
import type { Result } from '@deepseek-ai/dsh-evolution-platform/contract/result'

/** Success/failure at every kernel boundary. One result type, no second vocabulary. */
export type Decision<T> = Result<T>

/** One owner for the canonical form of one fact/input. */
export interface Canonical<T> {
  parse(raw: unknown): Decision<T>
  serialize(value: T): string
  digest(value: T): string
}

/** The per-target precondition a Plan is allowed to apply against. */
export type Expect =
  | { readonly kind: 'absent' }
  | { readonly kind: 'present'; readonly digest: string }
  | { readonly kind: 'any' }

/** One logical resource write. `content: null` means delete/archive. */
export interface Effect {
  readonly target: string
  readonly expect: Expect
  readonly content: string | null
  readonly mode?: 'write' | 'delete' | 'archive' | undefined
}

/** One complete multi-target intent. `inverse` is an ordinary effect list, not a second engine. */
export interface Plan {
  readonly id: string
  readonly domain: string
  readonly origin: 'foreground' | 'background_review' | 'migration' | 'recovery'
  readonly intent: string
  readonly effects: readonly Effect[]
  readonly inverse: readonly Effect[]
  readonly evidence?: Readonly<Record<string, unknown>> | undefined
}

/** One previewed target, in the exact bytes apply will write. */
export interface Change {
  readonly target: string
  readonly before: string | null
  readonly after: string | null
}

export interface Preview {
  readonly planId: string
  readonly planDigest: string
  readonly changes: readonly Change[]
}

export interface Receipt {
  readonly planId: string
  readonly state: 'committed' | 'rolled-back' | 'blocked'
  readonly applied: readonly Effect[]
  readonly ledgerId: string
}

/**
 * The only mutation executor. `preview` and `apply` must consume the same
 * `Plan.effects`; `recover` replays a receipt, never a fresh re-plan.
 */
export interface Transition {
  preview(plan: Plan): Promise<Decision<Preview>>
  apply(plan: Plan): Promise<Decision<Receipt>>
  recover(receipt: Receipt): Promise<Decision<Receipt>>
}

/** Transactional state boundary. Adapters wrap StoreKernel/state providers. */
export interface Store {
  read<T>(key: string): Promise<Probe<T>>
  transact<T>(key: string, change: (current: Probe<T>) => T | Promise<T>): Promise<Decision<T>>
}

export interface RunSpec<T> {
  readonly kind: string
  readonly key: string
  readonly deadlineMs?: number | undefined
  readonly run: (signal: AbortSignal) => Promise<T>
}

export interface KernelRunHandle<T> {
  readonly id: string
  readonly result: Promise<Decision<T>>
  cancel(): void
}

/** Every long-lived action (review/curator/install/...) runs through this one seam. */
export interface Run {
  start<T>(spec: RunSpec<T>): Promise<KernelRunHandle<T>>
}

export interface Fact {
  readonly type: string
  readonly at: number
  readonly data: unknown
}

/** Append-only facts; projections and reports read here, not from UI-specific caches. */
export interface Ledger {
  append(fact: Fact): Promise<Decision<void>>
  read(type?: string): AsyncIterable<Fact>
}

export interface ProjectionQuery {
  readonly kind: string
  readonly key?: string | undefined
}

/** A read model rebuilt from Ledger facts; UI never re-composes business logic. */
export interface Projection {
  query<T>(query: ProjectionQuery): Promise<Probe<readonly T[]>>
}

/** The one HTTP/client envelope. Shape-compatible with existing `{ ok, code, message }` routes. */
export type WireEnvelope<T> =
  | { readonly ok: true; readonly value: T }
  | {
    readonly ok: false
    readonly code: string
    readonly message: string
    readonly detail?: string | undefined
  }
