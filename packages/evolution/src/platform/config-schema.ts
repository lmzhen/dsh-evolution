/**
 * Cordis row `Config` schemas for the seven E3 rows: `evolution-approval`, `merge`,
 * `skill-authoring`, `curator`, `maintenance`, `review` and `memory` (DCR-G5-2).
 *
 * The platform projects settings forms from a row's exported `Config`: `settings/describe` keeps only
 * entries whose Cordis runtime carries a schema and whose `volatileForm(schema)` is non-empty, and
 * `settings/mutate` only writes paths beneath a `.volatile()` field. Every E3 field declared in
 * `src/client/settings/params.ts` (44 across the seven rows) is therefore marked `.volatile()` here,
 * with the same relative key and the effective runtime default; non-E3 and nested deployment keys
 * read through `ConfigPort` are declared beside them with their types and defaults.
 *
 * The schema is a descriptor, not a second configuration source: rows read live values through
 * `rows/row-kit.ts liveConfigPort` (`entry.options.config`), and every default below mirrors the
 * domain reader that owns the runtime fallback (domain is not importable from platform, so the
 * literals are repeated and `tests/rows/config-schema.test.ts` cross-checks them against the domain
 * constants). This module is the only family source that imports `@deepseek-ai/schemastery`; rows
 * re-export their schema as `Config`.
 */
import z from '@deepseek-ai/schemastery'

/** `runtime` row deployment config: commands.enabled=false disables the whole `/evolution` command surface. */
export const runtimeConfig = z.object({
  commands: z.object({ enabled: z.boolean().default(true) }),
})

/** `evolution-approval` row config (`domain/ops/approval.ts`, `domain/skills/write-shared.ts`). */
export const approvalConfig = z.object({
  /** `evolution-approval.enabled`: stage writes as pending proposals (default false = auto). */
  enabled: z.boolean().default(false).volatile(),
  /** `evolution-approval.pendingTtlMs`: pending window in ms; 0 never expires. */
  pendingTtlMs: z.number().min(0).default(0).volatile(),
  /** `evolution-approval.approvalConfirm`: confirm before operator approval; legacy `timeout` maps to `ask`. */
  approvalConfirm: z.union([z.const('auto'), z.const('ask'), z.const('timeout')]).default('auto').volatile(),
  /** `evolution-approval.stageForeground`: false stages only background-review writes (E2 deployment). */
  stageForeground: z.boolean().default(true),
})

/** `merge` row config (`domain/merge/config.ts`). */
export const mergeConfig = z.object({
  /** `merge.mergeApproval`: stage merge plans as pending proposals. */
  mergeApproval: z.boolean().default(false).volatile(),
  /** `merge.mergeSkippedTtlDays`: declared-only compatibility value; read for status, no retention consumer. */
  mergeSkippedTtlDays: z.number().min(0).default(0).volatile(),
  /** `merge.mergeRunTimeoutMinutes`: declared-only compatibility value; read for status, no timeout consumer. */
  mergeRunTimeoutMinutes: z.number().min(0).default(0).volatile(),
  /** `merge.mergePairTimeoutMinutes`: pair/authoring budget in minutes (E2 deployment). */
  mergePairTimeoutMinutes: z.number().min(1).default(15),
})

