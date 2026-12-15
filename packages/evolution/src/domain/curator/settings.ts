/**
 * Curator settings (28 §6.6; old `curator/settings.ts` semantics): every field read live
 * from the `curator.*` row config at USE time (never cached), numerics clamped once, and the
 * cross-field rule `archiveAfterDays >= staleAfterDays` corrected once (the write-time
 * validator refuses an impossible candidate; the runtime corrects with one warning).
 * Defaults are the old frozen constants (168h interval, 30d stale, 90d archive, 7d
 * quality-warn stale window, 2h idle gate, 2048 tokens, 300s model timeout).
 */
import type { ConfigPort } from '../policy/ports.ts'
import { readProtectedSkillNames } from '../skills/write-shared.ts'

export const CURATOR_DEFAULTS = {
  curatorIntervalHours: 168,
  staleAfterDays: 30,
  archiveAfterDays: 90,
  qualityWarnStaleAfterDays: 7,
  minIdleHours: 2,
  curatorReviewMaxTokens: 2_048,
  curatorReviewTimeoutMs: 300_000,
} as const

/** Old `PROTECTED_BUILTIN_SKILLS`: a builtin name the lifecycle never touches. */
export const PROTECTED_BUILTIN_SKILLS: ReadonlySet<string> = new Set(['plan'])

export interface CuratorSettings {
  enabled: boolean
  autoStart: boolean
  /** Minimum hours between deterministic curation passes. */
  curatorIntervalHours: number
  /** Inactive days before a skill counts as stale. */
  staleAfterDays: number
  /** Inactive days before a stale skill is archived (>= staleAfterDays after correction). */
  archiveAfterDays: number
  /** Age at which a low quality score starts warning (short stale window). */
  qualityWarnStaleAfterDays: number
  /** Idle hours required before an automatic pass runs (0 disables the gate). */
  minIdleHours: number
  /** Let the idle gate open when the activity probe is unavailable. */
  minIdleFailOpen: boolean
  /** Enable the optional LLM nomination pass on top of the deterministic lifecycle. */
  llmReview: boolean
  curatorReviewMaxTokens: number
  curatorReviewTimeoutMs: number
  excludeSkillNames: string[]
  manageUnmanaged: boolean
  pruneBuiltins: boolean
  referencedSkillNames: string[]
  protectedSkillNames: string[]
}

function cfgNumber(config: ConfigPort | undefined, key: string, fallback: number, min: number): number {
  if (config === undefined) return fallback
  const raw = config.get<unknown>(key)
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min) return fallback
  return raw
}

function cfgBool(config: ConfigPort | undefined, key: string, fallback: boolean): boolean {
  if (config === undefined) return fallback
  const raw = config.get<unknown>(key)
  return typeof raw === 'boolean' ? raw : fallback
}

function cfgStrings(config: ConfigPort | undefined, key: string): string[] {
  if (config === undefined) return []
  const raw = config.get<unknown>(key)
  if (!Array.isArray(raw)) return []
  return raw.filter((value): value is string => typeof value === 'string')
}

/** Read + clamp the live curator settings (`archiveAfterDays < staleAfterDays` is raised once). */
export function readCuratorSettings(config: ConfigPort | undefined, warn?: (message: string) => void): CuratorSettings {
  const staleAfterDays = cfgNumber(config, 'curator.staleAfterDays', CURATOR_DEFAULTS.staleAfterDays, 1)
  let archiveAfterDays = cfgNumber(config, 'curator.archiveAfterDays', CURATOR_DEFAULTS.archiveAfterDays, 1)
  if (archiveAfterDays < staleAfterDays) {
    warn?.(`archiveAfterDays (${archiveAfterDays}) < staleAfterDays (${staleAfterDays}); using staleAfterDays as the archive threshold`)
    archiveAfterDays = staleAfterDays
  }
  return {
    enabled: cfgBool(config, 'curator.enabled', true),
    autoStart: cfgBool(config, 'curator.autoStart', true),
    curatorIntervalHours: cfgNumber(config, 'curator.curatorIntervalHours', CURATOR_DEFAULTS.curatorIntervalHours, 1),
    staleAfterDays,
    archiveAfterDays,
    qualityWarnStaleAfterDays: cfgNumber(config, 'curator.qualityWarnStaleAfterDays', CURATOR_DEFAULTS.qualityWarnStaleAfterDays, 1),
    minIdleHours: cfgNumber(config, 'curator.minIdleHours', CURATOR_DEFAULTS.minIdleHours, 0),
    minIdleFailOpen: cfgBool(config, 'curator.minIdleFailOpen', true),
    llmReview: cfgBool(config, 'curator.llmReview', false),
    curatorReviewMaxTokens: cfgNumber(config, 'curator.curatorReviewMaxTokens', CURATOR_DEFAULTS.curatorReviewMaxTokens, 1),
    curatorReviewTimeoutMs: cfgNumber(config, 'curator.curatorReviewTimeoutMs', CURATOR_DEFAULTS.curatorReviewTimeoutMs, 1),
    excludeSkillNames: cfgStrings(config, 'curator.excludeSkillNames'),
    manageUnmanaged: cfgBool(config, 'curator.manageUnmanaged', false),
    pruneBuiltins: cfgBool(config, 'curator.pruneBuiltins', false),
    referencedSkillNames: cfgStrings(config, 'curator.referencedSkillNames'),
    protectedSkillNames: readProtectedSkillNames(config),
  }
}
