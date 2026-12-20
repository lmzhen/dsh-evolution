/** Shared op-layer primitives: typed error/envelope, param validation, lazy service lookup, approval gates. */
import { API_ERROR_CODES, type ApiErrorBody, type ContractErrorCode, type JsonValue } from '../shared/contract.ts'
import { ERROR_CODES, isEvolutionError } from '../shared/errors.ts'
import type { ApiDeps, PlanLike } from './routes.ts'

export type OpOutcome<T = unknown> = { ok: true; data: T } | { ok: false; error: ApiErrorBody }
export class OpError extends Error {
  readonly code: ContractErrorCode
  readonly params: Record<string, unknown>
  constructor(code: ContractErrorCode, params: Record<string, unknown> = {}, message?: string) {
    super(message ?? code)
    this.name = 'OpError'
    this.code = code
    this.params = params
  }
}
export const KNOWN_API_CODES: ReadonlySet<string> = new Set([...API_ERROR_CODES, ...ERROR_CODES, 'NOT_FOUND'])
export const mapServiceCode = (code: string | undefined): ContractErrorCode => (code === undefined || code === '' ? 'BAD_REQUEST' : KNOWN_API_CODES.has(code) ? code : 'VALIDATION_FAILED') as ContractErrorCode
export function toErrorBody(error: unknown): ApiErrorBody {
  if (error instanceof OpError) return { code: error.code, params: error.params }
  if (isEvolutionError(error)) return error.code === 'PLAN_INVALID' && error.params.reason === 'merge-bad-query' ? { code: 'BAD_REQUEST', params: error.params } : { code: error.code as ContractErrorCode, params: error.params }
  return { code: 'INTERNAL_ERROR', params: { detail: error instanceof Error ? error.message : String(error) } }
}
async function run<T>(fn: () => Promise<T> | T): Promise<OpOutcome<T>> {
  try { return { ok: true, data: await fn() } } catch (error) { return { ok: false, error: toErrorBody(error) } }
}

function bad(field: string, reason: string): OpError { return new OpError('BAD_REQUEST', { field, reason }) }
function optString(params: Record<string, unknown>, field: string): string | undefined {
  const raw = params[field]
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') throw bad(field, 'string-required')
  return raw
}
function reqString(params: Record<string, unknown>, field: string): string {
  const value = optString(params, field)
  if (value === undefined || value.trim() === '') throw bad(field, 'required')
  return value
}
function reqName(params: Record<string, unknown>): string {
  const name = reqString(params, 'name').trim()
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw bad('name', 'skill-name-invalid')
  return name
}
function optInt(params: Record<string, unknown>, field: string, opts: { min?: number; max?: number } = {}): number | undefined {
  const raw = params[field]
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) throw bad(field, 'integer-required')
  if ((opts.min !== undefined && raw < opts.min) || (opts.max !== undefined && raw > opts.max)) throw bad(field, `range:${opts.min ?? ''}..${opts.max ?? ''}`)
  return raw
}
function optBool(params: Record<string, unknown>, field: string): boolean | undefined {
  const raw = params[field]
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'boolean') throw bad(field, 'boolean-required')
  return raw
}
function optEnum<T extends string>(params: Record<string, unknown>, field: string, allowed: readonly T[]): T | undefined {
  const raw = params[field]
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string' || !(allowed as readonly string[]).includes(raw)) throw bad(field, `enum:${allowed.join('|')}`)
  return raw as T
}
function reqEnum<T extends string>(params: Record<string, unknown>, field: string, allowed: readonly T[]): T {
  const value = optEnum(params, field, allowed)
  if (value === undefined) throw bad(field, 'required')
  return value
}

/* Shared helpers for commands + routes. */
export function approvalTtlOf(deps: ApiDeps): number {
  const canonical = deps.config.get<unknown>('approval.pendingTtlMs')
  const raw = canonical !== undefined ? canonical : deps.config.get<unknown>('evolution-approval.pendingTtlMs')
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
}
export function approvalGateOn(deps: ApiDeps): boolean {
  return deps.config.get<unknown>('evolution-approval.enabled') === true && deps.config.get<unknown>('evolution-approval.stageForeground') !== false
}
export function serviceOf<T>(deps: ApiDeps, name: string): T {
  const value = deps.services.get(name)
  if (value === undefined || value === null || (typeof value === 'object' && (value as { status?: unknown }).status === 'unavailable')) throw new OpError('SERVICE_UNAVAILABLE', { service: name })
  return value as T
}
async function applyOrPropose(deps: ApiDeps, plan: PlanLike): Promise<{ pending: boolean; proposalId?: string; txId?: string; rev?: number }> {
  if (plan.policy?.requiresApproval === true || plan.policy?.pendingOnly === true) return { pending: true, proposalId: (await deps.home.propose(plan)).proposalId }
  const receipt = await deps.home.apply(plan)
  if (typeof receipt.txId === 'string' && receipt.txId !== '') deps.observeWrites?.(plan.actor, receipt.txId, deps.now())
  return { pending: false, txId: receipt.txId, rev: receipt.rev }
}

/** Boundary conversion for G3 passthrough payloads: a JSON round-trip yields a real `JsonValue` (throws on non-JSON input). */
function toJsonValue(value: unknown): JsonValue {
  if (value === null || value === undefined) return null
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

export { bad, optString, reqString, reqName, optInt, optBool, optEnum, reqEnum, applyOrPropose, toJsonValue, run }