/** `skill-authoring` row config (`domain/skills/write-shared.ts`, `domain/curator/consolidate.ts`). */
export const skillAuthoringConfig = z.object({
  /** `skill-authoring.skillContentChars`: SKILL.md body character cap. */
  skillContentChars: z.number().min(1).default(100_000).volatile(),
  /** `skill-authoring.maxSkillFileBytes`: one support file's byte cap. */
  maxSkillFileBytes: z.number().min(1).default(1_048_576).volatile(),
  /** `skill-authoring.maxSkillNameLength`: skill name character cap. */
  maxSkillNameLength: z.number().min(1).default(64).volatile(),
  /** `skill-authoring.maxDescriptionLength`: description character cap. */
  maxDescriptionLength: z.number().min(1).default(1024).volatile(),
  /** `skill-authoring.descriptionStrict`: strict description validation. */
  descriptionStrict: z.boolean().default(false).volatile(),
  /** `skill-authoring.strictCrossSource`: declared-only compatibility value; no runtime consumer, never enforce from this knob. */
  strictCrossSource: z.boolean().default(false).volatile(),
  /** `skill-authoring.citationPolicy`: dangling citations are reported (`verify`) or refused (`refuse`). */
  citationPolicy: z.union([z.const('verify'), z.const('refuse')]).default('verify').volatile(),
  /** `skill-authoring.supportFileCharPolicy`: support-file character overage is reported or enforced. */
  supportFileCharPolicy: z.union([z.const('report'), z.const('enforce')]).default('report').volatile(),
  /** `skill-authoring.skillWriteConfirm`: confirmation before create / bare delete. */
  skillWriteConfirm: z.union([z.const('auto'), z.const('ask'), z.const('timeout')]).default('auto').volatile(),
  /** `skill-authoring.skillWriteConfirmTimeoutSeconds`: wait budget for `timeout` mode. */
  skillWriteConfirmTimeoutSeconds: z.number().min(1).default(120).volatile(),
  /** `skill-authoring.skillWriteSummaryChars`: one-line change summary cap (E2 internal). */
  skillWriteSummaryChars: z.number().min(1).default(50),
  /** `skill-authoring.referenceRewrite`: consolidate citation rewrite policy (E2 deployment). */
  referenceRewrite: z.union([z.const('off'), z.const('plan'), z.const('apply')]).default('plan'),
  /** `skill-authoring.archiveRetention`: archive retention policy (E2 deployment; retained by the kernel). */
  archiveRetention: z.union([z.const('report'), z.const('prune')]).default('report'),
  /** `skill-authoring.skillVersionKeep`: content versions kept per skill (E2 deployment). */
  skillVersionKeep: z.number().min(1).default(20),
})

/** `curator` row config (`domain/curator/settings.ts`, `domain/skills/health/health.ts`). */
export const curatorConfig = z.object({
  /** `curator.curatorIntervalHours`: minimum hours between deterministic passes. */
  curatorIntervalHours: z.number().min(1).default(168).volatile(),
  /** `curator.staleAfterDays`: inactive days before a skill counts as stale. */
  staleAfterDays: z.number().min(1).default(30).volatile(),
  /** `curator.archiveAfterDays`: inactive days before a stale skill is archived. */
  archiveAfterDays: z.number().min(1).default(90).volatile(),
  /** `curator.minIdleHours`: idle hours before an automatic pass; 0 disables the gate. */
  minIdleHours: z.number().min(0).default(2).volatile(),
  /** `curator.minIdleFailOpen`: let the idle gate open when the activity probe is unavailable. */
  minIdleFailOpen: z.boolean().default(true).volatile(),
  /** `curator.llmReview`: optional LLM nomination pass on top of the deterministic lifecycle. */
  llmReview: z.boolean().default(false).volatile(),
  /** `curator.curatorReviewMaxTokens`: token budget for one model pick. */
  curatorReviewMaxTokens: z.number().min(1).default(2_048).volatile(),
  /** `curator.curatorReviewTimeoutMs`: model pick timeout (32-bit timer ceiling). */
  curatorReviewTimeoutMs: z.number().min(1).max(2_147_483_647).default(300_000).volatile(),
  /** `curator.healthSoftBodyTokens`: soft body-token line (20k chars on the 2.75 chars/token basis). */
  healthSoftBodyTokens: z.number().min(1).default(7_273).volatile(),
  /** `curator.healthSoftBodyChars`: legacy character line; absent means the token budget applies. */
  healthSoftBodyChars: z.number().min(1).volatile(),
  /** `curator.healthStampDensityPerKb`: timestamp marks per KB that flag a log-like body. */
  healthStampDensityPerKb: z.number().min(1).default(2).volatile(),
  /** `curator.healthChurnMinPatches`: consecutive writes without a read that flag write-only. */
  healthChurnMinPatches: z.number().min(1).default(20).volatile(),
  /** `curator.enabled`: curator row master switch. */
  enabled: z.boolean().default(true),
  /** `curator.autoStart`: arm the row's 60s automatic curator tick (gated by enabled/interval/pause). */
  autoStart: z.boolean().default(true),
  /** `curator.qualityWarnStaleAfterDays`: age at which a low quality score warns (E2). */
  qualityWarnStaleAfterDays: z.number().min(1).default(7),
  /** `curator.excludeSkillNames`: names the lifecycle and gates never touch. */
  excludeSkillNames: z.array(z.string()).default([]),
  /** `curator.manageUnmanaged`: let curation adopt unmanaged entries (E2). */
  manageUnmanaged: z.boolean().default(false),
  /** `curator.pruneBuiltins`: allow pruning bundled builtins (E2). */
  pruneBuiltins: z.boolean().default(false),
  /** `curator.referencedSkillNames`: names referenced by other skills (E2). */
  referencedSkillNames: z.array(z.string()).default([]),
  /** `curator.protectedSkillNames`: protected names (effective source; `skills.protectedSkillNames` is the migration alias). */
  protectedSkillNames: z.array(z.string()).default([]),
  /** `curator.bootGraceSeconds`: declared E2 start-up grace; no runtime reader yet. */
  bootGraceSeconds: z.number().min(0).default(10),
  /** `curator.curatorProvider`: model provider id for the LLM nomination pass (E2). */
  curatorProvider: z.string().default('deepseek-official'),
  /** `curator.curatorModel`: model id for the LLM nomination pass (E2). */
  curatorModel: z.string().default('deepseek-v4-pro'),
})

