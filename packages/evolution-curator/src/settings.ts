/**
 * Curator configuration and settings types (R2-07 split).
 *
 * The interfaces, validated cross-field rule and package-private tunable moved
 * out of the 2.7k-line service file; the service imports them back.
 */
import type { Volatile } from '@deepseek-ai/cordis'

/** Quality-warned skills may turn stale after this many idle days (package-private tunable, P2-8). */
export const DEFAULT_QUALITY_WARN_STALE_AFTER_DAYS = 7

export interface Config {
  enabled?: boolean
  /** Canonical registry id for the due-ness interval. G0/S0.3: the legacy alias
   * `intervalHours` is migration/doctor input only; live rows use `curatorIntervalHours`. */
  curatorIntervalHours?: Volatile<number | undefined>
  staleAfterDays?: Volatile<number>
  archiveAfterDays?: Volatile<number>
  /** Skill-tree root for curator scope/snapshot/archive (D2, v11) — a custom
   * root deployment (review/tool-skill-manage write another tree) must point
   * the curator at the SAME tree or lifecycle decisions land on the default
   * tree and never see the deployed skills. Empty uses skillsRoot(). */
  root?: string
  /** Spend one LLM review pass on stale candidates before the deterministic archive step. */
  llmReview?: Volatile<boolean>
  curatorProvider?: string
  /** Quality-warned skills may turn stale after this many idle days. */
  /** Deployment face since 0.21.0/G5: the quality-warning pair (this window and feedback's
   * threshold) moved to the deployment rows together, so the field is a plain number — no
   * `.volatile()`, no user layer, and the reader must not unwrap a reference that never arrives. */
  qualityWarnStaleAfterDays?: number | undefined
  /** Skip automatic runs while any session was active within this many hours (0 disables). */
  minIdleHours?: Volatile<number>
  /** When true (default), a missing `agents` service is treated as "no active
   * session" (fail-open — the idle gate lets the run proceed); when false the
   * gate fails closed and defers the run until activity can be measured. */
  minIdleFailOpen?: Volatile<boolean>
  /** Skill names excluded from the automated lifecycle. */
  excludeSkillNames?: string[]
  /** Include usage records whose created_by is not 'agent' in lifecycle decisions. */
  manageUnmanaged?: boolean
  /** Archive long-unused bundled skills too (with suppression against re-seeds). */
  pruneBuiltins?: boolean
  /** Static scheduled-task skill references; such skills never auto-transition. */
  referencedSkillNames?: string[]
  /** Start the interval timer on context ready (auto-curation). Default true. */
  autoStart?: boolean
  /** Seconds between host boot and the first automatic schedule check (restart catch-up). */
  bootGraceSeconds?: number
  /** Max tokens for the optional LLM nomination pass. */
  curatorReviewMaxTokens?: Volatile<number>
  /** Timeout (ms) for the optional LLM nomination pass (B-10, v18). */
  curatorReviewTimeoutMs?: Volatile<number>
  /** Structure-health soft body limit (estimated tokens). */
  healthSoftBodyTokens?: Volatile<number>
  /** Deprecated character line; converted once to `healthSoftBodyTokens`. */
  healthSoftBodyChars?: Volatile<number>
  /** Structure-health stamp-density ceiling per KB — see DEFAULT_HEALTH_THRESHOLDS. */
  healthStampDensityPerKb?: Volatile<number>
  /** Structure-health write-ghost floor: patches at/above with zero reads (A2). */
  healthChurnMinPatches?: Volatile<number>
}

/** Curator behaviour a user may change (G3/S3.3). Field names are the CANONICAL
 * parameter ids from the registry, so the settings document, the params output,
 * the doctor report and the cards all spell one name. */
export interface CuratorSettings {
  /** Minimum hours between deterministic curation passes. */
  curatorIntervalHours: number
  /** Inactive days before a skill counts as stale. */
  staleAfterDays: number
  /** Inactive days before a stale skill is archived (>= staleAfterDays). */
  archiveAfterDays: number
  /** Age at which a low quality score starts warning. */
  qualityWarnStaleAfterDays: number
  /** Idle hours required before an automatic pass runs (0 disables the gate). */
  minIdleHours: number
  /** Let the idle gate open when the activity probe is unavailable. */
  minIdleFailOpen: boolean
  /** Enable the LLM nomination pass on top of the deterministic lifecycle. */
  llmReview: boolean
  /** Token budget of the curator LLM review. */
  curatorReviewMaxTokens: number
  /** Wall-clock bound of the curator LLM review. */
  curatorReviewTimeoutMs: number
  /** Body token line the health view judges against. */
  healthSoftBodyTokens: number
  /** Legacy character view of the same line; not used for judgment. */
  healthSoftBodyChars: number
  /** Stamp density per KB that flags log-like content in a body. */
  healthStampDensityPerKb: number
  /** Patches without a read that flag a write-ghost skill. */
  healthChurnMinPatches: number
}

/**
 * The cross-field rule the schema cannot express (A2-17): an archive threshold
 * below the stale threshold makes the engine reactivate stale records instead of
 * archiving them, so a resolved pair that violates it is refused at WRITE time.
 * The runtime keeps its clamp for the carriers this hook never sees (the policy
 * snapshot and the plugin row).
 * @param value - the resolved section the platform hands the owner.
 */
export function validateCuratorSettings(value: Pick<CuratorSettings, 'archiveAfterDays' | 'staleAfterDays'>): void {
  if (value.archiveAfterDays < value.staleAfterDays) {
    throw new Error(`archiveAfterDays (${value.archiveAfterDays}) must be >= staleAfterDays (${value.staleAfterDays})`)
  }
}

/** The policy-snapshot fields this group reads (structural, so core stays a leaf). */
export interface CuratorPolicyFields {
  curatorIntervalHours?: number | undefined
  staleAfterDays?: number | undefined
  archiveAfterDays?: number | undefined
}

/** The section's numeric fields — the ones a malformed (NaN/Infinity) user value must not reach a comparison as-is. */
export type CuratorLiveNumberKey = 'curatorIntervalHours' | 'staleAfterDays' | 'archiveAfterDays' | 'minIdleHours' | 'curatorReviewMaxTokens' | 'curatorReviewTimeoutMs' | 'healthSoftBodyTokens' | 'healthSoftBodyChars' | 'healthStampDensityPerKb' | 'healthChurnMinPatches'

export type CuratorNumericKey = 'curatorIntervalHours' | 'staleAfterDays' | 'archiveAfterDays'
  | 'qualityWarnStaleAfterDays' | 'minIdleHours' | 'curatorReviewMaxTokens'
  | 'curatorReviewTimeoutMs' | 'healthSoftBodyTokens' | 'healthSoftBodyChars' | 'healthStampDensityPerKb'
  | 'healthChurnMinPatches'
