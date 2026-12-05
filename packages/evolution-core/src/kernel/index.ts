/**
 * G1 kernel foundation: the contracts every later group implements.
 * @module @deepseek-ai/dsh-evolution-core
 */
export type {
  Canonical,
  Change,
  Decision,
  Effect,
  Expect,
  Fact,
  Ledger,
  Plan,
  Preview,
  Projection,
  ProjectionQuery,
  Receipt,
  Run,
  KernelRunHandle,
  RunSpec,
  Store,
  Transition,
  WireEnvelope,
} from './types.ts'
export { expectOf, planDigest, wireOf } from './contracts.ts'