/** `maintenance` row config (`domain/ops/maintenance.ts`). */
export const maintenanceConfig = z.object({
  /** `maintenance.maintainHandoffOnSettle`: hand the report to the model when a scan settles. */
  maintainHandoffOnSettle: z.boolean().default(false).volatile(),
  /** `maintenance.maintainCooldownMs`: minimum gap between scans. */
  maintainCooldownMs: z.number().min(0).default(30_000),
  /** `maintenance.maintainTimeoutMs`: one scan's timeout. */
  maintainTimeoutMs: z.number().min(1).default(600_000),
})

/** `review` row config (`domain/review/{service,analyzers,model}.ts`, `domain/skills/replay.ts`). */
export const reviewConfig = z.object({
  /** `review.sessionScoped`: auto-review only while the platform's nearest tool root exposes family tools (chat preset is natively filtered). */
  sessionScoped: z.boolean().default(false),
  /** `review.reviewSkillInterval`: tool-call interval for skill reviews. */
  reviewSkillInterval: z.number().min(1).default(10).volatile(),
  /** `review.reviewMemoryInterval`: tool-call interval for memory reviews. */
  reviewMemoryInterval: z.number().min(1).default(10).volatile(),
  /** `review.skillReviewTrigger`: cadence, completion, or both. */
  skillReviewTrigger: z.union([z.const('cadence'), z.const('completion'), z.const('both')]).default('cadence').volatile(),
  /** `review.skillReviewCompletionMinToolCalls`: completion-channel threshold. */
  skillReviewCompletionMinToolCalls: z.number().min(1).default(20).volatile(),
  /** `review.reviewEnabled`: review master switch. */
  reviewEnabled: z.boolean().default(true).volatile(),
  /** `review.reviewMode`: `aux` frozen-prefix in-process; `inject` parent-session compatibility mode. */
  reviewMode: z.union([z.const('inject'), z.const('aux')]).default('aux').volatile(),
  /** `review.reviewNotice`: result notice mode for aux reviews (errors-only by default). */
  reviewNotice: z.union([z.const('errors'), z.const('all'), z.const('off'), z.boolean()]).default('errors').volatile(),
  /** `review.reviewWakeInject`: inject a wake message for a pending notice. */
  reviewWakeInject: z.boolean().default(true).volatile(),
  /** `review.modelWhitelistMode`: optional model whitelist mode (default off); any raw type is accepted so bad values never reject the row. */
  modelWhitelistMode: z.any().default(false).volatile(),
  /** `review.modelWhitelist`: ordered ModelRoute[]; any raw type is accepted and validated by readWhitelist. */
  modelWhitelist: z.any().default([]).volatile(),
  /** `review.reviewTimeoutMs`: one review execution budget. */
  reviewTimeoutMs: z.number().min(1).max(2_147_483_647).default(300_000),
  /** `review.reviewMaxRounds`: tool rounds per review execution. */
  reviewMaxRounds: z.number().min(1).max(200).default(12),
  /** `review.reviewMaxToolCalls`: tool calls per review execution. */
  reviewMaxToolCalls: z.number().min(1).max(500).default(50),
  /** `review.substantiveMinToolCalls`: substantive-turn threshold (deployment; not read by the 1.0 service). */
  substantiveMinToolCalls: z.number().min(1).default(3),
  /** `review.substantiveMinUserChars`: substantive-turn user-character threshold (deployment). */
  substantiveMinUserChars: z.number().min(1).default(200),
  /** `review.substantiveMinAgentChars`: substantive-turn assistant-character threshold (deployment). */
  substantiveMinAgentChars: z.number().min(1).default(500),
  /** `review.analyzers.*`: analyzer switches and their read-time settings. */
  analyzers: z.object({
    threat: z.object({
      enabled: z.boolean().default(true),
      maxScanChars: z.number().default(65_536),
      threatExemptLabels: z.array(z.string()).default([]),
    }),
    feedback: z.object({
      enabled: z.boolean().default(true),
      qualityWarnThreshold: z.number().min(-1).max(1).default(-0.25),
    }),
    learningGraph: z.object({ enabled: z.boolean().default(true) }),
    replay: z.object({
      enabled: z.boolean().default(true),
      maxPlans: z.number().default(50),
      weights: z.object({
        accepted: z.number().default(10),
        rejectedPenalty: z.number().default(15),
        evidence: z.number().default(2),
        cost: z.number().default(0.001),
      }),
    }),
  }),
  /** `review.activity.*`: activity window switch and item cap. */
  activity: z.object({
    enabled: z.boolean().default(true),
  }),
  /** `review.threat.*`: legacy fallback aliases read when `review.analyzers.threat.*` is absent. */
  threat: z.object({
    enabled: z.boolean(),
    maxScanChars: z.number(),
    threatExemptLabels: z.array(z.string()),
  }),
})

