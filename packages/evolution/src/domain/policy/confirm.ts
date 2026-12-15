/**
 * Tool-entry confirmation policy (28 §5.5; 16b DCR-007 preserved).
 * Only foreground create/delete (archive without absorbed_into) may ask; auto never asks.
 * unavailable (no prompt service/live root agent) proceeds + is reported as a warning.
 */
import { EvolutionError } from '../../shared/errors.ts'

export type ConfirmAction = 'create' | 'archive'
export type ConfirmMode = 'auto' | 'ask' | 'timeout'
export type ConfirmOutcome = 'confirmed' | 'declined' | 'timeout' | 'unavailable'
export type ConfirmRequest = {
  action: ConfirmAction
  skillId: string
  reason?: string
  timeoutSeconds?: number
  mode: 'ask' | 'timeout'
  signal?: AbortSignal
}
export interface ConfirmPort {
  ask(req: ConfirmRequest): Promise<ConfirmOutcome>
}
export interface ConfirmSettings {
  mode: ConfirmMode
  timeoutSeconds: number
  /** Session policy 'never' skips confirmation. */
  sessionPolicy?: 'never' | 'default' | string
  origin?: string
  absorbedInto?: string | null
}
export interface ConfirmEvaluation {
  ask: boolean
  mode: 'ask' | 'timeout'
  timeoutSeconds: number
  reason: 'auto' | 'policy-never' | 'not-foreground' | 'not-eligible' | 'absorbed' | 'ask'
}
export interface ConfirmResolution {
  proceed: boolean
  outcome: ConfirmOutcome | 'skipped'
  warning: 'CONFIRM_UNAVAILABLE' | null
  /** Diagnostics/audit payload (confirmed=false on unavailable). */
  audit: { action?: ConfirmAction; skillId?: string; confirmed: boolean; reason: string }
}

export const DEFAULT_CONFIRM_TIMEOUT_SECONDS = 120

export function normalizeConfirmMode(raw: unknown): ConfirmMode {
  return raw === 'ask' || raw === 'timeout' ? raw : 'auto'
}

export function normalizeTimeoutSeconds(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : DEFAULT_CONFIRM_TIMEOUT_SECONDS
  return Math.max(1, n)
}

/** Pure decision: whether this tool entry should prompt the operator. */
export function evaluateConfirm(settings: ConfirmSettings, action: ConfirmAction, skillId: string, absorbedInto?: string | null): ConfirmEvaluation {
  const mode: 'ask' | 'timeout' = settings.mode === 'timeout' ? 'timeout' : 'ask'
  const timeoutSeconds = normalizeTimeoutSeconds(settings.timeoutSeconds)
  const base = { mode, timeoutSeconds }
  if (settings.mode === 'auto') return { ...base, ask: false, reason: 'auto' }
  if (settings.sessionPolicy === 'never') return { ...base, ask: false, reason: 'policy-never' }
  if (settings.origin !== 'foreground') return { ...base, ask: false, reason: 'not-foreground' }
  if (action !== 'create' && action !== 'archive') return { ...base, ask: false, reason: 'not-eligible' }
  const absorbed = absorbedInto ?? null
  if (action === 'archive' && absorbed !== null && absorbed.length > 0) return { ...base, ask: false, reason: 'absorbed' }
  void skillId
  return { ...base, ask: true, reason: 'ask' }
}

function asDeclinedError(cause: unknown): EvolutionError {
  const e = new EvolutionError('SKILL_CONFIRM_DECLINED', { cause: cause instanceof Error ? cause.message : String(cause) })
  return e
}

/**
 * Resolve confirmation for one tool call. Returns proceed=true for skip/confirmed/unavailable
 * (unavailable carries warning='CONFIRM_UNAVAILABLE' and audit confirmed:false).
 * declined/timeout throw typed errors and never write.
 */
export async function resolveConfirm(input: {
  settings: ConfirmSettings
  action: ConfirmAction
  skillId: string
  reason?: string
  absorbedInto?: string | null
  port?: ConfirmPort
  signal?: AbortSignal
}): Promise<ConfirmResolution> {
  const ev = evaluateConfirm(input.settings, input.action, input.skillId, input.absorbedInto)
  if (!ev.ask) {
    return { proceed: true, outcome: 'skipped', warning: null, audit: { action: input.action, skillId: input.skillId, confirmed: false, reason: ev.reason } }
  }
  if (!input.port) {
    return { proceed: true, outcome: 'unavailable', warning: 'CONFIRM_UNAVAILABLE', audit: { action: input.action, skillId: input.skillId, confirmed: false, reason: 'no-prompt-port' } }
  }
  let outcome: ConfirmOutcome
  try {
    outcome = await input.port.ask({
      action: input.action,
      skillId: input.skillId,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      timeoutSeconds: ev.timeoutSeconds,
      mode: ev.mode,
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    })
  } catch (e) {
    // Platform ASK_* errors / dismissals are treated as declined (never write).
    throw asDeclinedError(e)
  }
  if (outcome === 'confirmed') {
    return { proceed: true, outcome, warning: null, audit: { action: input.action, skillId: input.skillId, confirmed: true, reason: 'confirmed' } }
  }
  if (outcome === 'unavailable') {
    return { proceed: true, outcome, warning: 'CONFIRM_UNAVAILABLE', audit: { action: input.action, skillId: input.skillId, confirmed: false, reason: 'unavailable' } }
  }
  if (outcome === 'timeout') {
    throw new EvolutionError('SKILL_CONFIRM_TIMED_OUT', { skillId: input.skillId, action: input.action, timeoutSeconds: ev.timeoutSeconds })
  }
  throw new EvolutionError('SKILL_CONFIRM_DECLINED', { skillId: input.skillId, action: input.action })
}
