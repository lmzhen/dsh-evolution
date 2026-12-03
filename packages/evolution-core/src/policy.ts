/**
 * Immutable evolution policy service.
 * The policy is the control plane. Model plans may not change it.
 * @module @deepseek-ai/dsh-evolution-core/policy
 */

import { asRecord } from './guards.ts'
import { Service } from '@deepseek-ai/cordis'
import type { Context as CordisContext } from '@deepseek-ai/cordis'
import type { Context as HostContext } from '@deepseek-ai/cordis/src/context.ts'

type Context = CordisContext & HostContext
import { toolsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import {
  DEFAULT_REVIEW_MEMORY_INTERVAL,
  DEFAULT_REVIEW_SKILL_INTERVAL,
  DEFAULT_SUBSTANTIVE_MIN_TOOL_CALLS,
  DEFAULT_SUBSTANTIVE_MIN_USER_CHARS,
  FORBIDDEN_CONTROL_KEYS,
  PROTECTED_BUILTIN_SKILLS,
  DEFAULT_SUBSTANTIVE_MIN_AGENT_CHARS,
  DEFAULT_CURATOR_INTERVAL_HOURS,
  DEFAULT_STALE_AFTER_DAYS,
  EVOLUTION_WRITE_TOOLS,
  DEFAULT_ARCHIVE_AFTER_DAYS,
  DEFAULT_MEMORY_CHAR_LIMIT,
  DEFAULT_USER_CHAR_LIMIT,
  DEFAULT_SKILL_CONTENT_CHARS,
  DEFAULT_CURATOR_MODEL,
} from './constants.ts'
import {
  DEFAULT_CITATION_POLICY,
  DEFAULT_REFERENCE_REWRITE_POLICY,
  DEFAULT_ARCHIVE_RETENTION_POLICY,
  DEFAULT_SUPPORT_FILE_CHAR_POLICY,
  POLICY_STAGE_DEFAULTS,
  type ArchiveRetentionPolicy,
  type CitationPolicy,
  type ReferenceRewritePolicy,
  type SupportFileCharPolicy,
} from './limits.ts'
import { clampedNumber } from './numeric.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    evolutionPolicy: EvolutionPolicy
  }
}

export interface PolicySnapshot {
  version: 1
  reviewMemoryInterval: number
  reviewSkillInterval: number
  substantiveMinToolCalls: number
  substantiveMinUserChars: number
  substantiveMinAgentChars: number
  reviewMode: 'inject' | 'aux'
  curatorModel: string
  memoryChars: number
  userChars: number
  /** Optional judged token budgets; absent keeps the legacy char budgets in force. */
  memoryTokens?: number
  userTokens?: number
  skillContentChars: number
  curatorIntervalHours: number
  staleAfterDays: number
  /** Write-behaviour stages (0.5.0, design §16.7) — see the Config schema. */
  citationPolicy: CitationPolicy
  referenceRewrite: ReferenceRewritePolicy
  archiveRetention: ArchiveRetentionPolicy
  supportFileCharPolicy: SupportFileCharPolicy
  archiveAfterDays: number
  protectedSkillNames: readonly string[]
}

export interface Config {
  reviewMemoryInterval?: number
  reviewSkillInterval?: number
  substantiveMinToolCalls?: number
  substantiveMinUserChars?: number
  substantiveMinAgentChars?: number
  reviewMode?: 'inject' | 'aux'
  curatorModel?: string
  memoryChars?: number
  userChars?: number
  memoryTokens?: number
  userTokens?: number
  skillContentChars?: number
  curatorIntervalHours?: number
  staleAfterDays?: number
  archiveAfterDays?: number
  protectedSkillNames?: string[]
  citationPolicy?: CitationPolicy
  referenceRewrite?: ReferenceRewritePolicy
  archiveRetention?: ArchiveRetentionPolicy
  supportFileCharPolicy?: SupportFileCharPolicy
}