/** `memory` row config (`domain/memory/{memory-model,memory-service}.ts`, `rows/memory.ts`). */
export const memoryConfig = z.object({
  /** `memory.memoryChars`: character budget for MEMORY.md. */
  memoryChars: z.number().min(1).default(2_200).volatile(),
  /** `memory.userChars`: character budget for USER.md. */
  userChars: z.number().min(1).default(1_375).volatile(),
  /** `memory.memoryTokens`: estimated-token budget for MEMORY.md. */
  memoryTokens: z.number().min(1).default(800).volatile(),
  /** `memory.userTokens`: estimated-token budget for USER.md. */
  userTokens: z.number().min(1).default(500).volatile(),
  /** `memory.addDatePrefix`: prefix new entries with `## YYYY-MM-DD`. */
  addDatePrefix: z.boolean().default(false).volatile(),
  /** `memory.maxConsolidationFailures`: declared E3 knob (no 1.0 consumer; value does not change behavior). */
  maxConsolidationFailures: z.number().min(1).default(3).volatile(),
  /** `memory.entryPreviewChars`: preview width of entries echoed in tool results. */
  entryPreviewChars: z.number().min(1).default(200).volatile(),
  /** `memory.files.enabled`: built-in files/DB provider switch; false makes the tool `MEMORY_UNAVAILABLE`. */
  files: z.object({ enabled: z.boolean().default(true) }),
  /** `memory.modelTool`: register the model-facing `memory` tool (all=true, host=false per install). */
  modelTool: z.boolean().default(true),
  /** `memory.provider`: selected provider name (non-empty other than `providerName` is unavailable). */
  provider: z.string().default(''),
  /** `memory.providerName`: expected provider name (built-in `files`). */
  providerName: z.string().default('files'),
  /** `memory.root`: explicit memory materialization root (deployment; empty = `<DSH_HOME>/memories`). */
  root: z.string().default(''),
})
