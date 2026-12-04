import { settingsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
/**
 * Deterministic skill lifecycle curator with interval gate and archive.
 * @module @deepseek-ai/dsh-evolution-curator
 */

import type {} from '@deepseek-ai/dsh-evolution-core/io-registry'
import { Context, Service } from '@deepseek-ai/cordis'
import { authorityFrom, homeFenceFrom, withTreeWrite, type SnapshotView } from '@deepseek-ai/dsh-evolution-core'
import type { Fiber, Volatile } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-evolution-platform/values'
import type { ContextFormed } from '@deepseek-ai/dsh-evolution-platform/contract'
// 0.2.x replaced the shared `{ kind: 'plugin', plugin }` source with a merge-extensible
// map: each producer declares its own kind in its own module, and there is no shared
// catch-all plugin kind (llm/src/message.ts:103-115).
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'evolution-curator': { kind: 'evolution-curator' } & ContextFormed
  }
}
import z from '@deepseek-ai/schemastery'
import { CuratorArchivedSkill, EvolutionGateSet, evolutionIoAdapter, SKILL_NAME_RE, DEFAULT_SKILL_LIMITS, policyStageLimits, type PolicyStageFields, DEFAULT_CURATOR_BOOT_GRACE_SECONDS, DEFAULT_CURATOR_REVIEW_MAX_TOKENS, AUTHORING_SPLIT_LINE_CHARS, usageSidecarIoIfV2, liveStoreService } from '@deepseek-ai/dsh-evolution-core'
import { Jobs } from '@deepseek-ai/dsh-evolution-core/jobs'
import { JobDebtBook } from '@deepseek-ai/dsh-evolution-core/job-debts'
import { relatedSkillNames } from '@deepseek-ai/dsh-evolution-core/skills'
import { SystemSkillWriter, skillBodyTarget, skillSupportTarget } from '@deepseek-ai/dsh-evolution-core/skills'
import { type SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'

function anchorExpect(anchor: WriteAnchor): { kind: 'absent' } | { kind: 'present'; version: string } {
  return 'absent' in anchor ? { kind: 'absent' } : { kind: 'present', version: anchor.sha256 }
}

function systemAction(result: SkillWriteResult): SkillActionResult {
  if (!result.ok) return { ok: false, message: result.message }
  return {
    ok: true,
    message: result.message,
    ...(result.noop === true ? { noop: true } : {}),
    ...(result.path === undefined ? {} : { path: result.path }),
    ...(result.normalizedFrontmatterFields === undefined ? {} : { normalizedFrontmatterFields: [...result.normalizedFrontmatterFields] }),
  }
}

/** Shape of one history index file (only the field this reading needs). */
type RawIndex = { versions?: unknown[] }
import { eventsFile, readEvolutionEvents, writeProposalReport, type ProposalView } from '@deepseek-ai/dsh-evolution-core'
import { EXTRACT_PROMPT_HASH } from '@deepseek-ai/dsh-evolution-core/extract'
import { newSkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { foldCuratorFields, loadUsage, mutateUsage, type UsageMap } from '@deepseek-ai/dsh-evolution-core'
import { markerEntryName } from '@deepseek-ai/dsh-evolution-core/skills'
import { emptyRecord, loadSuppressedNames, updateSuppressedNames } from '@deepseek-ai/dsh-evolution-core'
// G2.4/C3: the review ceiling has ONE home (core's DEFAULT_REVIEW_TIMEOUT_MS) — this package used to
// declare its own 120_000 beside it, which the bounds gate reports as a second home of the same number.
import { DEFAULT_CURATOR_MODEL, DEFAULT_REVIEW_TIMEOUT_MS as DEFAULT_CURATOR_REVIEW_TIMEOUT_MS, MAX_TIMER_DELAY_MS, DEFAULT_SOFT_BODY_TOKENS, UPSTREAM_LIMIT_CHARS_PER_TOKEN, usageObserved } from '@deepseek-ai/dsh-evolution-core'
import { lintSkill } from '@deepseek-ai/dsh-evolution-core/skills'
import { newestUnitId, planUnitUndo } from './unit-undo-plan.ts'
import { executeUnitUndo, type UnitUndoSink } from '@deepseek-ai/dsh-evolution-core/write'
import { historyIndexFile, parseHistoryIndex } from '@deepseek-ai/dsh-evolution-core/skills'
import { resolveUnitMembers, staleRouteStubs } from '@deepseek-ai/dsh-evolution-core/write'
import { computeDedupGroups, buildCuratorRunReport, computeLifecycleTransitions, computePrefixClusters, computeQualityScores, computeScopeView, parseCuratorNominations, renderCuratorReportMarkdown, type CuratorConsolidation, type CuratorNominations, type CuratorRunReport, type ScopeView } from '@deepseek-ai/dsh-evolution-core'
import { planUnitUndoAcross, type UnitUndoMember, unitMembersAreComplete } from '@deepseek-ai/dsh-evolution-core/write'
import { parseFrontmatter } from '@deepseek-ai/dsh-evolution-core/skills'
import { type SkillHealthVerdict } from '@deepseek-ai/dsh-evolution-core/skills'
import { evolutionHome, DEFAULT_CURATOR_INTERVAL_HOURS, DEFAULT_MIN_IDLE_HOURS, DEFAULT_STALE_AFTER_DAYS, DEFAULT_ARCHIVE_AFTER_DAYS, clampedNumber, clampOnce, liveBool, unwrapLive, pickWithPolicy, userSetKeys } from '@deepseek-ai/dsh-evolution-core'
import { type SkillActionResult, type SkillWriteResult } from '@deepseek-ai/dsh-evolution-core/skills'
import { DEFAULT_HEALTH_THRESHOLDS, softBodyTokenBudget } from '@deepseek-ai/dsh-evolution-core/skills'
import { INSTANCE_KEYS, sharedHomeAuthority, claimInstance, contentHash, isPresent, isUnknown, paramRowId, probeList, probeText, readNumberParam, releaseInstance, reportTime, reportsSweepLockTarget, sweepReports as sweepRunReports, sessionLastEventTime, transactIo } from '@deepseek-ai/dsh-evolution-core'
import { entryTarget } from '@deepseek-ai/dsh-evolution-core/skills'
import type { SkillVersion } from '@deepseek-ai/dsh-evolution-core/skills'
import { WriteAnchor } from '@deepseek-ai/dsh-evolution-core/skills'
import { CURATOR_PROMPT, CURATOR_DRY_RUN_BANNER, PROMPT_BUNDLE, verifyPromptBundle } from '@deepseek-ai/dsh-evolution-core'
import { blobPath } from '@deepseek-ai/dsh-evolution-core/skills'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { SkillHealthAssessment, SkillHealthThresholds } from '@deepseek-ai/dsh-evolution-core/skills'
import type { CuratorStateRecord } from '@deepseek-ai/dsh-evolution-core/state'
import type { Session } from '@deepseek-ai/dsh-evolution-platform/contract'


/** The runtime service surface the curator's advisory pass consumes. */
interface CuratorLlm {
  available(): boolean
  text(input: {
    readonly purpose: 'evolution-curator'
    readonly route: { readonly provider: string; readonly model: string }
    readonly messages: ReturnType<typeof createUserMessage>[]
    readonly maxTokens: number
    readonly signal?: AbortSignal | undefined
  }): Promise<string>
}

/** Quality-warned skills may turn stale after this many idle days (package-private tunable, P2-8). */

const DEFAULT_QUALITY_WARN_STALE_AFTER_DAYS = 7

/** B-10 (v18): the optional LLM nomination pass gets its own timeout so a
 * hung/unresponsive provider cannot hold the control-plane mutex forever
 * (`run()` never returns; `restore()`/`consolidate()` queue behind it).
 * 120s matches the review subagent default; the 32-bit ceiling is Node's
 * timer-delay limit (`AbortSignal.timeout` throws above it). */
// (the ceiling is core's DEFAULT_REVIEW_TIMEOUT_MS, imported under this name above)
// V27 G2.4: the timer ceiling is the core protocol constant (was a local copy).




declare module '@deepseek-ai/cordis' {
  interface Context {
    evolutionCurator: EvolutionCurator
  }
}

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

/** The policy-snapshot fields this group reads (structural, so core stays a leaf). */
interface CuratorPolicyFields {
  curatorIntervalHours?: number | undefined
  staleAfterDays?: number | undefined
  archiveAfterDays?: number | undefined
}

/** The section's numeric fields — the ones a malformed (NaN/Infinity) user value
 * must not reach a comparison as-is. */
type CuratorLiveNumberKey = 'curatorIntervalHours' | 'staleAfterDays' | 'archiveAfterDays' | 'minIdleHours' | 'curatorReviewMaxTokens' | 'curatorReviewTimeoutMs' | 'healthSoftBodyTokens' | 'healthSoftBodyChars' | 'healthStampDensityPerKb' | 'healthChurnMinPatches'

type CuratorNumericKey = 'curatorIntervalHours' | 'staleAfterDays' | 'archiveAfterDays'
  | 'qualityWarnStaleAfterDays' | 'minIdleHours' | 'curatorReviewMaxTokens'
  | 'curatorReviewTimeoutMs' | 'healthSoftBodyTokens' | 'healthSoftBodyChars' | 'healthStampDensityPerKb'
  | 'healthChurnMinPatches'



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

/** Domain result of one curator pass; lifecycle outcome lives in the contract. */
export interface CuratorRunResult {
  stale: string[]
  archived: string[]
  errors: string[]
  report: CuratorRunReport
  skipped?: string
  /** LLM nominations when the optional review pass is enabled (audit visibility). */
  nominations?: CuratorNominations
}

/**
 * Persisted curator-state record. The base fields are the authoritative
 * `CuratorStateRecord` from evolution-state-storage; `schemaVersion` is an
 * optional on-disk shape marker the storage seam leaves untyped (kept for
 * legacy reads — 0.3.18, E-53).
 */
export type CuratorStateRecordShape = CuratorStateRecord & { schemaVersion?: number }

/**
 * Block LLM-nominated consolidations that would touch a gate-protected name:
 * exclude / referenced / suppressed skills must never merge (neither as the
 * source being archived nor as the umbrella being edited). Mirrors the control
 * plane's `consolidate()` guard; automatic nominations must pass the same gate.
 */
export function gateConsolidations(
  consolidations: CuratorConsolidation[],
  gates: EvolutionGateSet | { exclude?: ReadonlySet<string>; referenced?: ReadonlySet<string>; suppressed?: ReadonlySet<string> },
): CuratorConsolidation[] {
  // Decision B: the same GateSet the lifecycle engine reads - and it now also
  // blocks protected builtins (e.g. `plan`) that the name-set check missed.
  // P3 (v15, verification pending): this gate covers marker/name protection for
  // BOTH directions, but the merge-executor's own marker check is the last
  // line of defence for `into` — `SkillLibrary.consolidate` calls
  // `writeProtection(targetName)` (see skill-store.ts consolidate) and refuses
  // pinned/bundled targets on its own. If that ever stops holding, this is
  // where a `into` marker pre-filter must be added.
  const gateSet = gates instanceof EvolutionGateSet ? gates : new EvolutionGateSet(gates)
  return consolidations.filter(n => !gateSet.isBlocked(n.from) && !gateSet.isBlocked(n.into))
}


/**
 * G5 (in-use protection): which skills are POINTED AT by others, and by whom.
 *
 * Pure: derived from the bodies already in hand, using `relatedSkillNames` — the single reader of
 * that frontmatter field — so this map can never disagree with the catalog or the audit. The value
 * is a Set of SOURCES, not a boolean, because a refusal has to be able to name the referrers.
 * @param contents - skill name to its whole SKILL.md text.
 * @returns target name to the set of skills naming it; targets nobody names are absent.
 */
export function referencedSkillNames(contents: ReadonlyMap<string, string>): Map<string, Set<string>> {
  const referencedBy = new Map<string, Set<string>>()
  for (const [owner, text] of contents) {
    for (const target of relatedSkillNames(text, owner)) {
      const sources = referencedBy.get(target) ?? new Set<string>()
      sources.add(owner)
      referencedBy.set(target, sources)
    }
  }
  return referencedBy
}

/** Control-flow sentinel: the tree generation changed after the scan. */
class TreeAdvancedError extends Error {
  constructor() {
    super('tree generation advanced after the scan')
    this.name = 'TreeAdvancedError'
  }
}

export class EvolutionCurator extends Service {
  // R-P1-1: the store medium (usage/suppressed sidecars via newSkillLibrary and
  // usageSidecarIoIfV2) is chosen in this constructor; wait for the store row's
  // settled activation answer before applying.
  static inject = ['evolutionIo', 'evolutionActivationReady']
  static Config = z.object({
    // N6 (v12): `root` was declared on the interface and consumed by the
    // constructor (D2) but missing from the schema — schema-driven surfaces
    // (doc generation, config guard rails) could not see it.
    root: z.string().default(''),
    enabled: z.boolean().default(true),
    // G1: these twelve fields are the user-writable set (registry tier E3) and carry the
    // volatile marker, so the platform hands the plugin a live reference for each and a
    // committed settings edit reaches the running engine.
    // No .default(): the row layer resolves DEFAULT_CURATOR_INTERVAL_HOURS when
    // the field carries no value.
    curatorIntervalHours: z.number().min(1).volatile(),
    staleAfterDays: z.number().min(1).default(DEFAULT_STALE_AFTER_DAYS).volatile(),
    archiveAfterDays: z.number().min(1).default(DEFAULT_ARCHIVE_AFTER_DAYS).volatile(),
    llmReview: z.boolean().default(false).volatile(),
    curatorProvider: z.string().default('deepseek-official'),
    qualityWarnStaleAfterDays: z.number().min(1).default(DEFAULT_QUALITY_WARN_STALE_AFTER_DAYS),
    // minIdleHours 0 is a legitimate "no idle gate" (the gate guard is `> 0`),
    // so its min is 0; negative values are rejected.
    minIdleHours: z.number().min(0).default(DEFAULT_MIN_IDLE_HOURS).volatile(),
    minIdleFailOpen: z.boolean().default(true).volatile(),
    excludeSkillNames: z.array(z.string()).default([]),
    manageUnmanaged: z.boolean().default(false),
    pruneBuiltins: z.boolean().default(false),
    referencedSkillNames: z.array(z.string()).default([]),
    autoStart: z.boolean().default(true),
    // bootGraceSeconds 0 is a legitimate "no grace" (setTimeout(0)); negative
    // values are rejected. C2 (v15): the 32-bit setTimeout ceiling is enforced
    // at the ASSEMBLY clamp (`field(..., max)`) — the schema stays min-only so
    // NaN/±Infinity keep passing through to the clamp (G3.1 doctrine), while a
    // valid-but-huge number falls back to the default instead of arming a
    // timer Node would fire immediately.
    bootGraceSeconds: z.number().min(0).default(DEFAULT_CURATOR_BOOT_GRACE_SECONDS),
    curatorReviewMaxTokens: z.number().min(1).default(DEFAULT_CURATOR_REVIEW_MAX_TOKENS).volatile(),
    curatorReviewTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_CURATOR_REVIEW_TIMEOUT_MS).volatile(),
    healthSoftBodyTokens: z.number().min(1).volatile(),
    healthSoftBodyChars: z.number().min(1).volatile(),
    healthStampDensityPerKb: z.number().min(1).default(DEFAULT_HEALTH_THRESHOLDS.stampDensityPerKb).volatile(),
    healthChurnMinPatches: z.number().min(1).default(DEFAULT_HEALTH_THRESHOLDS.churnMinPatches).volatile(),
  })

  readonly skills: SkillLibrary
  /** Read-only scope gate for sibling plugins (merge): name blocked by curator sets. */
  async isBlocked(name: string): Promise<boolean> {
    // ONE gate set for siblings too: exclude/referenced/suppressed AND protected builtins.
    // The pre-fix check omitted PROTECTED_BUILTIN_SKILLS, so merge could admit `plan` and only
    // fail at commit (GAP-SEC-01b / P2-7).
    const gates = new EvolutionGateSet({
      exclude: this.excludeSkillNames,
      referenced: this.referencedSkillNames,
      suppressed: await loadSuppressedNames(this.skills.root, this.io),
    })
    return gates.isBlocked(name)
  }
  private readonly io: EvolutionIoLike
  private readonly enabled: boolean
  /** This row's live config (G1 §8.3): its volatile fields are resolved at USE time. */
  private readonly config: Config
  /** S1-C3: one warn per instance when `llmReview` is on but the llm service
   * is absent — the channel silently degrading must be visible at least once. */
  private llmAbsentWarned = false
  private readonly curatorProvider: string
  private readonly excludeSkillNames: ReadonlySet<string>
  private readonly manageUnmanaged: boolean
  private readonly pruneBuiltins: boolean
  private readonly referencedSkillNames: ReadonlySet<string>
  private readonly bootGraceSeconds: number
  /** Keys whose supplied value had to be corrected; each warns once (G3.1). */
  private readonly clampedKeys = new Set<string>()
  /** The clamp warning sink — the LOGIC lives in core's `clampOnce` (S2.9/T3-10), the prefix here. */
  private readonly clampWarn = (message: string): void => { this.ctx.logger.warn('evolution-curator: ' + message) }
  private lastRun = 0
  /** S3c: the one cadence/execution owner; no local timer or queue. */
  private readonly jobs = new Jobs()
  private scheduled = false
  /** B-8 (v18): set by the fiber disposer; a triggered autoCheck must not
   * keep mutating the tree after the plugin was disposed. */
  private disposed = false

  /** B-8 (v18): read the disposal flag through a method. The only assignment
   * lives in the disposer closure, which TypeScript's flow analysis cannot
   * see, so a direct `this.disposed` read narrows to the literal `false` and
   * the runtime check would be reported as dead code by `no-unnecessary-condition`. */
  private isDisposed(): boolean {
    return this.disposed
  }
  private bootCheck: NodeJS.Timeout | undefined
  /** 0.3.18 (E-18): stateless first-run defer fires ONCE per process — the
   * in-memory clock is seeded and later due runs must proceed, or the
   * persisted===null defer repeats forever (no state service to persist). */
  private statelessFirstRunDeferred = false
  /** P2-5 (v14): one-shot warning that the interval baseline is process-only. */
  private statelessStateWarned = false
  /** B3 / G4: the home this instance claimed, plus whether the claim was
   * granted. A non-owning instance schedules nothing and runs nothing. The
   * claim is PER PROCESS (v43 FLOW2-1): another process's holder is invisible
   * here, so `holdsInstance` never proves this instance is alone on the home. */
  private instanceHome = ''
  private holdsInstance = false
  /** B3 / G4: this instance's identity in the claim — pid + short token, so the
   * yielding instance's log line names a concrete holder. */
  private readonly instanceOwner = `evolution-curator[${process.pid}:${randomUUID().slice(0, 8)}]`

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'evolutionCurator')

    // G1: suppress the platform auto-generated page for this row (the family renders
    // its own card). Probed, not assumed: a host without the capability still loads.
    ctx.inject(['settings'], (injected) => {
      const settings = settingsPort(injected)
      if (settings?.configure === undefined) return
      // v46 S1.12b (finding 6-1): the owner argument is what the platform looks the presentation up by.
      // Omitting it registers the suppression on the settings service's own fiber, so a row that
      // re-mounts keeps a dead key and the auto form can return (platform precedent:
      // settings.configure({ auto: false }, plugin.fiber) — settings/src/index.ts:266).
      const disposer = settings.configure({ auto: false }, ctx.fiber)
      if (typeof disposer === 'function') ctx.effect(() => disposer as () => void, 'evolution-curator: settings presentation')
    })
    // v46 S1.12b (finding T3-07): the curator ships model-visible text (its prompt + the dry-run
    // banner). The bundle was only verified by the review package, so a curator-only deployment
    // never checked the digest. Same fail-loud posture as review: refuse to curate rather than run
    // on text whose integrity could not be established.
    if (!verifyPromptBundle(PROMPT_BUNDLE)) {
      throw new Error('dsh-evolution prompt bundle integrity check failed; refusing to run the curator')
    }
    // G2 S3: prefer the platform backend when the deployment mounts it (this covers the reads AND the
    // CAS-backed RMW transact); fall back to the default backend otherwise — contract C2 degradation.
    const baseIo = evolutionIoAdapter(() => ctx.evolutionIo.provider())
    // 0.5.0 (§16.7): the curator's writes (consolidate/archive) and its snapshots
    // honour the same deployment-selected stages as every other writer.
    this.skills = newSkillLibrary({ authority: authorityFrom({ origin: 'background_review' }),
      config,
      io: baseIo,
      ctx: this.ctx,
      limits: {
        ...DEFAULT_SKILL_LIMITS,
        ...policyStageLimits((this.ctx.get('evolutionPolicy') as { get?(): PolicyStageFields } | undefined)?.get?.()),
      },
    })
    // P1-2: the curator's own usage/suppressed RMW must see the v2 domains; the
    // library wrapper only covered the library's private reads/writes.
    this.io = usageSidecarIoIfV2(ctx, baseIo, this.skills.root, {
      home: evolutionHome(),
      fence: homeFenceFrom(ctx),
      service: liveStoreService(ctx),
    }) ?? baseIo
    this.config = config
    this.enabled = config.enabled ?? true
    // G3.1 (0.3.23): numeric config is clamped at assembly so a 0/negative/NaN/
    // ±Infinity value falls back to the package default instead of folding as a
    // "disabled" special value (a 0 interval/stale/archive flag would transition
    // everything; NaN folds as NaN into a comparison). The schema `.min()`/`.min(0)`
    // guards the loader path; this clamp also covers NaN/±Infinity (which
    // schemastery lets through) and direct construction. `minIdleHours` and
    // `bootGraceSeconds` legitimately allow 0; every other numeric field clamps
    // to at least 1. Warn once when a user-supplied value had to be corrected.
    // B3 / G4 (0.3.78): the per-home single-instance contract
    // (core instance-scope.ts). The curator owns <home>/reports and its
    // retention sweep. The claim is a module-scope Map — PER PROCESS — so it
    // keeps two ROWS of this process from running two gate sets and two
    // lifecycle passes over one tree; it does NOT exclude another process.
    // The sweep's cross-process exclusion is the IO write lock retainReports()
    // takes (v43 FLOW2-1). The loser is not an error — it yields: no scheduler,
    // no pass, and a log line naming the holder.
    this.instanceHome = evolutionHome()
    const claim = claimInstance(this.instanceHome, INSTANCE_KEYS.curator, this.instanceOwner)
    this.holdsInstance = claim.granted
    if (!claim.granted) {
      this.ctx.logger.warn(`evolution-curator: this instance YIELDS — ${claim.key} is already held by ${claim.holder} IN THIS PROCESS (the claim is a module-scope Map, so it does not exclude another process); a second curator ROW over one home would run a second gate set and a second lifecycle pass over the same tree. It schedules nothing and every run() returns skipped "instance-held"; the report sweep itself is cross-process locked (v43 FLOW2-1).`)
    }
    this.curatorProvider = config.curatorProvider ?? 'deepseek-official'
    this.excludeSkillNames = new Set(config.excludeSkillNames ?? [])
    this.manageUnmanaged = config.manageUnmanaged ?? false
    this.pruneBuiltins = config.pruneBuiltins ?? false
    this.referencedSkillNames = new Set(config.referencedSkillNames ?? [])
    this.bootGraceSeconds = clampOnce(this.clampedKeys, this.clampWarn, 'bootGraceSeconds', config.bootGraceSeconds, DEFAULT_CURATOR_BOOT_GRACE_SECONDS, 0, 3600)
    // A2-17 (v18): resolve the pair once at construction so a deployment that ships an
    // impossible pair is visible immediately. The correction itself has ONE home —
    // lifecycle(), which resolves the pair at USE time (G1 §8.3: no cached values).
    const archiveAtBoot = this.rowNumber('archiveAfterDays', DEFAULT_ARCHIVE_AFTER_DAYS, 1)
    const staleAtBoot = this.rowNumber('staleAfterDays', DEFAULT_STALE_AFTER_DAYS, 1)
    if (archiveAtBoot < staleAtBoot) {
      this.ctx.logger.warn(`evolution-curator: archiveAfterDays (${archiveAtBoot}) < staleAfterDays (${staleAtBoot}); using staleAfterDays as the archive threshold`)
    }
    // G3/S3.3: the USER layer sits above the deployment carriers. `settings()` is
    // the one reader of this group's behaviour knobs — the user layer first (only
    // for keys the user actually set), then the policy snapshot, then this row —
    // the precedence the design fixes (user > deployment > default). Consumers read
    // it at USE time, so a committed change needs neither a restart nor a watcher.
    // G1 §0.3: the cross-field rule the schema cannot express rides the platform's
    // config waterfall, so a candidate pair the engine could not act on is refused
    // BEFORE the write instead of being stored (precedent:
    // packages/llm/llm-pi-ai/src/index.ts:172-181 — the fiber guard keeps a child
    // fiber's candidate out of this row's decision).
    ctx.on('internal/config', (fiber: Fiber, next: () => unknown) => {
      const value = next()
      if (fiber !== ctx.fiber) return value
      // A volatile row's schema cannot re-parse its own resolved config (the input
      // side is plain numbers, the output side wraps them), so the candidate is judged
      // as written: the shape this rule targets is a write carrying BOTH thresholds.
      // A single-key write stays corrected at USE time by lifecycle(), which owns the
      // one correction and warns there.
      const archive = readNumberParam(value as object, 'archiveAfterDays')
      const stale = readNumberParam(value as object, 'staleAfterDays')
      if (typeof archive === 'number' && typeof stale === 'number') {
        validateCuratorSettings({ archiveAfterDays: archive, staleAfterDays: stale })
      }
      return value
    })
    this.lastRun = Date.now()
    this.ctx.effect(() => {
      return () => {
        this.disposed = true
        this.stop()
        releaseInstance(this.instanceHome, INSTANCE_KEYS.curator, this.instanceOwner)
      }
    }, 'evolution-curator.stop')
    // F2: auto-curation starts with the plugin; the interval gate plus
    // first-run deferral keep a fresh install quiet until the first pass.
    if (config.autoStart ?? true) this.start()
  }

  /**
   * One live numeric row field at USE time (G1 §8.3): the row config carries the
   * platform-resolved layers (schema default < bundle row < profile override) and the
   * field stays a live reference, so a committed edit applies without a watcher.
   * @param key - the canonical registry id of the field.
   * @returns the current plain value, or undefined when nothing supplied one.
   */
  private rowValue(key: CuratorLiveNumberKey): number | undefined {
    return unwrapLive(this.config[key])
  }

  /**
   * One live numeric row field, clamped and warned once (G3.1).
   * @param key - the canonical registry id of the field.
   * @param fallback - the package default a corrected value falls back to.
   * @param min - the smallest value the engine can act on.
   * @param max - the largest value the carrier can hold, when bounded.
   * @returns the value the engine may use.
   */
  private rowNumber(key: CuratorLiveNumberKey, fallback: number, min: number, max?: number): number {
    return clampOnce(this.clampedKeys, this.clampWarn, key, this.rowValue(key), fallback, min, max)
  }

  /**
   * Resolve the health body line in tokens. The token field is primary; the old
   * character field is converted only when no token value exists, so an existing
   * deployment keeps its line without one more stored field.
   * @returns the clamped token line.
   */
  private rowSoftBodyTokens(): number {
    const token = this.rowValue('healthSoftBodyTokens')
    const chars = this.rowValue('healthSoftBodyChars')
    const converted = chars !== undefined && Number.isFinite(chars) && chars >= 1
      ? Math.max(1, Math.round(chars / UPSTREAM_LIMIT_CHARS_PER_TOKEN))
      : undefined
    const target = token ?? converted ?? DEFAULT_SOFT_BODY_TOKENS
    return clampOnce(this.clampedKeys, this.clampWarn, 'healthSoftBodyTokens', target, DEFAULT_SOFT_BODY_TOKENS, 1)
  }

  /**
   * One DEPLOYMENT numeric row field, clamped and warned once.
   *
   * The sibling of {@link rowNumber} for a field with no user layer (no `.volatile()`): it reads
   * the config directly, because unwrapping a reference that never arrives would answer undefined
   * and quietly fall back to the default. The clamp rule is the same one — a malformed value must
   * not reach a comparison or a timer.
   * @param key - the registry id of the field.
   * @param fallback - the package default a corrected value falls back to.
   * @param min - the smallest value the engine can act on.
   * @param max - the largest value the carrier can hold, when bounded.
   * @returns the value the engine may use.
   */
  private plainNumber(key: 'qualityWarnStaleAfterDays', fallback: number, min: number, max?: number): number {
    return clampOnce(this.clampedKeys, this.clampWarn, key, this.config[key], fallback, min, max)
  }

  /**
   * One live boolean row field at USE time.
   * @param key - the canonical registry id of the field.
   * @param fallback - the value used when the deployment supplied none.
   * @returns the current value.
   */
  private rowBoolean(key: 'minIdleFailOpen' | 'llmReview', fallback: boolean): boolean {
    return liveBool(this.config[key], fallback)
  }

  /**
   * This row's resolved values — the base layer of the precedence chain (G1 §8.3).
   * Resolved per call so a user edit is live; every numeric field is clamped.
   * @returns the row layer of the curator's behaviour knobs.
   */
  private rowSettings(): CuratorSettings {
    const number = (key: CuratorLiveNumberKey, fallback: number, min: number, max?: number): number =>
      this.rowNumber(key, fallback, min, max)
    return {
      curatorIntervalHours: number('curatorIntervalHours', DEFAULT_CURATOR_INTERVAL_HOURS, 1),
      staleAfterDays: number('staleAfterDays', DEFAULT_STALE_AFTER_DAYS, 1),
      archiveAfterDays: number('archiveAfterDays', DEFAULT_ARCHIVE_AFTER_DAYS, 1),
      qualityWarnStaleAfterDays: this.plainNumber('qualityWarnStaleAfterDays', DEFAULT_QUALITY_WARN_STALE_AFTER_DAYS, 1),
      minIdleHours: number('minIdleHours', DEFAULT_MIN_IDLE_HOURS, 0),
      minIdleFailOpen: this.rowBoolean('minIdleFailOpen', true),
      llmReview: this.rowBoolean('llmReview', false),
      curatorReviewMaxTokens: number('curatorReviewMaxTokens', DEFAULT_CURATOR_REVIEW_MAX_TOKENS, 1),
      curatorReviewTimeoutMs: number('curatorReviewTimeoutMs', DEFAULT_CURATOR_REVIEW_TIMEOUT_MS, 1, MAX_TIMER_DELAY_MS),
      healthSoftBodyTokens: this.rowSoftBodyTokens(),
      healthSoftBodyChars: number('healthSoftBodyChars', AUTHORING_SPLIT_LINE_CHARS, 1),
      healthStampDensityPerKb: number('healthStampDensityPerKb', DEFAULT_HEALTH_THRESHOLDS.stampDensityPerKb, 1),
      healthChurnMinPatches: number('healthChurnMinPatches', DEFAULT_HEALTH_THRESHOLDS.churnMinPatches, 1),
    }
  }

  /** The policy-snapshot carrier for this group (unmounted service = no policy). */
  private policyFields(): CuratorPolicyFields {
    const policy = this.ctx.get('evolutionPolicy') as { get(): CuratorPolicyFields | undefined } | undefined
    return policy?.get() ?? {}
  }

  /**
   * G3/S3.3 + G1: the ONE reader of the curator's behaviour knobs. Precedence is
   * user > policy snapshot > this row: the row layer already carries the user value
   * (a live field), and {@link userSetKeys} answers whether the user set the key —
   * so an untouched key keeps following the deployment carriers exactly as before.
   * Read at USE time: a committed settings change is live without a restart and
   * without a watcher.
   * @returns the resolved section, every numeric field sanitized.
   */
  private settings(): CuratorSettings {
    const snapshot = this.policyFields()
    const row = this.rowSettings()
    // S2.9 (T3-10): the user-layer key set and the precedence rule are BOTH core functions now —
    // the same two the review side calls — so one policy key cannot resolve two ways. A key the
    // user set wins over the deployment policy (G1 §8.4-A); its VALUE comes from the row config,
    // which already carries the user layer.
    const userSet = userSetKeys(this.ctx, paramRowId('evolution-curator'))
    const pick = <K extends keyof CuratorSettings>(key: K): CuratorSettings[K] =>
      pickWithPolicy(userSet, row, snapshot as Partial<Record<K, CuratorSettings[K]>>, key)
    // A user value arrives as schemastery validated it, and NaN/±Infinity pass
    // that validation (G3.1 doctrine); falling back to the row value keeps a
    // malformed override from folding into a comparison or a timer.
    const number = (key: CuratorNumericKey, min: number, max?: number): number => {
      const lower = row[key]
      return clampedNumber(pick(key), lower, max === undefined ? { min } : { min, max })
    }
    return {
      curatorIntervalHours: number('curatorIntervalHours', 1),
      staleAfterDays: number('staleAfterDays', 1),
      archiveAfterDays: number('archiveAfterDays', 1),
      qualityWarnStaleAfterDays: number('qualityWarnStaleAfterDays', 1),
      minIdleHours: number('minIdleHours', 0),
      minIdleFailOpen: pick('minIdleFailOpen'),
      llmReview: pick('llmReview'),
      curatorReviewMaxTokens: number('curatorReviewMaxTokens', 1),
      curatorReviewTimeoutMs: number('curatorReviewTimeoutMs', 1, MAX_TIMER_DELAY_MS),
      healthSoftBodyTokens: row.healthSoftBodyTokens,
      healthSoftBodyChars: row.healthSoftBodyChars,
      healthStampDensityPerKb: number('healthStampDensityPerKb', 1),
      healthChurnMinPatches: number('healthChurnMinPatches', 1),
    }
  }

  private lifecycle(): { intervalHours: number; staleAfterDays: number; archiveAfterDays: number } {
    const settings = this.settings()
    let archiveAfterDays = settings.archiveAfterDays
    // A7 (audit P2-15): the row and the policy snapshot never pass the settings
    // `validate` hook, and with the engine's archive-bound-first ordering
    // `archiveAfterDays < staleAfterDays` silently skipped the stale stage and
    // archived every idle skill at the short threshold. Same rule, same warn,
    // on this path too.
    if (archiveAfterDays < settings.staleAfterDays) {
      this.ctx.logger.warn(`evolution-curator: archiveAfterDays (${archiveAfterDays}) < staleAfterDays (${settings.staleAfterDays}); using the stale threshold as the archive threshold`)
      archiveAfterDays = settings.staleAfterDays
    }
    return {
      intervalHours: settings.curatorIntervalHours,
      staleAfterDays: settings.staleAfterDays,
      archiveAfterDays,
    }
  }

  start(): void {
    // B3 / G4: a non-owning instance never schedules (the holder ROW owns the
    // home in this process — the claim is per process, v43 FLOW2-1).
    if (!this.holdsInstance) return
    if (this.isDisposed() || !this.enabled || this.scheduled) return
    this.scheduled = true
    // Catch-up check after the boot grace (restart with a due persisted state
    // must not wait a full interval; services mounting during boot must not
    // see a half-built host). The regular hourly cadence keeps the schedule
    // running afterwards. Both go through Jobs, which owns the single-flight
    // slot and the timer. The boot timer is owned by this fiber's effect so a
    // dispose path cannot leave a stray timeout behind (21-02).
    this.ctx.effect(() => {
      const bootCheck = setTimeout(() => {
        this.bootCheck = undefined
        void this.jobs.run('curator', 'home', { run: async () => { await this.autoCheck() } })
      }, this.bootGraceSeconds * 1000)
      bootCheck.unref()
      this.bootCheck = bootCheck
      this.jobs.schedule('curator', 'home', {
        intervalMs: 60 * 60 * 1000,
        run: async () => { await this.autoCheck() },
      })
      return () => {
        if (this.bootCheck === bootCheck) this.bootCheck = undefined
        clearTimeout(bootCheck)
      }
    }, 'evolution-curator.boot-check')
  }

  stop(): void {
    this.jobs.dispose()
    this.scheduled = false
    if (this.bootCheck) clearTimeout(this.bootCheck)
    this.bootCheck = undefined
  }

  /**
   * Pause or resume automatic curation (B-line G2, Hermes `set_paused`
   * parity): the flag is persisted on the curator state record and the
   * `run()` paused gate skips automatic passes while it holds. Manual runs
   * (`ignoreGates`) are unaffected — pause is a soft stop for the scheduler,
   * not a lock on the operator.
   *
   * Pausing on a state-less curator state seeds the record with `lastRunAt:
   * now`, so a later resume re-enters through the interval gate and defers a
   * full cycle instead of firing immediately (first-run defer interaction,
   * kept deliberately: an unattended resume must not auto-run mid-boot).
   */
  async setPaused(paused: boolean): Promise<void> {
    const stateService = this.curatorStateService()
    // H-07: a state-less composition previously fell through the
    // optional chain silently — the pause LOOKED successful (the command
    // surface reports success) but nothing was persisted, and the very next
    // auto-check ran as if never paused. Declare the loss on the logger: the
    // pause is NOT persisted and will not survive the process.
    // OPT-21 (2026-09): the wording now also states the part operators
    // assumed and the code never did — there is NO in-memory paused flag, so
    // on a state-less composition the pause does not apply WITHIN this
    // process either. The next due tick runs a full pass regardless.
    if (!stateService) {
      this.ctx.logger.warn('evolution-curator: curator state service absent — pause NOT effective (not persisted, and this process keeps auto-running; mount the evolution-state stack to pause)')
      return
    }
    // E-16 (S5.5): one atomic read-modify-write instead of the previous
    // load→save pair, so a concurrent run-core bookkeeping write can never
    // interleave a stale load with a newer save (or vice versa).
    await stateService.transactCuratorState(current => ({
      schemaVersion: 1,
      lastRunAt: current?.lastRunAt ?? Date.now(),
      runCount: current?.runCount ?? 0,
      lastSummary: current?.lastSummary ?? (paused ? 'paused' : 'resumed'),
      paused,
    }))
  }

  /** Current persisted curator state (read-only view for /evolution curator status). */
  async status(): Promise<CuratorStateRecordShape | null> {
    const service = this.curatorStateService()
    return (await service?.loadCuratorState()) ?? null
  }

  /**
   * One automatic schedule check. P2-11 (v11): the interval gate is exercised
   * HERE as a cheap pre-check (persisted or in-memory clock) AND again inside
   * run() as the authoritative gate — the docstring no longer claims the two
   * never duplicate; a future interval change must update both.
   *
   * P2-5 (v14): without the `evolution-state` service there is no durable
   * `lastRunAt`, so the baseline degrades to this process's lifetime. That is
   * a supported-but-degraded composition (every shipped bundle mounts the
   * state rows), so the schedule is left as-is and the degradation is
   * surfaced once instead of silently meaning "never runs".
   */
  private async autoCheck(): Promise<void> {
    if (this.isDisposed()) return
    // 0.3.18 (E-7): the unattended tick (boot catch-up / hourly interval) must
    // be self-contained — a transient filesystem error (Windows EBUSY/EPERM,
    // lock contention) inside loadCuratorState/run used to surface as an
    // unhandled rejection and crash the host. Catch, log, persist a failed
    // report (leave a trace), never propagate.
    try {
      const stateService = this.curatorStateService()
      if (stateService === undefined && !this.statelessStateWarned) {
        this.statelessStateWarned = true
        this.ctx.logger.warn(`evolution-curator: evolution-state is not mounted — the curation interval baseline is this process's lifetime only (default interval ${DEFAULT_CURATOR_INTERVAL_HOURS}h), so automatic curation will not fire again until the process has been alive that long. Mount evolution-state (evolution-host/all bundle) for a durable schedule.`)
      }
      const persisted = await stateService?.loadCuratorState()
      if (this.isDisposed()) return
      const last = persisted?.lastRunAt ?? this.lastRun
      if (Date.now() - last >= this.lifecycle().intervalHours * 3_600_000) {
        const result = await this.run()
        if (result.skipped === undefined) {
          if (result.errors.length === 0) await this.clearDebt()
          else await this.recordDebt('curation pass reported ' + String(result.errors.length) + ' error(s): ' + result.errors.slice(0, 3).join('; '))
        }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn(`evolution-curator: automatic check failed: ${reason}`)
      await this.recordDebt(reason)
      try {
        const runId = randomUUID()
        await this.io.writeText(
          join(evolutionHome(), 'reports', `curator-error-${runId}.json`),
          JSON.stringify({ runId, failed: true, error: reason, at: new Date().toISOString() }, null, 2),
        )
      } catch (persistenceError) {
        this.ctx.logger.warn(`evolution-curator: failed to persist auto-check error report: ${persistenceError instanceof Error ? persistenceError.message : String(persistenceError)}`)
      }
      // V4-22: a failing auto-check writes an error report AND must recycle
      // history — otherwise a persistently throwing host accumulates
      // curator-error-*.json unbounded (retention used to run only on success).
      // V5-22: this is the one unprotected call in the recovery path — a
      // provider that throws here (malformed reports listing) must stay
      // observable and NOT become an unhandled rejection (the persistence
      // path above wraps the same class of failure).
      try {
        await this.retainReports()
      } catch (retentionError) {
        this.ctx.logger.warn(`evolution-curator: failed to recycle auto-check error reports: ${retentionError instanceof Error ? retentionError.message : String(retentionError)}`)
      }
    }
  }

  /** The durable debt book, resolved at use time (HMR may replace the service). */
  private debtBook(): JobDebtBook | undefined {
    const service = liveStoreService(this.ctx)()
    return service === undefined ? undefined : new JobDebtBook(service)
  }

  /** Persist one failed auto-check as debt; never mask the original failure. */
  private async recordDebt(message: string): Promise<void> {
    try {
      await this.debtBook()?.record({ kind: 'curator', key: this.instanceHome || 'home', status: 'failed', message })
    } catch (debtError) {
      this.ctx.logger.warn(`evolution-curator: failed to persist job debt: ${debtError instanceof Error ? debtError.message : String(debtError)}`)
    }
  }

  /** A successful pass clears the debt; a failed clear must not fail the pass. */
  private async clearDebt(): Promise<void> {
    try {
      await this.debtBook()?.clear('curator', this.instanceHome || 'home')
    } catch (debtError) {
      this.ctx.logger.warn(`evolution-curator: failed to clear job debt: ${debtError instanceof Error ? debtError.message : String(debtError)}`)
    }
  }

  /**
   * Optional Hermes-curator LLM pass. The model may only NOMINATE pruning and
   * consolidation; every move stays a control-plane operation and each
   * nomination is re-validated against the tree and protected markers before
   * any file move. `dryRun` prepends the report-only banner.
   */
  async recommend(candidates: string[], options: { dryRun?: boolean } = {}): Promise<CuratorNominations> {
    const empty: CuratorNominations = { prunings: [], consolidations: [], warnings: [] }
    if (candidates.length === 0) return empty
    // P2-13 (v15): consume the REAL upstream type instead of a hand-written
    // structural cast — an upstream field rename/signature drift now fails
    // `tsc` at the mirror instead of breaking at runtime after an upgrade.
    // The hand-written shape was: { stream(options: { provider; model;
    // messages: unknown[]; maxTokens }) }.
    const llm = this.ctx.get('evolutionLlm') as CuratorLlm | undefined
    // S1-C3: an absent llm service is an observability event, not a silent
    // empty set — the E-52 discipline ("a silent catch once hid a whole-channel
    // failure behind an empty nomination set") applies equally to the channel
    // that was never mounted. `llmReviewEnabled: true` in the run report would
    // otherwise describe a channel that never fired a single pass.
    if (llm === undefined || !llm.available()) {
      if (!this.llmAbsentWarned) {
        this.llmAbsentWarned = true
        this.ctx.logger.warn('evolution-curator: llmReview is enabled but no llm service is mounted — the LLM nomination channel NEVER runs (every pass degrades to deterministic-only). Mount an llm provider or set llmReview:false.')
      }
      return { ...empty, warnings: [...empty.warnings, 'llm channel absent: no llm service is mounted, the LLM nomination pass did not run'] }
    }
    const policy = this.ctx.get('evolutionPolicy') as { get(): { curatorModel: string } | undefined } | undefined
    const model = policy?.get()?.curatorModel ?? DEFAULT_CURATOR_MODEL
    const clusters = computePrefixClusters(candidates)
    const clusterLines = clusters.length === 0
      ? ['Prefix clusters observed in the candidate list: (none)']
      : [
        'Prefix clusters observed in the candidate list (orientation only — verify against the names above; you may also flag additional clusters):',
        ...clusters.map(cluster => `- '${cluster.key}': ${cluster.members.join(', ')}`),
      ]
    const prompt = [
      options.dryRun ? CURATOR_DRY_RUN_BANNER : '',
      CURATOR_PROMPT,
      '',
      'Stale candidates observed by the deterministic lifecycle scanner:',
      ...candidates.map(name => `- ${name}`),
      '',
      ...clusterLines,
      '',
      'Return a YAML summary with consolidations and prunings lists. Nominate only actions whose archival/merge is clearly safe.',
    ].join('\n')
    const settings = this.settings()
    // B-10 (v18): a hung provider must not hold the control-plane mutex
    // forever; the abort lands in the catch below, and the
    // run/restore/consolidate chain continues.
    // 0.18.1 (S3): hoisted OUT of the `try` so the catch can read the abort
    // evidence off the signal object itself — the family discipline for a
    // timeout (orchestrate.ts:345-352) instead of matching error text — and so
    // "the pass timed out" is told apart from "the provider threw". Hoisting
    // cannot introduce a synchronous throw here: `curatorReviewTimeoutMs` is
    // clamped to [1, MAX_TIMER_DELAY_MS] at the schema (:260) AND the live
    // accessor (:476/:524).
    const llmSignal = AbortSignal.timeout(settings.curatorReviewTimeoutMs)
    try {
      const text = await llm.text({
        purpose: 'evolution-curator',
        route: { provider: this.curatorProvider, model },
        messages: [createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'evolution-curator', form: 'notice', summary: 'curator review' } })],
        maxTokens: settings.curatorReviewMaxTokens,
        signal: llmSignal,
      })
      const parsed = parseCuratorNominations(text)
      return {
        prunings: parsed.prunings.filter(name => candidates.includes(name)),
        // M-1 (v3 audit): consolidations get the same pool filter as prunings —
        // a nomination whose source is NOT a known candidate has no executability
        // authority (the engine runs only names it presented to the model).
        consolidations: parsed.consolidations.filter(item => candidates.includes(item.from)),
        // V6-35 (0.3.36): lenient-parse shape notes flow into the run report —
        // a dropped `mode:` or a section flip stays visible to the operator.
        warnings: parsed.warnings,
      }
    } catch (error) {
      // LLM curation is advisory. The deterministic scanner still owns the
      // decision — but the swallow must be observable (E-52): a silent catch
      // once hid a whole-channel failure behind an empty nomination set.
      // 0.18.1 (S3): "the pass did not complete" is now a DISTINGUISHABLE state
      // rather than an empty nomination set. A bare `return empty` wrote no
      // `nominationsWarnings` — the run report only carries that field when it
      // is non-empty (curator.ts:138/170) — so a timed-out pass and a pass that
      // looked and nominated nothing were the SAME durable record. The failure
      // now rides the channel the report already renders; the deterministic
      // scan and the run/restore/consolidate chain are untouched. The signal is
      // the authority for "timed out" (never the error's text).
      const failure = llmSignal.aborted
        ? `LLM nomination pass timed out after ${settings.curatorReviewTimeoutMs} ms — no nominations this run (NOT "nothing to nominate": the pass did not complete)`
        : `LLM nomination pass failed: ${error instanceof Error ? error.message : String(error)} — no nominations this run (NOT "nothing to nominate": the pass did not complete)`
      this.ctx.logger.warn(`evolution-curator: ${failure}`)
      return { ...empty, warnings: [failure] }
    }
  }

  /** Optional curator-state service (evolution-state-json / storage-domain). */
  /** A2: refresh the medium and hold the cross-process curator-state lease for one RMW. */
  private async withCuratorState<T>(task: () => Promise<T>): Promise<T> {
    const authority = this.ctx.get('evolutionMutationAuthority') as {
      lease: {
        acquire(owner: 'foreground', runId: string): Promise<{ ok: true; token: unknown } | { ok: false }>
        release(token: unknown): Promise<void>
      }
    } | undefined
    let token: unknown
    if (authority !== undefined) {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const acquired = await authority.lease.acquire('foreground', 'curator-state')
        if (acquired.ok) { token = acquired.token; break }
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      if (token === undefined) this.ctx.logger.warn('evolution-curator: curator-state lease busy; a concurrent process may still be writing the record')
    }
    try {
      const state = this.ctx.get('evolutionState') as { reload?: () => Promise<void> } | undefined
      await state?.reload?.()
      return await task()
    } finally {
      if (token !== undefined && authority !== undefined) await authority.lease.release(token)
    }
  }

  private curatorStateService(): {
    loadCuratorState(): Promise<CuratorStateRecordShape | null>
    saveCuratorState(record: CuratorStateRecordShape): Promise<void>
    transactCuratorState(task: (current: CuratorStateRecordShape | null) => CuratorStateRecordShape | null): Promise<void>
  } | undefined {
    const service = this.ctx.get('evolutionState') as {
      loadCuratorState(): Promise<CuratorStateRecordShape | null>
      saveCuratorState(record: CuratorStateRecordShape): Promise<void>
      transactCuratorState(task: (current: CuratorStateRecordShape | null) => CuratorStateRecordShape | null): Promise<void>
    } | undefined
    if (service === undefined) return undefined
    return {
      loadCuratorState: () => this.withCuratorState(() => service.loadCuratorState()),
      saveCuratorState: record => this.withCuratorState(() => service.saveCuratorState(record)),
      transactCuratorState: task => this.withCuratorState(() => service.transactCuratorState(task)),
    }
  }

  /**
   * Full-state snapshot: the skills tree plus the current curator state as an
   * `extras/curator-state.json` side file. Every pre-mutation snapshot in the
   * curator goes through here so a later `restoreSnapshot()` can rewind both
   * the tree and the state (Hermes curator_backup backs up `.curator_state`).
   */
  async snapshotFull(reason = 'pre-mutation'): Promise<string> {
    const stateService = this.curatorStateService()
    const state = await stateService?.loadCuratorState()
    const extras = state === null || state === undefined
      ? []
      : [{ name: 'curator-state.json', content: JSON.stringify(state, null, 2) }]
    return await this.skills.snapshotAll(reason, extras)
  }

  /**
   * Full-state rollback: restore the latest snapshot's tree/sidecars/archive
   * AND the curator state it carried. The pre-rollback safety snapshot keeps
   * the current tree plus current state (as extras), so the rollback itself
   * is reversible.
   */
  async restoreSnapshot(): Promise<SkillActionResult & { extras?: Array<{ name: string; content: string }> }> {
    // B-1/A2-3 (v18): the fourth control-plane mutator joins the SAME promise
    // chain as run()/restore()/consolidate() — a whole-tree rollback + full
    // curator-state write must never interleave with an in-flight run.
    const release = await this.acquireMutex()
    try {
      // PLAN S4.5 (2026-09-16) (audit P2-16): the same instance-claim gate
      // run() applies — a yielding row must not roll the shared tree back
      // under the holder row's in-flight control plane.
      if (!this.holdsInstance) return this.instanceHeldRefusal('restoreSnapshot')
      return await this.restoreSnapshotCore()
    } finally {
      release()
    }
  }

  private async restoreSnapshotCore(): Promise<SkillActionResult & { extras?: Array<{ name: string; content: string }> }> {
    const stateService = this.curatorStateService()
    const currentState = await stateService?.loadCuratorState()
    const extras = currentState === null || currentState === undefined
      ? []
      : [{ name: 'curator-state.json', content: JSON.stringify(currentState, null, 2) }]
    const result = await this.skills.restoreLatestSnapshot(extras)
    if (!result.ok) return result
    const stateExtra = result.extras?.find(extra => extra.name === 'curator-state.json')
    if (stateExtra && stateService) {
      try {
        const snapshot = JSON.parse(stateExtra.content) as CuratorStateRecordShape
        // P1-2: restore rewinds BOOKKEEPING, never the operator's pause. A concurrent
        // setPaused() queued before this transaction must survive; the old whole-record
        // saveCuratorState flattened it back to the snapshot's paused:false.
        await stateService.transactCuratorState(current => ({
          ...(snapshot.schemaVersion === undefined ? {} : { schemaVersion: snapshot.schemaVersion }),
          lastRunAt: snapshot.lastRunAt,
          runCount: snapshot.runCount,
          lastSummary: snapshot.lastSummary,
          paused: current?.paused ?? snapshot.paused,
        }))
      } catch (error) {
        // The tree restore already landed; a failed state write must not turn
        // a completed rollback into an error — but it is observable.
        this.ctx.logger.warn(`evolution-curator: failed to restore curator state: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return result
  }

  private skippedReport(runId: string, startedAt: string): CuratorRunReport {
    return buildCuratorRunReport({
      runId,
      startedAt,
      finishedAt: startedAt,
      staleCandidates: [],
      llmNominations: [],
      archiveCandidates: [],
      archived: [],
      failed: [],
      llmReviewEnabled: this.settings().llmReview,
    })
  }

  /**
   * Run one curator pass. `ignoreGates` skips the interval and idle gates so an
   * explicit `/evolution curator run` always executes (manual-run semantics):
   * `dryRun` computes the lifecycle and the LLM nominations but performs no
   * mutation, reports what WOULD happen, and does not push out the next run.
   * Reentrant calls (autoStart timer + manual command at the same instant) are
   * skipped with an explicit `already-running` outcome.
   */
  async run(options: { ignoreGates?: boolean; dryRun?: boolean } = {}): Promise<CuratorRunResult> {
    // P1 (v16): run() joins the SAME control-plane mutex as restore/consolidate.
    // The skip decision is made on `mutexDepth` BEFORE enqueueing: a manual run
    // arriving behind a queued restore/in-flight run skips (E-7 semantics
    // preserved); a restore arriving behind a run queues (P2-5 semantics).
    // mutexDepth is incremented SYNCHRONOUSLY inside acquireMutex, so this
    // check is atomic with respect to every other entrant's request.
    // B3 / G4: the non-owning instance refuses BOTH automatic and manual passes
    // — mutating the shared tree from a loser ROW is the collision the per-home
    // claim exists to prevent (it is a per-PROCESS claim, v43 FLOW2-1). The
    // report names the outcome.
    if (!this.holdsInstance) {
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport('instance-held', new Date().toISOString()),
        skipped: 'instance-held',
      }
    }
    // G1/1.5 (S7-09): the mutex is no longer taken here, so `mutexDepth` alone no longer answers this
    // question at this point - it stays 0 until the mutation block. `runClaim` is the synchronous claim
    // (set below, cleared in the finally) that keeps the answer honest, and `mutexDepth` still covers the
    // case the docblock describes: a run arriving behind a QUEUED restore/consolidate.
    if (this.runClaim || this.mutexDepth > 0) {
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport('already-running', new Date().toISOString()),
        skipped: 'already-running',
      }
    }
    this.runClaim = true
    // G1/1.5 (S7-09): the mutex no longer wraps the whole pass. It is taken INSIDE runCore, around the
    // mutation block only (see the withTreeWrite call there), so an LLM call, a whole-tree snapshot and
    // every skip return path are outside it - an operator undo/restore no longer waits for a review that
    // is merely thinking. The release still happens before retention (P3 v17).
    try {
      return await this.runCore(options)
    } finally {
      // G1/1.5: release the synchronous claim FIRST, so a run arriving while retention works is not
      // answered `already-running` for work that has already finished.
      this.runClaim = false
      // V4-22: recycle the report history on EVERY run end (success or failure).
      // Previously retention only ran on the successful report-write path, so a
      // host that kept throwing accumulated curator-error-*.json unbounded.
      try {
        await this.retainReports()
      } catch (error) {
        this.ctx.logger.warn(`evolution-curator: failed to retain reports: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * P1 (v16): the control-plane mutex — ONE promise chain serializing run(),
   * restore() and consolidate(). Replaces the v15 draft (`running` flag +
   * `runSettled` polling), which could (a) spin forever on an
   * already-resolved promise while a control-plane mutator held the flag
   * (micro-task starvation: the flag's reset lives behind IO the spun loop
   * never lets run) and (b) let two queued waiters wake into the same idle
   * window and mutate concurrently. Here the chain IS the mutex: an entrant
   * increments `mutexDepth` synchronously (so run()'s skip check sees queued
   * work), awaits the previous tail, and the returned release resolves the
   * tail for the next entrant. Double-release is a no-op.
   *
   * v20 (C-3) cross-layer note: this chain serializes CURATOR operations
   * only. The review subagent channel writes through its own SkillLibrary
   * and shares NO mutex with this service; the cross-layer exclusion is
   * skill-store's per-file write lock + the F-17 marker probe (a destructive
   * mover refuses a directory whose writer lock is alive), so a collision
   * degrades to a recorded failed op + snapshot rollback, never a torn
   * write. Automatic passes are kept out of the session-active window by the
   * min-idle gate — checked pre-run AND re-checked at the commit boundary
   * (v28 G4.2: a session activating mid-run no longer slips past it); a
   * manual run (`ignoreGates`) bypasses both checks and is
   * the one realistic interleave window — documented, accepted (plan v20
   * C-3①). The same statement lives on evolution-review's `reviewInFlight`.
   */
  /** G1/1.5 (S7-09): the synchronous run claim. The mutex is taken later now (around the mutation only),
   * so this is what makes the `already-running` answer atomic with respect to other entrants. It is a
   * CLAIM, not a wait: no polling, so it cannot reintroduce the v15 micro-task starvation the promise
   * chain replaced. */
  private runClaim = false
  private mutexDepth = 0
  private mutexTail: Promise<void> = Promise.resolve()

  /** Resolve the live authority fence at use time; the constructor snapshot is only a fallback. */
  private currentHomeFence(): ReturnType<typeof homeFenceFrom> {
    return homeFenceFrom(this.ctx)
  }

  /** Cross-process tree lock shared with merge runs; curator mutations take it only around apply. */
  private async withMergeTreeLock<T>(body: () => Promise<T>): Promise<T> {
    const fence = this.currentHomeFence()
    if (fence !== undefined) return await fence.run(body)
    const authority = sharedHomeAuthority({ home: evolutionHome() })
    return await authority.runExclusive('tree', body)
  }

  private acquireMutex(): Promise<() => void> {
    this.mutexDepth += 1
    const prev = this.mutexTail
    let releaseMutex!: () => void
    this.mutexTail = new Promise<void>((resolve) => { releaseMutex = resolve })
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      this.mutexDepth -= 1
      releaseMutex()
    }
    return prev.then(() => release)
  }

  /**
   * PLAN S4.5 (2026-09-16) (audit P2-16): the manual control-plane entries
   * (restore/consolidate/restoreSnapshot) honor the same per-home instance
   * claim `run()` checks before every pass. The claim is taken at MOUNT and
   * released at DISPOSE (core/instance-scope.ts), so `holdsInstance` is
   * stable for this instance's lifetime: a single-instance deployment always
   * holds it and every manual entry behaves exactly as before. The refusal
   * fires only on a YIELDING second row of one process, whose manual mutation
   * would otherwise race the holder row's in-flight run over the same tree —
   * this instance's control-plane mutex cannot see the holder's chain. The
   * shape is the plain `SkillActionResult` failure the command face already
   * renders through `err(result.message)` — no new error type — and the
   * leading `instance-held` token names the same outcome run() reports via
   * its `skipped` field.
   */
  private instanceHeldRefusal(operation: string): SkillActionResult {
    return {
      ok: false,
      message: `instance-held：本 curator 行已把每 home 的占用权让给本进程的另一 curator 行。为保证持有行是唯一的控制面写入方，${operation} 与 run() 一并被拒绝（请在持有它的那一行上运行）。`,
    }
  }

  private async runCore(options: { ignoreGates?: boolean; dryRun?: boolean } = {}): Promise<CuratorRunResult> {
    const { ignoreGates = false, dryRun = false } = options
    const startedAt = new Date().toISOString()
    const runId = randomUUID()
    const stateService = this.curatorStateService()
    const lifecycle = this.lifecycle()
    const settings = this.settings()
    // Normalize "no state service" onto "no persisted state" (rc.42 audit
    // P1-7): with the service missing, `persisted` used to stay undefined, the
    // first-run defer never fired (`persisted === null`) and the interval gate
    // compared NaN — the curator ran immediately on a fresh install.
    const persisted = (await stateService?.loadCuratorState()) ?? null
    // Paused gate (B-line G2, Hermes `should_run_now` order: enabled → paused →
    // interval): an operator pause is a soft stop for AUTOMATIC passes only —
    // `ignoreGates` (the manual /evolution curator run semantics) still executes.
    if (!ignoreGates && persisted?.paused === true) {
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport(runId, startedAt),
        skipped: 'paused',
      }
    }
    if (!ignoreGates && persisted && Date.now() - persisted.lastRunAt < lifecycle.intervalHours * 3_600_000) {
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport(runId, startedAt),
        skipped: 'interval',
      }
    }
    if (!ignoreGates && settings.minIdleHours > 0 && this.recentSessionActive()) {
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport(runId, startedAt),
        skipped: 'active-session',
      }
    }
    // First-sight defer (Hermes `should_run_now` parity): a fresh install with
    // no persisted state seeds the clock and defers instead of running — the
    // interval baseline must start now, not at process construction.
    // 0.3.18 (E-18): in a STATELESS composition (no state service) nothing was
    // persisted AND `this.lastRun` stayed stale, so every hourly tick re-entered
    // the defer — the automatic pass never ran (the docstring's in-memory clock
    // fallback was contradicted by the implementation). Advance the in-memory
    // baseline here so the NEXT tick compares against a fresh clock.
    if (!ignoreGates && persisted === null && (stateService !== undefined || !this.statelessFirstRunDeferred)) {
      if (stateService) {
        // v20 (C-4): best-effort like every other run-side persistence (see
        // the C1 discipline on the bookkeeping transact below) — a transient
        // state-storage failure must not turn the first-run DEFER into a
        // thrown run. Nothing advanced here, so the next tick simply re-enters
        // this branch and retries the seed.
        // PLAN S4.5 (2026-09-16) (audit P2-17): seed through the SAME atomic
        // transactCuratorState the final bookkeeping uses (the E-16/S5.5
        // rationale). The old whole-record saveCuratorState wrote a full
        // record built from a "no record" snapshot, so a setPaused(true) that
        // landed between our load and our write was silently flattened back
        // to paused:false. Write only when the record is STILL absent — a
        // task returning null keeps the current record (both state providers'
        // contract) — so a concurrent operator pause survives the defer.
        try {
          await stateService.transactCuratorState(current => current === null
            ? {
              schemaVersion: 1,
              lastRunAt: Date.now(),
              runCount: 0,
              lastSummary: 'first-run-deferred',
              paused: false,
            }
            : null)
        } catch (error) {
          this.ctx.logger.warn(`evolution-curator: failed to persist the first-run baseline: ${error instanceof Error ? error.message : String(error)}`)
        }
      } else {
        this.lastRun = Date.now()
        this.statelessFirstRunDeferred = true
      }
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport(runId, startedAt),
        skipped: stateService ? 'first-run-deferred' : 'first-run-deferred(stateless)',
      }
    }
    const root = this.skills.root
    // R2-02: bind this pass to the tree generation it scanned. A whole-tree
    // restore/rollback between scan and apply bumps the generation; applying
    // the old scan would reintroduce what the operator just rolled back.
    const epochAtScan = this.skills.treeEpoch()
    const rawUsage: UsageMap = await loadUsage(root, this.io)
    // Dry-run computes on clones so the persisted lifecycle state is untouched.
    const usage: UsageMap = dryRun ? new Map([...rawUsage].map(([name, record]) => [name, { ...record }])) : rawUsage
    // A2-4 (v18): the lifecycle state each name had at RUN START — the
    // transitions engine below mutates `usage` in place, so this snapshot is
    // the only basis the fold can compare-and-set against.
    const runStartStates = new Map([...usage].map(([name, record]) => [name, record.state as string]))
    // v21 (L-4): B-8 mid-run gate. Dispose used to only clear the TIMER — an
    // in-flight pass kept mutating the tree (snapshot, archive, consolidate)
    // for minutes after unload, emitting through a dead fiber. Checked at the
    // mutation boundaries below; before THIS gate nothing has landed, so an
    // empty early return stays safe. The warn keeps the abort cause observable
    // (v23 BR-2: the report's `failed` filter cannot carry a free-form abort
    // message, so the log line is the only place the reason appears).
    if (this.isDisposed()) {
      this.ctx.logger.warn('evolution-curator: run aborted before the archive phase (plugin disposed mid-run)')
      return {
        stale: [], archived: [], errors: ['run aborted: evolution-curator was disposed mid-run'],
        report: this.skippedReport(runId, startedAt),
        skipped: 'disposed',
      }
    }
    // v29 CUR-05: the snapshot moved BELOW the min-idle re-check — it is the
    // rollback insurance for the mutation phase and a report field, nothing
    // between here and there needs it, and a session-blocked run no longer
    // mints an orphan `pre-curator-run` snapshot that churns the 5-slot
    // retention window.
    const suppressedNames = new Set(await loadSuppressedNames(root, this.io))
    // One GateSet instance per run (decision B) shared by the lifecycle
    // engine and the merge-nomination gate below.
    const gates = new EvolutionGateSet({
      exclude: this.excludeSkillNames,
      referenced: this.referencedSkillNames,
      suppressed: suppressedNames,
    })
    const { bundledNames, treeNames, resetToActive } = await this.seedBaseline(usage)
    // P2-5: near-duplicate groups join the recommendation candidate pool —
    // the deterministic scanner sees idle names, only the LLM sees overlap.
    // G1/1.7 (S7-01): ONE listing for names AND contents. This loop used to read every skill a second
    // time (`skills.read(name)`) right after the listing that produced `treeNames`, and the pair of
    // listings below read the same directories again. `list({withContent: true})` answers both at once,
    // so the recommend phase stops paying a read per skill on top of the listing it already did.
    const listed = await this.skills.list({ withContent: true })
    const contents = new Map<string, string>()
    for (const summary of listed) {
      if (summary.content) contents.set(summary.name, summary.content)
    }
    // G5: a skill that other skills POINT AT must not be nominated either — the F-331 reasoning one
    // step further: archiving a referenced skill breaks its referrers.
    const referencedBy = referencedSkillNames(contents)
    // F-331: the consolidation candidate pool must exclude marker-protected
    // skills (pinned/bundled/hub-installed). Nominating them into the LLM pool
    // is guaranteed to fail at the execution gate and only adds fixed report
    // noise — M-3 narrowed the PRUNING pool; this is the consolidation
    // counterpart.
    const protectedNames = await this.protectedNameMap()
    // S7-05 (G0/0.7): the scan is budget-bounded (quality.ts:203). Its result carries a truncation
    // flag; reading only `.groups` treated a PARTIAL sweep as a complete one - and because the
    // budget is spent in name order, what goes missing is the tail, not a random sample. The
    // candidate pool still consumes the same groups (behaviour unchanged); the flag now travels
    // into the run report so a reader cannot mistake "not found" for "does not exist".
    const dedupScan = computeDedupGroups({ contents })
    const dedupMembers = [...new Set(
      dedupScan.groups.filter(group => group.length >= 2).flat(),
    )].filter(name => !protectedNames.has(name) && !referencedBy.has(name))
    // Score BEFORE the lifecycle transitions (rc.42 audit P1-2): the transition
    // engine reads `quality_warn` to apply the shorter quality-warn stale
    // window, so it must see THIS run's freshly computed scores — the old
    // order (transitions → scoring) applied last run's warn state and delayed
    // the quality-warn stale path by a full curator cycle.
    await this.scoreTree(usage, treeNames, contents)
    // V9-02 (0.3.50): pass protectedNames into the transition engine — V8-14
    // wired the core signature and the scope view, but the PRODUCTION run
    // call stayed 4-argument, so marker-protected agent skills still entered
    // the archive candidates and produced the failed-step noise the 0.3.47
    // CHANGELOG declared gone.
    const result = computeLifecycleTransitions(usage, {
      staleAfterDays: lifecycle.staleAfterDays,
      archiveAfterDays: lifecycle.archiveAfterDays,
      qualityWarnStaleAfterDays: settings.qualityWarnStaleAfterDays,
      excludeSkillNames: this.excludeSkillNames,
      manageUnmanaged: this.manageUnmanaged,
      pruneBuiltins: this.pruneBuiltins,
      bundledNames,
      suppressedNames,
      referencedSkillNames: this.referencedSkillNames,
    }, new Date(), gates, protectedNames)
    // P1-10 (v38): this pool is rendered line by line into the LLM prompt, so a
    // hand-edited sidecar key outside the skill charset must never reach it.
    const recommendPool = [...new Set([...result.markStale, ...dedupMembers])]
      .filter(name => SKILL_NAME_RE.test(name))
    const nominations = settings.llmReview
      ? await this.recommend(recommendPool, { dryRun })
      : { prunings: [], consolidations: [], warnings: [] as string[] }
    // Automatic merge nominations must pass the same gates as the control
    // plane: excluded/referenced/suppressed skills are never merged (source
    // or target), even when the LLM nominates them. Prunings additionally
    // keep the deterministic stale pool only (M-3, v3 audit): the dedup
    // members joined the pool for CONSOLIDATION inputs, not for pruning —
    // an active, non-stale skill must never be archivable via LLM nomination.
    const gatedNominations = {
      ...nominations,
      prunings: nominations.prunings.filter(name => result.markStale.includes(name)),
      consolidations: gateConsolidations(nominations.consolidations, gates),
    }
    const llmNominations = gatedNominations.prunings
    const archiveCandidates = [...new Set([...result.archive, ...llmNominations])]
    // v28 G4.2 (CUR-02): the min-idle gate was evaluated once, before a run
    // window that can span the LLM recommend() timeout (~120s). A session that
    // became active AFTER that check was invisible, so the automatic pass
    // could archive a skill the in-flight review was still writing against —
    // contradicting the cross-layer invariant both files document. Re-check at
    // the commit boundary; a hit skips the pass with the same structured shape
    // as the pre-run gate (one agents.list of cost, nothing applied).
    if (!ignoreGates && settings.minIdleHours > 0 && this.recentSessionActive()) {
      // v29 CUR-04: persist the seeded usage baseline even though the pass is
      // skipped. `seedBaseline` stamped fresh `created_at` anchors for skills
      // absent from the sidecar; discarding them made a busy host (every tick
      // inside minIdleHours) re-seed a NEWER created_at on every attempt, so
      // those skills could never reach staleAfterDays. Set-if-absent only —
      // existing on-disk records are untouched. Best-effort: a persist failure
      // downgrades to a warn (the next run re-seeds identically).
      if (!dryRun) {
        try {
          await mutateUsage(root, this.io, (map) => {
            for (const [name, record] of usage) {
              if (!map.has(name)) map.set(name, { ...record })
            }
          }, { ...(this.currentHomeFence() === undefined ? {} : { fence: this.currentHomeFence() }) })
        } catch (error) {
          this.ctx.logger.warn(`evolution-curator: failed to persist the seeded usage baseline on a session-blocked run (${error instanceof Error ? error.message : String(error)})`)
        }
      }
      // No `pre-curator-run` snapshot on the blocked path (v29 CUR-05): the
      // report simply carries none, matching the other pre-run gate skips.
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport(runId, startedAt),
        skipped: 'active-session',
      }
    }
    if (this.skills.treeEpoch() !== epochAtScan) {
      // The scan is already stale before any snapshot or mutation. Do not mint
      // a snapshot for a pass that cannot apply.
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport(runId, startedAt),
        skipped: 'superseded',
      }
    }
    const snapshotPath = dryRun ? undefined : await this.snapshotFull('pre-curator-run')
    // OPT-18 (2026-09): post-snapshot re-check of the same min-idle gate. The
    // v28 G4.2 commit-boundary check above runs BEFORE `snapshotFull` — a
    // whole-tree copy of unbounded duration — so a session activating DURING
    // the snapshot still slipped into the mutation phase against a review
    // that may be mid-flight. The re-check closes that residual window; the
    // already-taken snapshot is retained and pruned by the usual rotation.
    // The seeded usage baseline is persisted here too (v29 CUR-04 rationale:
    // discarding it would re-seed a NEWER created_at on every blocked attempt).
    if (!ignoreGates && settings.minIdleHours > 0 && this.recentSessionActive()) {
      if (!dryRun) {
        try {
          await mutateUsage(root, this.io, (map) => {
            for (const [name, record] of usage) {
              if (!map.has(name)) map.set(name, { ...record })
            }
          }, { ...(this.currentHomeFence() === undefined ? {} : { fence: this.currentHomeFence() }) })
        } catch (error) {
          this.ctx.logger.warn(`evolution-curator: failed to persist the seeded usage baseline on a session-blocked run (${error instanceof Error ? error.message : String(error)})`)
        }
      }
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport(runId, startedAt),
        skipped: 'active-session',
      }
    }
    // G1/1.5 (S7-09): the typed critical section. `apply` is bound OUT HERE, so the callback body never
    // names `this` / io / llm (rule N40 checks exactly that), and only this block holds the control-plane
    // mutex. Everything above it - the scan, the recommendation LLM call, the whole-tree snapshot - runs
    // unlocked, which is what the item is about.
    const apply = this.applyMutations.bind(this)
    const sectionView: SnapshotView = {
      names: [...treeNames],
      read: async (name: string) => {
        const listed = await this.skills.list({ withContent: true })
        return listed.find(entry => entry.name === name)?.content
      },
      writeSkill: async (name: string, content: string) => {
        const current = await this.skills.read(name)
        const outcome = await new SystemSkillWriter(this.skills).apply({
          origin: 'background_review',
          ops: [{
            kind: 'write',
            target: skillBodyTarget(name),
            content,
            expect: current === null ? { kind: 'absent' } : { kind: 'present', version: contentHash(current) },
            ...(current === null ? { create: false } : {}),
          }],
        })
        if (!outcome.ok) throw new Error(outcome.message)
      },
      note: (text: string) => { this.ctx.logger.info('evolution-curator: ' + text) },
    }
    const applied = await withTreeWrite(
      () => this.acquireMutex(),
      sectionView,
      async () => this.withMergeTreeLock(() => {
        // Re-check under the control-plane mutex and the merge tree lock: a
        // restore that landed after the snapshot must invalidate this pass.
        if (this.skills.treeEpoch() !== epochAtScan) throw new TreeAdvancedError()
        return apply({
          dryRun,
          archiveCandidates,
          nominations: gatedNominations,
          treeNames,
          usage,
          bundledNames,
          suppressedNames,
          root,
          recommendPool: new Set(recommendPool),
          // rc.72 H-1: the lifecycle pair folds only for names this run changed —
          // the transitions engine mutates the snapshot (state='stale'/'archived'/
          // 'active'), and a concurrent curator run's archive/restore must never be
          // reverted by a stale snapshot.
          // v31 SNAP-02: the seedBaseline archived→active resets are THIS run's
          // durable changes — folding them (CAS expected 'archived' == disk
          // 'archived') makes the stranding self-heal reach the sidecar instead
          // of dying with the run's memory.
          stateOwned: new Set([...result.transitions.map(t => t.name), ...archiveCandidates, ...resetToActive]),
          // A2-4 (v18): the CAS basis for the lifecycle fold (see runStartStates).
          runStartStates,
          failedFrom: new Map(result.transitions.filter(t => t.to === 'archived').map(t => [t.name, t.from as 'active' | 'stale'])),
        })
      }),
    ).catch(error => {
      if (error instanceof TreeAdvancedError) return undefined
      throw error
    })
    if (applied === undefined) {
      return {
        stale: [], archived: [], errors: [],
        report: this.skippedReport(runId, startedAt),
        skipped: 'superseded',
      }
    }
    const { archivedSkills, errors, consolidated } = applied
    // v28 G4.1 (CUR-01): a disposed mid-run must not anchor the durable
    // schedule as if the pass had completed — the aborted-run bookkeeping used
    // to push lastRunAt a full intervalHours (default 168h) into the future,
    // so the skipped work was never re-run. The rerun is idempotent (E-15);
    // an aborted pass leaves lastRun/lastRunAt/runCount untouched.
    const runAborted = errors.some(error => error.startsWith('run aborted'))
    if (!dryRun && !runAborted) this.lastRun = Date.now()
    const finishedAt = new Date().toISOString()
    // 0.5.0 V1 (design §16.6-④): the retention policy decides whether the report
    // may claim "nothing expired" — under `prune` the entries are gone by
    // definition, so the field is passed only for the reporting policy.
    const wouldPrune = this.skills.archiveRetentionPolicy() === 'report'
      ? await this.skills.expiredArchives()
      : undefined
    const report = buildCuratorRunReport({
      runId,
      startedAt,
      finishedAt,
      dryRun,
      ...(wouldPrune === undefined ? {} : { wouldPrune }),
      staleCandidates: result.markStale,
      llmNominations,
      archiveCandidates,
      archived: archivedSkills,
      failed: [...new Set([...archiveCandidates, ...gatedNominations.consolidations.map(item => item.from)])]
        .filter(name => errors.some(error => error.startsWith(`${name}:`)))
        .map((name) => {
          const error = errors.find(item => item.startsWith(`${name}:`))
          return { name, reason: error?.slice(name.length + 2) ?? 'unknown' }
        }),
      // V27 CUR-2: the report used to keep only the skill-attributable failures,
      // so a run that was cut short wrote `failed: 0` and the digest read as a
      // clean run while `errors` (in memory) said otherwise. Run-level facts now
      // have their own fields: the abort reason and every error that names no
      // skill.
      ...(() => {
        const attributed = new Set([...archiveCandidates, ...gatedNominations.consolidations.map(item => item.from)])
        const loose = errors.filter(error => ![...attributed].some(name => error.startsWith(`${name}:`)))
        const abort = loose.find(error => error.startsWith('run aborted'))
        return {
          ...abort === undefined ? {} : { aborted: abort.slice('run aborted: '.length) },
          ...loose.length === 0 ? {} : { unattributed: loose },
        }
      })(),
      consolidated,
      ...snapshotPath === undefined ? {} : { snapshotPath },
      llmReviewEnabled: settings.llmReview,
      // V6-35 (0.3.36): lenient-parse notes (mis-placed mode / section flip)
      // surface in the run report instead of a silent shape change.
      ...gatedNominations.warnings.length > 0 ? { nominationsWarnings: gatedNominations.warnings } : {},
      ...dedupScan.truncated ? { scanWarnings: ['dedup scan truncated at the pair-comparison budget - the candidate pool is a PARTIAL result: the budget is spent in name order, so the tail was never examined'] } : {},
    })
    // G3b: cross-index orphan landmarks -- a REPORT-ONLY reading (no gate, no verdict). Jumpable
    // <=> the owner skill exists AND its index still holds the unit id. Indexes load from the
    // history layout, never by scanning skill directories.
    const routeStubs = await (async () => {
      const history = join(this.skills.root, '.history', 'skills')
      const listed = await probeList(this.io, history)
      if (!isPresent(listed)) return { skills: 0, stubs: 0, reason: 'index-root-absent', detail: [] as readonly { skill: string; v: number; owner: string; reason: string }[] }
      const indexes = new Map<string, unknown[] | null>()
      for (const name of listed.value) {
        const probe = await probeText(this.io, join(history, name, 'index.json'))
        if (!isPresent(probe)) { indexes.set(name, null); continue }
        try { indexes.set(name, ((JSON.parse(probe.value) as RawIndex).versions) ?? null) } catch { indexes.set(name, null) }
      }
      const detail = staleRouteStubs(indexes as never).map(
        (stub: { skill: string; v: number; owner: string; reason: string }) =>
          ({ skill: stub.skill, v: stub.v, owner: stub.owner, reason: stub.reason }),
      )
      return { skills: indexes.size, stubs: detail.length, reason: 'ok', detail }
    })()
    ;(report as { routeStubs?: typeof routeStubs }).routeStubs = routeStubs
    const reportsRoot = join(evolutionHome(), 'reports')
    try {
      await this.io.writeText(join(reportsRoot, `curator-${runId}.json`), JSON.stringify(report, null, 2))
      // Human-readable digest alongside the JSON (G6); pruned with the same
      // retention pass below.
      await this.io.writeText(join(reportsRoot, `curator-${runId}.md`), renderCuratorReportMarkdown(report))
    } catch (error) {
      // Report persistence is best-effort; curation decisions already landed.
      this.ctx.logger.warn(`evolution-curator: failed to persist report ${runId}`)
      this.ctx.logger.warn(error)
    }
    // Decision visibility: when the LLM merge channel is off and candidates
    // exist, say so in the state summary instead of hiding the default-choice
    // consequences (deterministic archive only).
    const llmHint = !settings.llmReview && result.markStale.length > 0
      ? ' (llmReview: off - deterministic archive only; set llmReview: true for the LLM merge channel)'
      : ''
    // OPT-20 (2026-09): count EXECUTED merges (the same list the JSON report
    // carries), not gate-passed nominations — refused/failed consolidations
    // were counted here, so curator status overstated executed merges while
    // the report told the truth.
    const summary = `${dryRun ? 'dry-run' : 'auto'}: stale:${result.markStale.length} archived:${archivedSkills.length} consolidated:${consolidated.length}${llmHint}`
    // Preserve an operator pause (rc.43 G2 regression fix): the paused gate
    // read `persisted` at run start, but the operator may pause while this
    // pass is in flight — and a manual run is ALLOWED while paused. Either
    // way the run's bookkeeping write must not clear the flag. E-16 (S5.5):
    // the whole read → transform → write now runs as ONE atomic
    // transactCuratorState, and `current` is the value at its queue slot, so a
    // concurrent setPaused's update is never overwritten by a stale snapshot.
    // C1 (v15): best-effort like every other run-side persistence (report/
    // suppressed/usage all catch) — a state-storage failure must not turn the
    // already-landed mutations into a thrown run; the cost is a missing
    // runCount tick and a repeat tick next hour (E-15 makes the rerun
    // idempotent), instead of an unhandled run failure.
    try {
      await stateService?.transactCuratorState((current) => {
        const pausedNow = current?.paused ?? false
        return {
          schemaVersion: 1,
          // E-51 (S5.6): a fresh-install manual run must anchor the interval
          // baseline at the run's OWN time, not the process-construction clock
          // (`this.lastRun`); take Date.now() at the save point. A dry-run is a
          // preview: it must not push the next scheduled pass out.
          // v28 G4.1 (CUR-01): an aborted run anchors at the PREVIOUS pass
          // and does not tick runCount — the skipped work must be re-runnable
          // at the next check, not a full interval later.
          // A7 (audit P2-16): "previous pass" is the TRANSACT baseline
          // (`current`), falling back to the run-start read (`persisted`) —
          // the run-start read alone let an aborted run in one process rewind
          // the anchor another process had already advanced on the shared
          // home, scheduling one duplicate (idempotent) pass.
          lastRunAt: dryRun || runAborted ? (current?.lastRunAt ?? persisted?.lastRunAt ?? this.lastRun) : Date.now(),
          runCount: dryRun || runAborted ? (current?.runCount ?? persisted?.runCount ?? 0) : (current?.runCount ?? 0) + 1,
          lastSummary: summary,
          paused: pausedNow,
        }
      })
    } catch (error) {
      this.ctx.logger.warn(`evolution-curator: failed to persist run bookkeeping: ${error instanceof Error ? error.message : String(error)}`)
    }
    return {
      stale: result.markStale,
      archived: archivedSkills.map(item => item.name),
      errors,
      report,
      ...settings.llmReview ? { nominations: gatedNominations } : {},
    }
  }

  /**
   * Seed baseline records for tree skills the sidecar has not seen yet, so
   * their inactivity clock starts now (first-sight defer) and bundled skills
   * become known candidates only when prune-builtins opts them in. Also
   * returns the full active tree names for nomination validation.
   */
  private async seedBaseline(usage: UsageMap): Promise<{ bundledNames: Set<string>; treeNames: Set<string>; resetToActive: Set<string> }> {
    const bundledNames = new Set<string>()
    const treeNames = new Set<string>()
    // v31 SNAP-02: names whose record said `archived` while their directory is
    // LIVE in the tree — the reset must reach the sidecar (see the fold below)
    // or the stranding it heals persists forever.
    const resetToActive = new Set<string>()
    for (const summary of await this.skills.list()) {
      treeNames.add(summary.name)
      if (!usage.has(summary.name)) usage.set(summary.name, emptyRecord())
      if (await this.skills.isBundled(summary.name)) bundledNames.add(summary.name)
      // The marker is the factual source for pinning; mirror it BOTH ways onto
      // the usage record before the lifecycle gate reads it (a marker or a
      // stale mirrored `pinned: true` used to diverge from the gate).
      const record = usage.get(summary.name)
      // v30 SNAP-01: a record must never stay `archived` while its directory
      // is LIVE in the tree. That shape arises from the snapshot/mover races
      // (a mixed-generation rollback restores the tree while the sidecar
      // record reads archived) and from any missed archive-move; the lifecycle
      // engine excludes archived records from every candidate pool, so the
      // skill was stranded forever — never staled, scored, or nominated — and
      // E-15 heals only the inverse (record-active/dir-missing). Reset the
      // pair and let the lifecycle re-evaluate the skill normally.
      if (record?.state === 'archived') {
        record.state = 'active'
        record.archived_at = null
        resetToActive.add(summary.name)
      }
      if (record) record.pinned = await this.skills.isPinned(summary.name)
    }
    return { bundledNames, treeNames, resetToActive }
  }

  /**
   * F13 six-factor quality scoring, persisted onto the usage records.
   * P1-1 (v15): these are the CURATOR-owned fields (`quality_score`/
   * `quality_warn`) — this method must never touch the feedback-owned
   * `feedback_*` pair (the lifecycle engine reads the union of both warn
   * flags, so overwriting feedback here is what used to make negative
   * feedback decision-irrelevant; field ownership on `UsageRecord`).
   */
  private async scoreTree(usage: UsageMap, treeNames: Set<string>, contents: ReadonlyMap<string, string>): Promise<void> {
    const supportDirs = new Map<string, number>()
    for (const name of treeNames) supportDirs.set(name, await this.skills.countSupportDirs(name))
    const quality = computeQualityScores({ usage, supportDirs, referenceCounts: this.referenceCounts(contents) })
    for (const [name, score] of quality) {
      const record = usage.get(name)
      if (record) {
        record.quality_score = score.score
        record.quality_warn = score.warn
      }
    }
  }

  /**
   * In-degree over explicit `related_skills` frontmatter references (the DSH
   * equivalent of the graph-in-degree references factor): a skill listing
   * other skill names counts as one reference to each of them, so hub skills
   * that are explicitly named by peers get a non-zero references factor.
   */
  private referenceCounts(contents: ReadonlyMap<string, string>): Map<string, number> {
    const counts = new Map<string, number>()
    // C4 (v35): the run already read every tree skill for the dedup pool; the
    // unreadable entries are absent from that map exactly as the former
    // per-skill read skipped them, so this pass needs no second traversal.
    for (const [name, content] of contents) {
      // Single-source parsing (G3): identical semantics to the former inline
      // scan, plus dedupe — one referrer counts once per target no matter how
      // often it repeats in the list.
      for (const target of relatedSkillNames(content, name)) {
        counts.set(target, (counts.get(target) ?? 0) + 1)
      }
    }
    return counts
  }

  /**
   * Execute lifecycle archives and consolidation nominations, then persist the
   * suppression and usage sidecars best-effort. A dry-run short-circuits: no
   * file moves and no state persistence — the caller still writes the report.
   */
  private async applyMutations(input: {
    dryRun: boolean
    archiveCandidates: string[]
    nominations: CuratorNominations
    treeNames: Set<string>
    usage: UsageMap
    bundledNames: Set<string>
    suppressedNames: Set<string>
    root: string
    /** Pre-transition state per archive candidate (for failed-archive rollback). */
    failedFrom?: Map<string, 'active' | 'stale'>
    /** The exact candidate pool this run presented to the LLM (M-1 hard backstop). */
    recommendPool: Set<string>
    /** Names this run actually transitioned (rc.72 H-1 lifecycle ownership). */
    stateOwned?: ReadonlySet<string>
    /** A2-4 (v18): run-start lifecycle state per name, the CAS basis for the fold. */
    runStartStates?: ReadonlyMap<string, string>
  }): Promise<{
    archivedSkills: CuratorArchivedSkill[]
    errors: string[]
    suppressedChanged: boolean
    consolidated: CuratorConsolidation[]
  }> {
    if (input.dryRun) return { archivedSkills: [], errors: [], suppressedChanged: false, consolidated: [] }
    const { archiveCandidates, nominations, treeNames, usage, bundledNames, suppressedNames, root, failedFrom } = input
    const runStartStates = input.runStartStates
    const errors: string[] = []
    // v28 G4.3 (CUR-03): the shared type keeps `path` optional — a
    // consolidation source has no trustworthy local path.
    const archivedSkills: CuratorArchivedSkill[] = []
    const executedConsolidations: CuratorConsolidation[] = []
    let suppressedChanged = false
    // Delta set (rc.52 regression review): the save below must merge only the
    // names THIS run added — a full-set union would resurrect a suppression a
    // concurrent restore deleted between our load and our save.
    const suppressedAdded = new Set<string>()
    // rc.72 H-1: the lifecycle pair is folded only for names this run actually
    // transitioned (transitions engine + success/rollback archive writes +
    // consolidation sources) — a concurrent curator run's archive/restore must
    // never be reverted by this run's stale snapshot.
    const stateOwned = new Set(input.stateOwned ?? [])
    // v21 (L-4) / v22 (R-1): mid-run dispose gate — archive is the first
    // tree-mutating phase. NOTE: this method's declared return shape is
    // `{archivedSkills, errors, suppressedChanged, consolidated}` (runCore
    // destructures it), so the abort reports through `errors` — the earlier
    // attempt returned a runCore-shaped object with out-of-scope identifiers
    // and would have thrown ReferenceError when triggered. Nothing has landed
    // before this point, so the empty account is honest; the warn keeps the
    // cause observable (v23 BR-2).
    if (this.isDisposed()) {
      this.ctx.logger.warn('evolution-curator: run aborted at the archive gate (plugin disposed mid-run)')
      return { archivedSkills: [], errors: ['run aborted: evolution-curator was disposed mid-run'], suppressedChanged: false, consolidated: [] }
    }
    // P2-17 (v38): the merge gate below must treat a source as already archived
    // only when the archive LANDED - a failed archive (write lock) used to be
    // read as "already archived" and silently dropped its merge nomination.
    const alreadyArchived = new Set<string>()
    for (const name of archiveCandidates) {
      // E-15 (S5.4) two-phase self-heal: the archive rename (skills.archive
      // moves the directory into .archive) and the usage sidecar fold
      // (mutateUsage → foldCuratorFields) are TWO phases with no joint
      // commit — rename lands first, the fold lands second. A crash between
      // them leaves a usage record (state stale/active, archived_at null)
      // whose directory is gone. The next candidate pass must not re-attempt
      // the doomed rename and report a permanent failed entry: the rename
      // already committed, so fold the record to archived directly (state
      // migration only — no counter bump) and let the final mutateUsage
      // persist it. `treeNames` is the CURRENT tree (from skills.list()); a
      // candidate missing from it has no valid directory, so it is exactly
      // the crash-window shape. Fully-archived skills never reach this loop
      // (lifecycleCandidate excludes state='archived'), so a missing-dir
      // candidate always represents an unflushed earlier rename.
      if (!treeNames.has(name)) {
        const record = usage.get(name)
        if (record) {
          record.state = 'archived'
          record.archived_at = record.archived_at ?? new Date().toISOString()
          stateOwned.add(name)
          // v33 R2-2: OBSERVABILITY - this branch assumed the archive rename
          // had already landed (E-15's crash-window premise). Since REG-01 the
          // list() skips a dir-on-SKILL.md skill without the dir being gone,
          // so a hit here can also mean a STRANDED live directory that will
          // never re-enter the lifecycle. Say so instead of folding silently.
          this.ctx.logger.warn(`evolution-curator: skill "${name}" left the tree without an archive move - its usage record was folded to archived; if the directory is still on disk, repair or remove it manually (it will not re-enter the lifecycle while the record is archived)`)
        }
        // F-330 (0.3.26, v4 V4-02): the old guard checked `bundledNames.has(name)`,
        // but `bundledNames ⊆ treeNames` is a construction invariant (both are
        // filled from the same list()) — the branch was unreachable, so a
        // bundled skill whose crashed archive rename landed without the
        // suppression write stayed a ghost (dir alive + record archived). The
        // reliable bundled signal here is the ARCHIVE COPY's marker: the rename
        // moved the whole skill directory (markers included) into `.archive`,
        // so a `.bundled` marker there proves the crashed archive was a bundled
        // skill — mirror the success path's suppression write.
        // V5-20 (0.3.32): the archive destination is `<name>` and, when a
        // same-second archive already sits there, `<name>-<stamp>[-rand]`
        // (skill-store archive naming) — probe BOTH shapes; and a probe
        // failure is a warn, never a silent "not bundled" (which would skip
        // the suppression write).
        // P1-10 (v38): `name` is a usage-sidecar KEY (parseUsage sanitizes
        // values only), so reject it before any path is built from it. Same
        // charset constant as the RegExp guard below.
        if (!SKILL_NAME_RE.test(name)) {
          this.ctx.logger.warn(`evolution-curator: usage sidecar key "${name}" is not a valid skill name - skipped (no archive/marker probe, no suppression write)`)
          continue
        }
        let wasBundled = false
        try {
          wasBundled = await this.io.exists(join(this.skills.root, '.archive', name, markerEntryName('bundled')))
          if (!wasBundled) {
            // V6-09 (0.3.36): a listing failure must NOT read as "not bundled"
            // (which would skip the suppression write) — let it throw into the
            // probe catch below and warn instead of the silent `catch (() => [])`.
            const archiveEntries = await this.io.list(join(this.skills.root, '.archive'))
            for (const entry of archiveEntries) {
              // V6-08 (0.3.36): match the PRECISE archive destination shape
              // `<name>-<stamp>` / `<name>-<stamp>-<rand>` (skill-store: stamp =
              // 14 chars from ISO, rand = 1-6 base36 chars) — never a bare
              // `<name>-` prefix, so a bundled SIBLING (e.g. `foo-bar`) cannot
              // make a crashed non-bundled `foo` a false positive (which would
              // suppress the lifecycle gate on the next rebuild of `foo`).
              // The name charset validates the anchor; no escaping needed.
              // P2-10 (v11): a hand-edited sidecar key must not reach RegExp
              // construction — unbalanced parens throw, a `|` changes the
              // match semantics and could eat a sibling's marker. Skip any
              // name outside the skill charset.
              if (!SKILL_NAME_RE.test(name)) continue
              if (!new RegExp(`^${name}-\\d{14}(-[0-9a-z]{1,6})?$`).test(entry)) continue
              wasBundled = await this.io.exists(join(this.skills.root, '.archive', entry, markerEntryName('bundled')))
              // E-3 precedent: confirm the archive is OURS by its frontmatter
              // name — a name-shaped directory from an unrelated skill must not
              // carry the bundled verdict for `name`. Only when the SKILL.md is
              // READABLE: a crashed archive without a body keeps the marker as
              // the signal (a missing body must not under-suppress).
              if (wasBundled) {
                // N36: three-state. An unreadable body is not "no body": BOTH keep the marker as the
                // signal (a missing body must not under-suppress), and the failed read names itself
                // instead of being swallowed into the same answer as absence.
                const archivedProbe = await probeText(this.io, join(this.skills.root, '.archive', entry, 'SKILL.md'))
                if (isUnknown(archivedProbe)) {
                  this.ctx.logger.warn(`evolution-curator: the archived body of "${entry}" could not be read (${archivedProbe.reason}); keeping the bundled marker as the signal`)
                } else if (isPresent(archivedProbe) && parseFrontmatter(archivedProbe.value)?.frontmatter.name !== name) {
                  wasBundled = false
                }
              }
              if (wasBundled) break
            }
          }
        } catch (probeError) {
          this.ctx.logger.warn(`evolution-curator: bundled marker probe for "${name}" failed: ${probeError instanceof Error ? probeError.message : String(probeError)}`)
        }
        if (wasBundled) {
          suppressedNames.add(name)
          suppressedAdded.add(name)
          suppressedChanged = true
        }
        continue
      }
      const archived = await this.skills.archive(name, { reason: '生命周期：已达归档阈值', allowBundled: this.pruneBuiltins })
      if (!archived.ok) {
        // A failed archive must roll back to the pre-transition state: a
        // stale->archived failure that left state='archived' would silently
        // drop the stale flag and cause a stale->active->stale oscillation.
        const record = usage.get(name)
        const from = failedFrom?.get(name)
        // P3 (v3 audit): the pre-transition state write also cleared the
        // archive timestamp — rollback must undo BOTH fields or the record
        // reads as 'active' with a non-null archived_at (record invariant).
        if (record && (from === 'stale' || from === 'active')) {
          record.state = from
          record.archived_at = null
          stateOwned.add(name)
        }
        errors.push(`${name}: ${archived.message}`)
      } else {
        // Uniform state transition for EVERY successful archive — deterministic
        // candidates were pre-set by computeLifecycleTransitions, but LLM
        // nominations were not; without this the next run re-archives a missing
        // directory and errors forever.
        const record = usage.get(name)
        if (record) {
          record.state = 'archived'
          record.archived_at = new Date().toISOString()
          stateOwned.add(name)
        }
        archivedSkills.push({ name, path: archived.path ?? '', reason: '生命周期：已达归档阈值' })
        alreadyArchived.add(name)
        if (bundledNames.has(name)) {
          suppressedNames.add(name)
          suppressedAdded.add(name)
          suppressedChanged = true
        }
      }
    }
    // v21 (L-4) / v22 (R-1) / v23 (BR-1): mid-run dispose gate — consolidation
    // is the second tree-mutating phase. This gate must NOT early-return: the
    // archive loop above has already moved directories and collected real
    // accounts, so the suppression persist and usage fold below HAVE to run
    // for them (an empty return reported archived:0 while the tree was
    // mutated, and skipped both persistence phases). Skip only the loop.
    let consolidationDisposed = false
    if (this.isDisposed()) {
      consolidationDisposed = true
      errors.push('run aborted: evolution-curator was disposed mid-run — consolidation skipped; archives that landed above are still accounted')
      this.ctx.logger.warn('evolution-curator: consolidation phase skipped (plugin disposed mid-run); archive accounts above are preserved')
    }
    for (const nomination of consolidationDisposed ? [] : nominations.consolidations) {
      if (alreadyArchived.has(nomination.from)) continue
      if (!treeNames.has(nomination.from) || !treeNames.has(nomination.into)) {
        errors.push(`${nomination.from}: consolidation target or source missing from the skill tree`)
        continue
      }
      // M-1 hard backstop: a source outside this run's candidate pool has no
      // executability authority (the model may have narrated an action it did
      // not take). Skip visibly, never silently.
      if (!input.recommendPool.has(nomination.from)) {
        errors.push(`${nomination.from}: consolidation nomination outside the candidate pool — refused (advisory text has no executability authority)`)
        continue
      }
      const consolidated = await this.skills.consolidate(nomination.into, [nomination.from], 'background_review', {
        ...nomination.mode === undefined ? {} : { mode: nomination.mode },
      })
      if (!consolidated.ok) {
        errors.push(`${nomination.from}: ${consolidated.message}`)
        continue
      }
      const record = usage.get(nomination.from)
      if (record) {
        record.state = 'archived'
        record.archived_at = new Date().toISOString()
        stateOwned.add(nomination.from)
      }
      alreadyArchived.add(nomination.from)
      // P2-18 (v38): the run report is this channel's only audit trail - carry
      // the executed mode so a demote cannot be read back as an append.
      executedConsolidations.push({
        from: nomination.from,
        into: nomination.into,
        ...nomination.mode === undefined ? {} : { mode: nomination.mode },
      })
      // v28 G4.3 (CUR-03): no fabricated path. The consolidation flow points
      // `path` at the TARGET; the source's real archive dir is chosen by
      // SkillLibrary.archive() with a stamp suffix on collision, so the
      // nominal `.archive/<name>` used to name a directory that may not
      // exist. Omit the field and point at the event that carries the truth.
      archivedSkills.push({ name: nomination.from, reason: `已合并进 ${nomination.into}（精确归档路径见 evolution/skill-mutated 事件里的 archivedPath）` })
    }
    if (suppressedChanged) {
      try {
        // Atomic RMW (rc.50 P2-2): merge only this run's ADDITIONS into the
        // current on-disk set inside one transact — a second process's
        // additions are preserved and its deletions are not re-added.
        await updateSuppressedNames(root, this.io, (current) => {
          for (const name of suppressedAdded) current.add(name)
        })
      } catch {
        // Best-effort like the report write: a transient disk failure must not
        // make a run that already archived skills throw after the fact.
        this.ctx.logger.warn('evolution-curator: failed to persist suppressed names; archived built-ins may re-enter the lifecycle')
      }
    }
    try {
      // rc.67 K-1/K-2: the curator folds its authoritative records through the
      // same transact-backed mutateUsage the tool side uses, at FIELD
      // granularity — a whole-record set would clobber a concurrent tool-side
      // counter bump between the run-start load and this save.
      // A2-4 (v18): the lifecycle pair is compare-and-set against the run-start
      // state; names a concurrent process moved are reported and left alone.
      let skipped: string[] = []
      await mutateUsage(root, this.io, (disk) => {
        skipped = foldCuratorFields(disk, usage, stateOwned, runStartStates)
      }, {
        // P2-9 (v19): a quarantined sidecar keeps folding but must be visible.
        onQuarantine: (message) => { this.ctx.logger.warn(`evolution-curator: ${message}`) },
        ...(this.currentHomeFence() === undefined ? {} : { fence: this.currentHomeFence() }),
      })
      if (skipped.length > 0) {
        this.ctx.logger.warn(`evolution-curator: lifecycle fold skipped ${skipped.length} name(s) whose on-disk state moved during the run (a concurrent curator/tool won): ${skipped.join(', ')}`)
      }
    } catch {
      // Best-effort: curation decisions already landed; a failed usage flush
      // must not surface as a run error after the fact.
      this.ctx.logger.warn('evolution-curator: failed to persist usage sidecar')
    }
    // V24-14 (v24): the former `skillUsage.invalidate()` call here was
    // removed. It was the family's only production call into a test-support
    // API, and its justification — "the registry caches the sidecar in-process,
    // so its next telemetry flush would re-cover the curator's writes with a
    // stale cache" — describes a mechanism that no longer exists: since rc.50
    // (P2-2) every skill-usage mutate re-reads the sidecar fresh from disk
    // inside its own transact, so there is no stale cache to invalidate. The
    // `mutateUsage` fold above is authoritative the moment it commits.
    return { archivedSkills, errors, suppressedChanged, consolidated: executedConsolidations }
  }

  private recentSessionActive(): boolean {
    const settings = this.settings()
    const platform = this.ctx.get('evolutionPlatform') as {
      ports?: { agents?: { list(): Array<{ session: Session }> } }
    } | undefined
    const agents = platform?.ports?.agents
    if (!agents) {
      // E-54: fail-open is the shipped default — an always-off `agents` service
      // (headless/scheduled composition) must not defer automatic curation
      // forever merely because activity cannot be measured. Set
      // minIdleFailOpen: false to fail closed (defer the run instead).
      return !settings.minIdleFailOpen
    }
    let latest = 0
    let measured = 0
    for (const agent of agents.list()) {
      // 0.2.x: the newest event time comes from the family's evolutionActivity projection
      // instead of folding each session log (the synchronous read is deprecated —
      // session-projection/src/index.ts:181-198 drives the unit once per committed event).
      const last = sessionLastEventTime(this.ctx, agent.session)
      if (last === undefined) continue
      measured += 1
      latest = Math.max(latest, last)
    }
    // No session was measurable (no projection unit, or a session view the registry cannot
    // fold): the deployment's fail-open policy answers, the branch the missing `agents`
    // service above already takes. Measuring nothing is not the same fact as no activity.
    if (measured === 0) return !settings.minIdleFailOpen
    return latest > 0 && Date.now() - latest < settings.minIdleHours * 3_600_000
  }

  /**
   * Keep only the newest N curator run reports plus at most `errorKeep` error
   * reports, ordered by the report's own `startedAt` (the runId is a UUID and
   * cannot order history). Best-effort like `retainSnapshots`: a failed removal
   * must not fail the run that just persisted its report. The paired `.md`
   * digest is pruned with its JSON.
   *
   * V4-22: real reports (`curator-*.json`) and error reports
   * (`curator-error-*.json`) are BUDGETED INDEPENDENTLY. Before this they shared
   * one keep-20 window, so after 25 consecutive failures the next successful
   * run's window held only a few real reports alongside the errors.
   *
   * v43 FLOW2-1 (P1): the sweep runs inside the IO backend's cross-process write
   * lock. The inventory used to declare this site as serialized by the per-home
   * instance claim, which is a module-scope Map (core/instance-scope.ts): a
   * second ROW of this process yields, but a second PROCESS over the same home
   * was never excluded — and "list the directory, then delete beyond the window"
   * is exactly the multi-step shape that needs a real lock. A backend without
   * `transact` has no lock at all: the sweep then degrades to the previous
   * best-effort pass, which is safe because every deletion is idempotent and
   * each report name is unique per runId.
   */
  private async retainReports(keep = 20, errorKeep = 10): Promise<void> {
    const sweep = async (): Promise<void> => {
      await transactIo(this.io, reportsSweepLockTarget(), async () => {
        await this.sweepReports(keep, errorKeep)
        // The lock target itself is never written — the task exists to hold the
        // lock across the sweep, and `null` leaves the target absent.
        return null
      })
    }
    const fence = this.currentHomeFence()
    if (fence !== undefined) await fence.run(sweep)
    else await sweep()
  }

  /** The sweep `retainReports` holds the per-home lock for. A caller MUST hold
   * that lock: the listing and the deletions are not atomic on their own.
   * 0.19.0 (S2): the sweep itself now lives in core (`sweepReports`) — the
   * maintenance run reports added in 0.19.0 need the same window, and a second
   * copy of "list, order, delete beyond the window" is the near-duplicate class
   * this family treats as a defect. The lock and the two windows stay here. */
  private async sweepReports(keep: number, errorKeep: number): Promise<void> {
    await sweepRunReports({
      io: this.io,
      dir: join(evolutionHome(), 'reports'),
      buckets: [
        { prefix: 'curator-error-', keep: errorKeep },
        { prefix: 'curator-', keep },
        // Proposal reports (extract-proposal-*.json) share this directory; without a bucket they
        // were written forever while the comment claimed retention swept them (audit 02 P1-1).
        { prefix: 'extract-proposal-', keep: 20 },
      ],
      warn: (message) => { this.ctx.logger.warn(message) },
      owner: 'evolution-curator',
    })
  }

  async latestReport(): Promise<CuratorRunReport | null> {
    const reportsRoot = join(evolutionHome(), 'reports')
    const listed = await probeList(this.io, reportsRoot)
    // P2-4 (v38) + N14: this reader answers null, it never throws (boundary
    // spec: a damaged report must not crash it) — but a MISSING reports
    // directory and an UNREADABLE one are different states, and only the
    // second gets the warn.
    if (isUnknown(listed)) {
      this.ctx.logger.warn(`evolution-curator: latestReport could not list the reports directory (${listed.reason}) - answering "no report"`)
      return null
    }
    const names = (isPresent(listed) ? listed.value : []).filter(name => name.startsWith('curator-') && name.endsWith('.json') && !name.startsWith('curator-error-'))
    // E-54: filenames carry randomUUIDs — lexicographic order is NOT chronological, and the old
    // `.sort()` was a misleading no-op. S2.9 (T3-12): the ordering time is the SAME one the
    // retention sweep applies (`reportTime` in core) — the declared `startedAt`/`at` first, the
    // optional mtime probe only as the fallback. Ordering by mtime alone let a later-started run
    // with an earlier write (two concurrent runs, a copied report) be reported as older than the
    // run the sweep would keep. A report with NO usable time is never the latest.
    let latest: { name: string; at: number } | null = null
    let probeWarned = false
    for (const name of names) {
      const path = join(reportsRoot, name)
      const raw = await this.io.readText(path)
      if (raw === null) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        // A damaged report is not a candidate; the tail read reports the same way.
        continue
      }
      const at = await reportTime(this.io, path, parsed)
      if (at === null) {
        // P2-4 (v38) / N14: "unknown age" for this report only; warn once so the
        // degradation is not silent.
        if (!probeWarned) {
          probeWarned = true
          this.ctx.logger.warn('evolution-curator: latestReport found no usable report time (neither a declared startedAt/at nor an mtime probe) - the affected report(s) are not eligible as the latest')
        }
        continue
      }
      if (latest === null || at > latest.at) latest = { name, at }
    }
    if (latest === null) return null
    const raw = await this.io.readText(join(reportsRoot, latest.name))
    if (raw === null) return null
    try { return JSON.parse(raw) as CuratorRunReport } catch { return null }
  }

  /**
   * Read-only lifecycle scope classification: which skills are in scope,
   * watched (stale/quality-warned), exempted, or protected. Uses the same
   * candidate gate as `run()` (`computeScopeView` / `lifecycleCandidate`),
   * so the view always predicts what a curator pass may touch.
   */
  async scopeView(): Promise<ScopeView> {
    const root = this.skills.root
    const usage: UsageMap = await loadUsage(root, this.io)
    const { bundledNames } = await this.seedBaseline(usage)
    const gates = new EvolutionGateSet({
      exclude: this.excludeSkillNames,
      referenced: this.referencedSkillNames,
      suppressed: new Set(await loadSuppressedNames(root, this.io)),
    })
    return computeScopeView(usage, {
      staleAfterDays: this.lifecycle().staleAfterDays,
      archiveAfterDays: this.lifecycle().archiveAfterDays,
      excludeSkillNames: this.excludeSkillNames,
      referencedSkillNames: this.referencedSkillNames,
      suppressedNames: new Set(gates.suppressed),
      manageUnmanaged: this.manageUnmanaged,
      pruneBuiltins: this.pruneBuiltins,
      bundledNames,
    }, await this.protectedNameMap(), gates)
  }

  /**
   * Structure-health view (rc.73 A1, 008 design): degraded skills only,
   * derived on demand — never persisted. Signals for review/curate proposals;
   * the deterministic assessment stays here, refinement stays in the judgment
   * layer.
   */
  async healthView(): Promise<Array<{
    name: string
    verdict: SkillHealthVerdict
    dims: Omit<Pick<SkillHealthAssessment['dims'], 'bodyChars' | 'bodyTokens' | 'stampDensityPerKb' | 'supportGroups' | 'supportFiles' | 'churnPatches' | 'churnReads'>, 'bodyChars' | 'bodyTokens'> & { readonly bodyChars: number | null; readonly bodyTokens: number | null; readonly readable?: boolean }
    findings: SkillHealthAssessment['findings']
    hardCapHits?: number | null
    protection?: string | null
  }>> {
    const settings = this.settings()
    const thresholds: SkillHealthThresholds = {
      softBodyTokens: settings.healthSoftBodyTokens,
      stampDensityPerKb: settings.healthStampDensityPerKb,
      churnMinPatches: settings.healthChurnMinPatches,
      hardCapMinHits: DEFAULT_HEALTH_THRESHOLDS.hardCapMinHits,
    }
    const eventLog = await readEvolutionEvents(this.io, eventsFile(dirname(this.skills.root)))
    const hardCapHits = new Map<string, number>()
    for (const event of eventLog.events) {
      if (event.type !== 'hard-cap' || event.target === undefined) continue
      hardCapHits.set(event.target, (hardCapHits.get(event.target) ?? 0) + 1)
    }
    const usage = await loadUsage(this.skills.root, this.io)
    // C observation window: before ANY observed read exists in the library,
    // `view_count` zero is not evidence (reads were invisible pre-A2), so the
    // churn dimension is suppressed — no counts reach the assessment at all.
    const observed = usageObserved(usage)
    // G2: ALL rows, not just the degraded ones. A view that omits healthy and unreadable rows cannot
    // tell 'nothing is wrong' from 'nothing could be read', and the panel has no denominator.
    type HealthRow = Awaited<ReturnType<EvolutionCurator['healthView']>>[number]
    const rows: HealthRow[] = []
    // One unreadable SKILL.md used to make model.list() reject, which the route surfaced as
    // HTTP 400 and hid every other skill. Falling back to the tree names keeps the scan: each
    // failed skill then arrives at assessHealth() === null and becomes an unreadable row.
    let summaries: ReadonlyArray<{ name: string; protectedBy: string | null }>
    try {
      summaries = await this.skills.model.list()
    } catch {
      summaries = (await this.skills.treeNames()).map((name: string) => ({ name, protectedBy: null }))
    }
    for (const summary of summaries) {
      const record = usage.get(summary.name)
      const assessment = await this.skills.assessHealth(summary.name, thresholds, observed && record ? {
        patchCount: record.patch_count,
        readCount: record.view_count,
        ...(eventLog.malformed ? { hardCapHits: null } : { hardCapHits: hardCapHits.get(summary.name) ?? 0 }),
      } : eventLog.malformed ? { hardCapHits: null } : { hardCapHits: hardCapHits.get(summary.name) ?? 0 })
      if (assessment !== null) {
        rows.push({
          name: summary.name,
          verdict: assessment.verdict,
          dims: assessment.dims,
          findings: assessment.findings,
          hardCapHits: eventLog.malformed ? null : (hardCapHits.get(summary.name) ?? 0),
          ...(summary.protectedBy === null ? {} : { protection: summary.protectedBy }),
        })
        continue
      }
      // Unreadable: still a row, still says WHY — an absent measurement must never read as healthy.
      const findings = lintSkill({
        skillName: summary.name,
        dims: {
          bodyChars: null,
          bodyTokens: null,
          stampDensityPerKb: null,
          stampHits: null,
          supportGroups: 0,
          supportFiles: null,
          churnPatches: null,
          churnReads: null,
          hardCapHits: null,
        },
        softLineTokens: softBodyTokenBudget(thresholds),
        overSoftLine: false,
        overTwiceSoftLine: false,
        stampLimitPerKb: thresholds.stampDensityPerKb,
        churnMinPatches: thresholds.churnMinPatches,
        hardCapMinHits: thresholds.hardCapMinHits,
        readable: false,
      })
      rows.push({
        name: summary.name,
        verdict: 'unreadable',
        dims: {
          bodyChars: null,
          bodyTokens: null,
          stampDensityPerKb: null,
          supportGroups: 0,
          supportFiles: null,
          churnPatches: null,
          churnReads: null,
          readable: false,
        },
        findings,
        hardCapHits: eventLog.malformed ? null : (hardCapHits.get(summary.name) ?? 0),
        ...(summary.protectedBy === null ? {} : { protection: summary.protectedBy }),
      })
    }
    return rows
  }

  /** Whether the library has ANY observed read evidence (C observation-window gate for churn signals). */
  async usageObserved(): Promise<boolean> {
    const usage = await loadUsage(this.skills.root, this.io)
    return usageObserved(usage)
  }

  /** marker info (pinned/bundled/hub-installed) per skill, from the library list. */
  private async protectedNameMap(): Promise<Map<string, string>> {
    const map = new Map<string, string>()
    for (const summary of await this.skills.list()) {
      // A1-17 (v18): a failed marker probe reads as protection-UNKNOWN and must
      // join the protected set — the alternative (treating it as unprotected)
      // would let the curator nominate a possibly pinned/bundled skill.
      if (summary.protectionUnknown) map.set(summary.name, 'unknown')
      else if (summary.protectedBy !== null) map.set(summary.name, summary.protectedBy)
    }
    return map
  }

  /**
   * Control-plane consolidation: merge source skill bodies into `target`,
   * archive the sources with an absorbed-into marker, and fold their usage
   * records into `archived` state. Snapshot-then-mutate, never a hard delete.
   */
  async consolidate(target: string, sources: string[]): Promise<SkillActionResult> {
    // P2-5 (v15)/v16: join the control-plane mutex — the mutation serializes
    // behind any in-flight run/restore/consolidate, and a run attempting to
    // start during the mutation gets the clean `already-running` skip.
    const release = await this.acquireMutex()
    try {
      // PLAN S4.5 (2026-09-16) (audit P2-16): the instance-claim gate run()
      // applies — see instanceHeldRefusal.
      if (!this.holdsInstance) return this.instanceHeldRefusal('consolidate')
      return await this.consolidateMutate(target, sources)
    } finally {
      release()
    }
  }

  private async consolidateMutate(target: string, sources: string[]): Promise<SkillActionResult> {
    // Control-plane gate (rc.42 audit P1-8): the manual path once checked
    // only excludeSkillNames, bypassing the referenced/suppressed/protected
    // protections the automated nomination gate enforces. The same GateSet
    // answers for both directions now.
    const suppressedNames = new Set(await loadSuppressedNames(this.skills.root, this.io))
    const gates = new EvolutionGateSet({
      exclude: this.excludeSkillNames,
      referenced: this.referencedSkillNames,
      suppressed: suppressedNames,
    })
    const blocked = [...new Set([target, ...sources])].filter(name => gates.isBlocked(name))
    if (blocked.length > 0) {
      return { ok: false, message: `以下技能受保护、无法合并（被排除／被引用／被抑制／受保护的内置）：${blocked.join(', ')}` }
    }
    await this.snapshotFull('pre-consolidate')
    const result = await this.skills.consolidate(target, sources)
    if (!result.ok) return result
    // rc.67 K-1: the control plane folds through the same transact-backed RMW
    // as the automated path — a whole-file saveUsage here would clobber a
    // concurrent tool-side bump and would flatten a malformed sidecar to empty.
    // B-7 (v18): the tree move already landed; a failed usage fold must not
    // turn a completed consolidate into a thrown control-plane error.
    try {
      await mutateUsage(this.skills.root, this.io, (disk) => {
        for (const source of sources) {
          const record = disk.get(source)
          if (record) {
            record.state = 'archived'
            record.archived_at = new Date().toISOString()
          }
        }
      }, { onQuarantine: (message) => { this.ctx.logger.warn(`evolution-curator: ${message}`) }, ...(this.currentHomeFence() === undefined ? {} : { fence: this.currentHomeFence() }) })
    } catch (error) {
      this.ctx.logger.warn(`evolution-curator: failed to persist consolidate usage state: ${error instanceof Error ? error.message : String(error)}`)
    }
    return result
  }

  /**
   * Control-plane restore: bring one archived skill back to the active root
   * and reset its usage state, keeping the recoverable-archive invariant.
   */
  async restore(name: string): Promise<SkillActionResult> {
    // P2-5 (v15)/v16: join the control-plane mutex (same fold-ownership race
    // as consolidate).
    const release = await this.acquireMutex()
    try {
      // PLAN S4.5 (2026-09-16) (audit P2-16): the instance-claim gate run()
      // applies — see instanceHeldRefusal.
      if (!this.holdsInstance) return this.instanceHeldRefusal('restore')
      return await this.restoreMutate(name)
    } finally {
      release()
    }
  }

  private async restoreMutate(name: string): Promise<SkillActionResult> {
    await this.snapshotFull('pre-restore')
    const result = await this.skills.restoreFromArchive(name)
    if (!result.ok) return result
    // rc.67 K-1: same transact-backed, malformed-safe fold as consolidate.
    // B-7 (v18): same best-effort posture as consolidate — the archive move
    // already landed.
    try {
      await mutateUsage(this.skills.root, this.io, (disk) => {
        const record = disk.get(name)
        if (record) {
          record.state = 'active'
          record.archived_at = null
        }
      }, { onQuarantine: (message) => { this.ctx.logger.warn(`evolution-curator: ${message}`) }, ...(this.currentHomeFence() === undefined ? {} : { fence: this.currentHomeFence() }) })
    } catch (error) {
      this.ctx.logger.warn(`evolution-curator: failed to persist restore usage state: ${error instanceof Error ? error.message : String(error)}`)
    }
    const suppressed = new Set(await loadSuppressedNames(this.skills.root, this.io))
    if (suppressed.has(name)) {
      try {
        // Atomic RMW (rc.50 P2-2): delete only inside the transact so a
        // concurrent process's suppression additions survive the restore.
        await updateSuppressedNames(this.skills.root, this.io, (current) => {
          current.delete(name)
        })
      } catch {
        // The restore itself already landed; suppression cleanup is best-effort.
        this.ctx.logger.warn(`evolution-curator: failed to persist suppressed names after restoring ${name}`)
      }
    }
    return result
  }

  /**
   * One skill's content versions, oldest first (skill-history.ts, batch A).
   *
   * READ-ONLY on purpose: no control-plane mutex and no instance claim. A human asking "which
   * versions exist?" must not be blocked by a running pass, and this cannot change anything.
   * @param name - the skill's name.
   * @returns the versions; a skill with no history (or an index that cannot be read) answers [].
   */
  async history(name: string): Promise<SkillVersion[]> {
    return await this.skills.listVersions(name)
  }

  /**
   * Control-plane undo: put one skill's CONTENT back to a recorded version.
   *
   * The undo is an ordinary anchored write (design I5): it goes through `update`, so it earns its
   * own version, joins the mutation ledger, and is refused if the live content changed since the
   * caller read it — there is no second write channel to bypass. Only content moves: markers
   * (`.pinned`/`.hermes-managed`), usage counters and curation state are deliberately untouched,
   * which the result message says so nobody reads this as a time machine.
   * @param name - the skill's name.
   * @param v - the version to restore; omitted means "the newest version that differs from the live
   *   content", i.e. the state before the latest change.
   * @returns the write result (`ok:false` with the reason when there is nothing to undo).
   */
  async undo(name: string, v?: number): Promise<SkillActionResult> {
    const release = await this.acquireMutex()
    try {
      if (!this.holdsInstance) return this.instanceHeldRefusal('undo')
      return await this.undoMutate(name, v)
    } finally {
      release()
    }
  }

  private async undoMutate(name: string, v?: number): Promise<SkillActionResult> {
    const versions = await this.skills.listVersions(name)
    if (versions.length === 0) {
      return { ok: false, message: `技能「${name}」还没有记录内容版本 —— 没有可撤销的。` }
    }
    const live = await this.skills.read(name)
    if (live === null) {
      return {
        ok: false,
        message: `「${name}」不在活动目录树里 —— 撤销恢复的是存活技能的正文；若它已归档，请用 '/evolution skill restore ${name}'。`,
      }
    }
    const liveHash = contentHash(live)
    const target = v ?? this.previousVersionOf(versions, liveHash)
    if (target === undefined) {
      return { ok: false, message: `「${name}」已处于其记录的内容 —— 没有更早的版本可撤销。` }
    }
    // An explicit --to can name a version the index no longer carries (retention trimmed it, or the
    // number never existed). Say THAT: the read cannot tell it apart from a lost blob, and the old
    // wording asserted the blob cause for both.
    if (!versions.some(candidate => candidate.v === target)) {
      const listed = versions.map(candidate => `v${candidate.v}`).join(', ')
      return { ok: false, message: `技能「${name}」的版本 v${target} 不在已记录的历史里（已记录：${listed === '' ? '无' : listed}）。` }
    }
    // One index carries two chains: the body's versions and the bytes of support files the skill
    // wrote. Naming a support version used to send those bytes at the frontmatter gate, which refused
    // them for a reason the user cannot act on. Say what the version holds instead — before the read.
    // The verdict is core's entry-level classification, not the action alone: a baseline minted for a
    // support write wears the baseline label while holding THAT FILE's previous bytes.
    const entry = versions.find(candidate => candidate.v === target)
    if (entry !== undefined && entryTarget(entry, versions) === 'support') {
      // Name the file when the index recorded it — for a legacy entry it is the only place the
      // operator can see which file those bytes came from.
      const written = entry.path === undefined
        ? `由 ${entry.action} 写入，并且`
        : `由 ${entry.action} 写入到 ${entry.path}，并且`
      return {
        ok: false,
        message: `技能「${name}」的版本 v${target} ${written} 存的是支撑文件的字节，而不是该技能的 SKILL.md —— 撤销只会恢复正文。 已记录的字节仍留在历史存储里；要恢复它们，请把该 blob 复制回那个文件。`,
      }
    }
    const content = await this.skills.readVersion(name, target)
    if (content === null) {
      return { ok: false, message: `技能「${name}」的版本 v${target} 虽在索引里，但它的存储内容读不出来 —— 拒绝瞎猜、不做写入。` }
    }
    // The anchor is the bytes we just read: a concurrent change between the read and the write is
    // refused by the provider, which is the same protection every other staged write gets.
    const outcome = await new SystemSkillWriter(this.skills).apply({
      origin: 'foreground',
      ops: [{ kind: 'write', target: skillBodyTarget(name), content, expect: { kind: 'present', version: liveHash } }],
    })
    if (!outcome.ok) return { ok: false, message: outcome.message }
    // The library answers `noop` when the target content already equals the live bytes (a --to naming
    // the live version is the ordinary way there): reporting "this undo is itself a new version" for a
    // write that never happened would be false.
    if (outcome.noop === true) {
      return { ok: true, message: `「${name}」已持有 v${target} 的内容 —— 未写入任何内容，也没有记录新版本。` }
    }
    return {
      ok: true,
      message: `${outcome.message} （已撤销到 v${target} —— 仅内容：标记、使用计数与策展状态不变，且这次撤销本身就是一个新版本。）`,
    }
  }

  /**
   * G3a: undo ONE unit — every path that unit wrote goes back together, or nothing does.
   *
   * Phase A is a ZERO-WRITE preflight (the body and each support file still hold the unit’s
   * after-bytes, and every before-blob is readable); Phase B applies support files first and the
   * body last, passing the anchors Phase A computed so a concurrent change is refused, not
   * overwritten. Blobs are read BY HASH — entries are pruned by `keep`, blobs are never reclaimed.
   * @param name - the skill.
   * @param unitId - the unit to undo; omitted takes the newest unit the index carries.
   * @returns the outcome; the message names what was reverted, or why nothing was written.
   */
  /** E12: curator proposer — oversized skills get a keep proposal, never an automatic split. */
  async proposeKeeps(): Promise<{ ok: true; count: number; message: string }> {
    const policy = this.ctx.get('evolutionPolicy') as { get?(): { curatorModel: string } | undefined } | undefined
    const model = policy?.get?.()?.curatorModel ?? DEFAULT_CURATOR_MODEL
    const rows = await this.healthView()
    let count = 0
    const at = Date.now()
    for (const row of rows) {
      if (row.protection !== undefined && row.protection !== null) continue
      if (!row.findings.some(finding => finding.rule === 'body-oversize' || finding.rule === 'body-oversize-2x')) continue
      const runId = 'curator-keep-' + at.toString(36) + '-' + String(count)
      const proposal: ProposalView = {
        version: 1,
        id: 'extract-' + runId + '-' + row.name,
        source: row.name,
        outcome: 'keep',
        parts: [],
        owner: { mode: 'covered', name: row.name, triggerCovers: true, outcomeCovers: true, reason: 'keep: the current owner remains' },
        warnings: ['keep is valid: size alone does not require a split'],
        provenance: { promptVersion: 'v1', promptHash: EXTRACT_PROMPT_HASH, model, runId, at },
        status: 'proposed',
      }
      await writeProposalReport(this.io, proposal)
      count += 1
    }
    return { ok: true, count, message: count === 0 ? '没有需要 keep 提案的 body-oversize 技能。' : '已写入 ' + String(count) + ' 条 keep 提案。' }
  }

  async undoUnit(name: string, unitId?: string): Promise<SkillActionResult> {
    const release = await this.acquireMutex()
    try {
      if (!this.holdsInstance) return this.instanceHeldRefusal('undo-unit')
      return await this.undoUnitMutate(name, unitId)
    } finally {
      release()
    }
  }

  private async undoUnitMutate(name: string, unitId?: string): Promise<SkillActionResult> {
    const versions = await this.skills.listVersions(name)
    if (versions.length === 0) return { ok: false, message: `技能「${name}」还没有记录内容版本 —— 没有可撤销的。` }
    const live = await this.skills.read(name)
    if (live === null) {
      return { ok: false, message: `「${name}」不在活动目录树里 —— 撤销恢复的是存活技能；若它已归档，请先 restore。` }
    }
    const unit = unitId ?? newestUnitId(versions)
    if (unit === undefined) return { ok: false, message: `技能「${name}」还没有记录任何单元 —— 没有可整体撤销的。` }
    const members = versions.filter(entry => entry.unitId === unit)
    if (members.length === 0) return { ok: false, message: `单元 ${unit} 不在「${name}」已记录的历史里 —— 拒绝瞎猜、不做写入。` }
    // G3b/A19.2: when the unit head carries sources[], the unit may span SEVERAL skills. Resolve every
    // member from those known keys (never by scanning a directory) and refuse -- naming the objects --
    // when anything is missing or conflicting; guessing from the shards we happen to see would undo
    // half a unit.
    // The unit head lives on the version record; read it STRUCTURALLY so this call site does not
    // depend on which declaration of `SkillVersion` a local checkout resolves (a stale dist type
    // silently lacks the field). The shape is the frozen one: { moves?, sources?, skill? }.
    type UnitHeadLike = {
      readonly moves?: readonly unknown[]
      readonly sources?: readonly { readonly skill: string }[]
      readonly skill?: string
    }
    // The unit head is written on the extract/update entry, not on the oldest baseline entry.
    // Reading only members[0] silently downgraded a cross-skill undo to a single-skill undo.
    const head = (members.find(entry => (entry as { unitHead?: UnitHeadLike }).unitHead?.sources !== undefined) ?? members[0]) as { unitHead?: UnitHeadLike } | undefined
    const headLike = head !== undefined && head.unitHead !== undefined ? head.unitHead : undefined
    const sources = headLike?.sources
    if (sources !== undefined && sources.length > 0) {
      const resolved = await resolveUnitMembers(
        this.skills.root, this.io,
        { skill: name, unitId: unit, sources, ...headLike === undefined ? {} : { unitHead: headLike as never } },
        historyIndexFile, parseHistoryIndex,
      )
      if (!unitMembersAreComplete(resolved)) {
        const missing = resolved.missing.map((m: { skill: string; reason: string }) => m.skill + (m.reason === 'index-absent' ? '（索引文件不在）' : '（索引里没有这个单元）')).join('、')
        const conflicts = resolved.conflicts.map((c: { path: string; kind: string }) => c.path + '（' + c.kind + '）').join('、')
        return { ok: false, message: '单元 ' + unit + ' 的成员没解析齐：' + missing + (conflicts === '' ? '' : '；冲突：' + conflicts) + ' —— 拒绝用剩余片段拼一个撤销。' }
      }
      if (resolved.members.length > 1) {
        const crossMembers: UnitUndoMember[] = []
        for (const slice of resolved.members) {
          const live = await this.skills.read(slice.skill)
          crossMembers.push({
            skill: slice.skill,
            entries: slice.entries,
            status: live === null ? 'archived' : 'live',
            ...(live === null ? { archivedPath: 'archive' } : {}),
            ...(slice.skill === name && slice.entries.some(entry => entry.action === 'create') ? { createdInUnit: true } : {}),
          })
        }
        const plan = planUnitUndoAcross(crossMembers)
        const writer = new SystemSkillWriter(this.skills)
        const sink: UnitUndoSink = {
          readSkill: skill => this.skills.read(skill),
          readSupport: (skill, path) => this.skills.readSupportFile(skill, path),
          readBlob: async (hash) => {
            const probe = await probeText(this.io, blobPath(this.skills.root, hash))
            return isPresent(probe) ? probe.value : null
          },
          restoreFromArchive: skill => this.skills.restoreFromArchive(skill, 'foreground'),
          archive: (skill, reason) => this.skills.archive(skill, { reason }, 'foreground'),
          updateSkill: async (skill, body, anchor) => systemAction(await writer.apply({
            origin: 'foreground',
            ops: [{ kind: 'write', target: skillBodyTarget(skill), content: body, expect: { kind: 'present', version: anchor.sha256 } }],
          })),
          writeSupportFile: async (skill, path, body, anchor) => systemAction(await writer.apply({
            origin: 'foreground',
            ops: [{
              kind: 'write',
              target: skillSupportTarget(skill, path),
              content: body,
              expect: anchor === undefined ? { kind: 'absent' } : { kind: 'present', version: anchor.sha256 },
            }],
          })),
          removeSupportFile: async (skill, path, anchor) => systemAction(await writer.apply({
            origin: 'foreground',
            ops: [{ kind: 'remove', target: skillSupportTarget(skill, path), expect: { kind: 'present', version: anchor.sha256 } }],
          })),
        }
        const result = await executeUnitUndo(plan, sink)
        return { ok: result.ok, message: result.message }
      }
    }
    const blobOf = async (hash: string | undefined): Promise<string | null> => {
      if (hash === undefined) return null
      const probe = await probeText(this.io, blobPath(this.skills.root, hash))
      return isPresent(probe) ? probe.value : null
    }
    // The decision itself is pure (`unit-undo-plan.ts`) so it can be tested without a host; this
    // method only resolves hashes to bytes and applies the anchors that the plan produced.
    const plan = planUnitUndo(members, versions)
    const refused: string[] = [...plan.refusals]
    const ops: Array<{ remove: boolean; path: string; bytes: string; anchor: WriteAnchor }> = []
    for (const op of plan.ops) {
      const back = await blobOf(op.preUnitHash)
      if (op.preUnitHash !== undefined && back === null) { refused.push(`${op.path}（before 字节读不到：blob ${op.preUnitHash}）`); continue }
      const liveProbe = await probeText(this.io, join(this.skills.root, name, ...op.path.split('/')))
      // R2-03: a missing/unreadable live file cannot be anchored as `present`;
      // refusing here keeps the ZERO-WRITE promise instead of failing after
      // earlier support files were already restored.
      if (!isPresent(liveProbe)) {
        refused.push(`${op.path}（盘上文件缺失或读不到：${isUnknown(liveProbe) ? liveProbe.reason : 'missing'}）`)
        continue
      }
      if (contentHash(liveProbe.value) !== op.expectedHash) {
        refused.push(`${op.path}（盘上字节已变，回退会覆盖别人的改动）`)
        continue
      }
      ops.push({ remove: op.remove, path: op.path, bytes: back ?? '', anchor: { sha256: op.expectedHash } })
    }
    const bodyBytes = await blobOf(plan.bodyPreUnitHash)
    if (plan.bodyPreUnitHash !== undefined && bodyBytes === null) refused.push('SKILL.md（正文 before 字节读不到）')
    if (refused.length > 0) {
      return { ok: false, message: `整单元撤销未开始（零写）—— 预检未通过：${refused.join('；')}。修好后可重试。` }
    }
    const undoUnitId = `u-undo-${Date.now().toString(36)}`
    const reverted: string[] = []
    const done = (): string => (reverted.length === 0 ? '无' : reverted.join(', '))
    const writer = new SystemSkillWriter(this.skills)
    for (const op of ops) {
      const outcome = await writer.apply(op.remove
        ? { origin: 'foreground', ops: [{ kind: 'remove', target: skillSupportTarget(name, op.path), expect: anchorExpect(op.anchor), unitId: undoUnitId }] }
        : { origin: 'foreground', ops: [{ kind: 'write', target: skillSupportTarget(name, op.path), content: op.bytes, expect: anchorExpect(op.anchor) }] })
      if (!outcome.ok) return { ok: false, message: `「${op.path}」：${outcome.message} —— 撤销未完成（已回退：${done()}）。` }
      reverted.push(op.path)
    }
    if (plan.bodyPreUnitHash !== undefined && bodyBytes !== null) {
      const outcome = await writer.apply({
        origin: 'foreground',
        ops: [{ kind: 'write', target: skillBodyTarget(name), content: bodyBytes, expect: { kind: 'present', version: contentHash(live) } }],
      })
      if (!outcome.ok) return { ok: false, message: `正文：${outcome.message} —— 撤销未完成（已回退：${done()}）。` }
      reverted.push('SKILL.md')
    }
    return { ok: true, message: `已按单元撤销「${name}」：${reverted.join(', ')}（撤销单元 ${undoUnitId}，被撤单元 ${unit}）。` }
  }
  /** The content the live bytes replaced: the CHAIN first, the recorded order as the fallback.
   *
   * Every entry written from 0.10.0 on carries `beforeHash`, read under the content lock, so the link
   * survives two writers of one skill appending their versions out of order. The tail scan stays for
   * entries written before the link existed and for a live body no version recorded (a hand-edited
   * tree): the newest version whose content differs from the live bytes.
   *
   * Support-file versions are skipped in both branches: undo restores the skill BODY, and a version
   * holding a support file's bytes is not a state the body was ever in (0.10.1). The skip asks core's
   * entry-level classification, so a support write's baseline is skipped too — its action says only
   * "this is what was there". */
  private previousVersionOf(versions: readonly SkillVersion[], liveHash: string): number | undefined {
    const live = [...versions].reverse().find(entry => entry.hash === liveHash)
    if (live?.beforeHash !== undefined) {
      const predecessor = [...versions].reverse().find(entry => entry.hash === live.beforeHash)
      if (predecessor !== undefined && entryTarget(predecessor, versions) !== 'support') return predecessor.v
    }
    for (let index = versions.length - 1; index >= 0; index -= 1) {
      const entry = versions[index]
      if (entry !== undefined && entry.hash !== liveHash && entryTarget(entry, versions) !== 'support') return entry.v
    }
    return undefined
  }
}

export default EvolutionCurator