export const Config: Schema<Config> = z.object({
  reviewMemoryInterval: z.number().min(1).default(DEFAULT_REVIEW_MEMORY_INTERVAL),
  reviewSkillInterval: z.number().min(1).default(DEFAULT_REVIEW_SKILL_INTERVAL),
  substantiveMinToolCalls: z.number().min(1).default(DEFAULT_SUBSTANTIVE_MIN_TOOL_CALLS),
  substantiveMinUserChars: z.number().min(1).default(DEFAULT_SUBSTANTIVE_MIN_USER_CHARS),
  substantiveMinAgentChars: z.number().min(1).default(DEFAULT_SUBSTANTIVE_MIN_AGENT_CHARS),
  // V7-15 (0.3.44): closed union — a typo cannot silently select a fourth
  // behavior. H-03 correction: schemastery REJECTS an unmatching
  // value at LOADER time (the union keeps the config surface closed for
  // config authors); the clamp branch below only covers DIRECT construction
  // / legacy reads that bypass the loader schema. The former "strips an
  // unmatching value" wording was wrong and contradicted the V5-33 comment
  // inside the clamp.
  // 0.3.74: mirrors the review plugin's default (aux) — the policy snapshot
  // overrides the plugin config, so the two defaults must not diverge.
  reviewMode: z.union([z.const('inject'), z.const('aux')]).default('aux'),
  curatorModel: z.string().default(DEFAULT_CURATOR_MODEL),
  memoryChars: z.number().min(1).default(DEFAULT_MEMORY_CHAR_LIMIT),
  userChars: z.number().min(1).default(DEFAULT_USER_CHAR_LIMIT),
  memoryTokens: z.number().min(1),
  userTokens: z.number().min(1),
  skillContentChars: z.number().min(1).default(DEFAULT_SKILL_CONTENT_CHARS),
  curatorIntervalHours: z.number().min(1).default(DEFAULT_CURATOR_INTERVAL_HOURS),
  staleAfterDays: z.number().min(1).default(DEFAULT_STALE_AFTER_DAYS),
  archiveAfterDays: z.number().min(1).default(DEFAULT_ARCHIVE_AFTER_DAYS),
  protectedSkillNames: z.array(z.string()).default([]),
  // 0.5.0 (§16.7): the four write-behaviour STAGES become deployment policy, so a
  // stage can be switched in cordis.yml instead of by editing a default constant.
  // Closed unions: the cordis loader rejects an unknown value at load, which is the
  // same posture `reviewMode` takes.
  citationPolicy: z.union([z.const('verify'), z.const('refuse')]).default(POLICY_STAGE_DEFAULTS.citationPolicy),
  referenceRewrite: z.union([z.const('off'), z.const('plan'), z.const('apply')]).default(POLICY_STAGE_DEFAULTS.referenceRewrite),
  archiveRetention: z.union([z.const('report'), z.const('prune')]).default(POLICY_STAGE_DEFAULTS.archiveRetention),
  supportFileCharPolicy: z.union([z.const('report'), z.const('enforce')]).default(POLICY_STAGE_DEFAULTS.supportFileCharPolicy),
})

export class EvolutionPolicy extends Service {
  static Config: Schema<Config> = Config
  readonly snapshot: PolicySnapshot

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'evolutionPolicy')
    // DSH-native monotonic guard: policy denials run after the extensible
    // pre-execute waterfall and cannot be overridden by later listeners.
    // v28 G6.1 (UP-01): the guard function uses the upstream `ToolGuard` type
    // (the same anchor evolution-threat adopted for P2-13) instead of a
    // hand-written structural cast — an upstream contract change now fails
    // this package's compile instead of silently detyping the denial.
    ctx.inject(['tools'], (toolCtx) => {
      const tools = toolsPort(toolCtx)
      if (tools === undefined) return
      toolCtx.effect(() => tools.guard(exec => this.guardReason(exec.name, exec.arguments)), 'evolution-policy.tools-guard')
    })
    // G3.1 (0.3.23): every numeric snapshot field is clamped to at least 1.
    // 0 / negative / NaN / ±Infinity fall back to the shared default (a 0 is
    // never a "disabled" meaning). The schema `.min(1)` rejects 0/negative at
    // config load; this clamp covers NaN/±Infinity (which schemastery lets
    // through) and any value reaching the snapshot outside the schema. Warn
    // once when a user-supplied value had to be corrected.
    const clamped: string[] = []
    const field = (name: string, value: number | undefined, fallback: number): number => {
      const result = clampedNumber(value, fallback, { min: 1 })
      if (value !== undefined && result !== value) clamped.push(name)
      return result
    }
    const memoryChars = field('memoryChars', config.memoryChars, DEFAULT_MEMORY_CHAR_LIMIT)
    const userChars = field('userChars', config.userChars, DEFAULT_USER_CHAR_LIMIT)
    this.snapshot = Object.freeze({
      version: 1 as const,
      reviewMemoryInterval: field('reviewMemoryInterval', config.reviewMemoryInterval, DEFAULT_REVIEW_MEMORY_INTERVAL),
      reviewSkillInterval: field('reviewSkillInterval', config.reviewSkillInterval, DEFAULT_REVIEW_SKILL_INTERVAL),
      substantiveMinToolCalls: field('substantiveMinToolCalls', config.substantiveMinToolCalls, DEFAULT_SUBSTANTIVE_MIN_TOOL_CALLS),
      substantiveMinUserChars: field('substantiveMinUserChars', config.substantiveMinUserChars, DEFAULT_SUBSTANTIVE_MIN_USER_CHARS),
      substantiveMinAgentChars: field('substantiveMinAgentChars', config.substantiveMinAgentChars, DEFAULT_SUBSTANTIVE_MIN_AGENT_CHARS),
      reviewMode: (() => {
        // V5-33 (0.3.31): an invalid reviewMode string fell silently — the
        // numeric fields beside it all warn once; the string surface got the
        // same posture. V7-15 (0.3.44): the type is a closed union and the
        // cordis loader REJECTS an invalid value at load, so the clamp's
        // mismatch branch is unreachable by construction — the fallback below
        // serves direct construction / legacy reads. 0.3.74: the fallback is
        // 'aux', matching the schema default and the review plugin's default
        // (only an explicit 'inject' selects the debug parent-session split).
        return config.reviewMode === 'inject' ? 'inject' : 'aux'
      })(),
      curatorModel: config.curatorModel ?? DEFAULT_CURATOR_MODEL,
      memoryChars,
      userChars,
      ...(config.memoryTokens === undefined ? {} : { memoryTokens: field('memoryTokens', config.memoryTokens, 1) }),
      ...(config.userTokens === undefined ? {} : { userTokens: field('userTokens', config.userTokens, 1) }),
      skillContentChars: field('skillContentChars', config.skillContentChars, DEFAULT_SKILL_CONTENT_CHARS),
      curatorIntervalHours: field('curatorIntervalHours', config.curatorIntervalHours, DEFAULT_CURATOR_INTERVAL_HOURS),
      staleAfterDays: field('staleAfterDays', config.staleAfterDays, DEFAULT_STALE_AFTER_DAYS),
      // V5-33 posture applied to the stage unions: the loader already rejects an
      // unknown value, so these branches only serve direct construction / legacy
      // reads that bypass the schema.
      citationPolicy: config.citationPolicy === 'refuse' ? 'refuse' : DEFAULT_CITATION_POLICY,
      referenceRewrite: config.referenceRewrite === 'off' || config.referenceRewrite === 'apply'
        ? config.referenceRewrite
        : DEFAULT_REFERENCE_REWRITE_POLICY,
      archiveRetention: config.archiveRetention === 'prune' ? 'prune' : DEFAULT_ARCHIVE_RETENTION_POLICY,
      supportFileCharPolicy: config.supportFileCharPolicy === 'enforce' ? 'enforce' : DEFAULT_SUPPORT_FILE_CHAR_POLICY,
      archiveAfterDays: field('archiveAfterDays', config.archiveAfterDays, DEFAULT_ARCHIVE_AFTER_DAYS),
      // PLAN S4.2 (2026-09-16): the builtin protected face is the core single
      // source (PROTECTED_BUILTIN_SKILLS — the same set the curator enforces);
      // the inline 'plan' literal here was a second copy that could drift.
      protectedSkillNames: Object.freeze([...new Set([...PROTECTED_BUILTIN_SKILLS, ...(config.protectedSkillNames ?? [])])]),
    })
    if (clamped.length > 0) {
      ctx.logger.warn(`evolution-policy: ${clamped.join(', ')} provided an invalid value; falling back to the default`)
    }
  }

  get(): PolicySnapshot {
    return this.snapshot
  }

  guardReason(toolName: string, args: unknown): string | undefined {
    // 0.3.17 (E-28): the forbidden-key list used to be a local copy and only
    // covered the TOP-LEVEL args of a memory call — `operations[]` entries
    // (the atomic-batch shape the threat scanner already treats as real)
    // carried control-plane keys unchecked. Both fixed via the core constant
    // (S3.10) and the inner scan (E-28).
    // 0.3.20 (N-5): the write-tool set is the core single source (was a local
    // hardcoded pair that drifted from the S3.10 constant).
    if (EVOLUTION_WRITE_TOOLS.includes(toolName as (typeof EVOLUTION_WRITE_TOOLS)[number])) {
      const scan = (candidate: Record<string, unknown>): string | undefined => {
        for (const forbidden of FORBIDDEN_CONTROL_KEYS) {
          if (forbidden in candidate) return `evolution-policy: tool call may not mutate ${forbidden}`
        }
        return undefined
      }
      const record = asRecord(args)
      // Not a plain mapping ⇒ nothing this scanner knows how to judge.
      if (record === undefined) return undefined
      const top = scan(record)
      if (top) return top
      if (Array.isArray(record.operations)) {
        for (const op of record.operations) {
          // Same guard as above, one level down: a non-mapping entry has nothing to judge.
          const opRecord = asRecord(op)
          if (opRecord === undefined) continue
          const inner = scan(opRecord)
          if (inner) return inner
        }
      }
    }
    return undefined
  }
}


export default EvolutionPolicy
