/**
 * Row Config schemas for the seven E3 rows (DCR-G5-2): the platform settings surface projects a row
 * form from its exported `Config` schema (`settings/describe` keeps only schemas with a non-empty
 * `volatileForm`; `settings/mutate` only writes beneath a `.volatile()` node). These tests pin:
 * - all seven rows export `Config` (`@deepseek-ai/schemastery`) while keeping name/inject/apply;
 * - `volatileForm`-equivalent projection yields exactly the 44 E3 fields from `settings/params.ts`
 *   (relative key, order and set), and every non-E3 key is outside the form;
 * - schema defaults equal the domain reader defaults (runtime fallback ownership stays in domain);
 * - the shipped bundle-patch configs, nested deployment structures, legacy values and unknown keys
 *   all resolve without loss; E3 values project to plain values for the settings page;
 * - `liveConfigPort` + `createConfigPort` hand live row config to the domain readers unchanged.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import z from '@deepseek-ai/schemastery'
import { approvalConfig, curatorConfig, maintenanceConfig, memoryConfig, mergeConfig, reviewConfig, skillAuthoringConfig } from '../../src/platform/config-schema.ts'
import * as approvalRow from '../../src/rows/evolution-approval.ts'
import * as curatorRow from '../../src/rows/curator.ts'
import * as maintenanceRow from '../../src/rows/maintenance.ts'
import * as memoryRow from '../../src/rows/memory.ts'
import * as mergeRow from '../../src/rows/merge.ts'
import * as reviewRow from '../../src/rows/review.ts'
import * as skillAuthoringRow from '../../src/rows/skill-authoring.ts'
import { DEFAULT_ENTRY_PREVIEW_CHARS, DEFAULT_MEMORY_PROVIDER_NAME, readEntryPreviewChars, readMemoryProvider } from '../../src/rows/memory.ts'
import { liveConfigPort } from '../../src/rows/row-kit.ts'
import { PARAM_CARDS, effectiveValue, invalidReason, isOverridden } from '../../src/client/models/params.ts'
import { ROWS } from '../../src/shared/capabilities.ts'
import { createConfigPort } from '../../src/domain/policy/ports.ts'
import {
  WRITE_CONFIG_DEFAULTS, readApprovalSettings, readCitationPolicy, readConfirmSettings, readMaxSkillFileBytes, readProtectedSkillNames,
  readSkillLimits, readSupportFileCharPolicy, readSummaryLimit, readThreatSettings, readFeedbackEnabled,
} from '../../src/domain/skills/write-shared.ts'
import { readMemoryLimits, DEFAULT_MEMORY_CHAR_LIMIT, DEFAULT_USER_CHAR_LIMIT } from '../../src/domain/memory/memory-model.ts'
import { CURATOR_DEFAULTS, readCuratorSettings } from '../../src/domain/curator/settings.ts'
import { readReferenceRewritePolicy } from '../../src/domain/curator/consolidate.ts'
import { MERGE_CONFIG_DEFAULTS, readMergeConfig } from '../../src/domain/merge/config.ts'
import { MAINTENANCE_DEFAULTS, readMaintenanceSettings } from '../../src/domain/ops/maintenance.ts'
import { REVIEW_DEFAULTS } from '../../src/domain/review/model.ts'
import { resolveReviewSettings } from '../../src/domain/review/service.ts'
import { analyzerSwitches } from '../../src/domain/review/analyzers.ts'
import { DEFAULT_HEALTH_THRESHOLDS } from '../../src/domain/skills/health/health-model.ts'
import { DEFAULT_MAX_PLANS, DEFAULT_WEIGHTS } from '../../src/domain/skills/replay.ts'
import { FEEDBACK_WARN_THRESHOLD } from '../../src/domain/skills/health/health-model.ts'

type RowId = 'evolution-approval' | 'merge' | 'skill-authoring' | 'curator' | 'maintenance' | 'review' | 'memory'
const ROW_IDS: readonly RowId[] = ['evolution-approval', 'merge', 'skill-authoring', 'curator', 'maintenance', 'review', 'memory']
const SCHEMAS: Record<RowId, any> = {
  'evolution-approval': approvalConfig, merge: mergeConfig, 'skill-authoring': skillAuthoringConfig, curator: curatorConfig,
  maintenance: maintenanceConfig, review: reviewConfig, memory: memoryConfig,
}
const ROW_MODULES: Record<RowId, { name: string; inject: string[]; apply: unknown; Config: unknown }> = {
  'evolution-approval': approvalRow, merge: mergeRow, 'skill-authoring': skillAuthoringRow, curator: curatorRow,
  maintenance: maintenanceRow, review: reviewRow, memory: memoryRow,
}

/* ---------------- platform settings/schema.ts equivalents ---------------- */

/** Unwrap a resolved `Volatile` reference (the platform's `plainConfig`); recurses plain containers. */
function plain(value: any): any {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function' && Object.getOwnPropertySymbols(value).length > 0) return value.get()
  if (Array.isArray(value)) return value.map(plain)
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]))
  return value
}

/** Copy of `volatileForm` from the platform settings schema: keep only paths beneath `.volatile()`. */
function plainSchema(schema: any): any {
  const result = new z(schema.toJSON())
  const walk = (node: any): void => {
    delete node.meta.volatile
    for (const child of Object.values(node.dict ?? {})) walk(child)
    if (node.inner) walk(node.inner)
    for (const child of node.list ?? []) walk(child)
  }
  walk(result)
  return result
}

/** `volatileForm(schema)`: a plain form schema for the volatile fields, or undefined when none. */
function volatileForm(schema: any): any {
  if (schema.meta.volatile) return plainSchema(schema)
  if (schema.type === 'object') {
    const dict = Object.fromEntries(Object.entries(schema.dict ?? {}).flatMap(([key, child]) => {
      const field = volatileForm(child)
      return field === undefined ? [] : [[key, field]]
    }))
    return Object.keys(dict).length === 0 ? undefined : z.object(dict)
  }
  return undefined
}

/** `isVolatilePath(schema, path)` from the platform settings schema. */
function isVolatilePath(schema: any, path: readonly string[]): boolean {
  if (schema.meta.volatile) return true
  const [key, ...rest] = path
  const child = key === undefined ? undefined : schema.dict?.[key]
  return child !== undefined && isVolatilePath(child, rest)
}

/** `projectForm(form, value)` from the platform settings schema. */
function projectForm(form: any, value: any): any {
  if (form.type === 'object' && value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(form.dict ?? {}).flatMap((key) => value[key] === undefined ? [] : [[key, projectForm(form.dict[key], value[key])]]))
  }
  return value
}

/** Recursive volatile node paths (the form's relative keys, in schema order). */
function volatilePaths(schema: any, prefix: string[] = []): string[] {
  if (schema.meta.volatile) return [prefix.join('.')]
  if (schema.type === 'object') return Object.entries(schema.dict ?? {}).flatMap(([key, child]) => volatilePaths(child, [...prefix, key]))
  return []
}

/* ---------------- expected defaults (mirrored from the domain readers) ---------------- */

/** E3 defaults; `undefined` = no schema default (the field is unset until written). */
const E3_DEFAULTS: Record<RowId, Record<string, unknown>> = {
  'evolution-approval': { enabled: false, pendingTtlMs: 0, approvalConfirm: 'auto' },
  merge: { mergeApproval: false, mergeSkippedTtlDays: 0, mergeRunTimeoutMinutes: 0 },
  'skill-authoring': {
    skillContentChars: 100_000, maxSkillFileBytes: 1_048_576, maxSkillNameLength: 64, maxDescriptionLength: 1024, descriptionStrict: false,
    strictCrossSource: false, citationPolicy: 'verify', supportFileCharPolicy: 'report', skillWriteConfirm: 'auto', skillWriteConfirmTimeoutSeconds: 120,
  },
  curator: {
    curatorIntervalHours: 168, staleAfterDays: 30, archiveAfterDays: 90, minIdleHours: 2, minIdleFailOpen: true, llmReview: false,
    curatorReviewMaxTokens: 2_048, curatorReviewTimeoutMs: 300_000, healthSoftBodyTokens: 7_273, healthSoftBodyChars: undefined,
    healthStampDensityPerKb: 2, healthChurnMinPatches: 20,
  },
  maintenance: { maintainHandoffOnSettle: false },
  review: {
    reviewSkillInterval: 10, reviewMemoryInterval: 10, skillReviewTrigger: 'cadence', skillReviewCompletionMinToolCalls: 20,
    reviewEnabled: true, reviewMode: 'aux', reviewWakeInject: true, reviewNotice: 'errors',
    modelWhitelistMode: false, modelWhitelist: [],
  },
  memory: { memoryChars: 2_200, userChars: 1_375, memoryTokens: 800, userTokens: 500, addDatePrefix: false, maxConsolidationFailures: 3, entryPreviewChars: 200 },
}

test('7 rows export Config schemas and keep the Cordis row exports', () => {
  assert.equal(ROW_IDS.length, 7)
  for (const rowId of ROW_IDS) {
    const row = ROW_MODULES[rowId]
    assert.equal(row.Config, SCHEMAS[rowId], `${rowId} must re-export its Config schema`)
    assert.equal(typeof row.Config, 'function')
    assert.equal(typeof (row.Config as any).toJSON, 'function')
    assert.equal(typeof (row.Config as any)['~standard']?.validate, 'function')
    assert.equal((row.Config as any).type, 'object')
    assert.equal(row.name, rowId.startsWith('evolution-') ? rowId : `evolution-${rowId}`)
    assert.deepEqual(row.inject, ['evolution'])
    assert.equal(typeof row.apply, 'function')
  }
  assert.equal(approvalRow.name, 'evolution-approval')
  assert.equal(memoryRow.name, 'evolution-memory')
  assert.equal(skillAuthoringRow.name, 'evolution-skill-authoring')
})

test('volatileForm projection exposes exactly the 46 E3 fields across the 7 namespaces', () => {
  const seen: string[] = []
  let total = 0
  for (const card of PARAM_CARDS) {
    const rowId = card.row as RowId
    const schema = SCHEMAS[rowId]
    const keys = card.fields.map((field) => field.key)
    assert.deepEqual(volatilePaths(schema), keys, `${rowId}: volatile keys (order + set) must match params.ts`)
    assert.equal(new Set(keys).size, keys.length, `${rowId}: duplicate E3 key`)
    total += keys.length
    seen.push(...keys.map((key) => `${rowId}.${key}`))
    const form = volatileForm(schema)
    assert.ok(form !== undefined, `${rowId}: volatileForm must be defined`)
    assert.equal(form.type, 'object')
    assert.equal(form.meta.volatile, undefined)
    assert.deepEqual(Object.keys(form.dict), keys, `${rowId}: form fields must be the E3 keys`)
    for (const [key, child] of Object.entries(form.dict)) {
      assert.equal((child as any).meta.volatile, undefined, `${rowId}.${key}: projected leaf must be plain`)
      const isE3 = keys.includes(key)
      assert.equal(isE3, true)
    }
    // Every non-volatile root key stays outside the form and is not writable via mutate paths.
    for (const key of Object.keys(schema.dict)) {
      assert.equal(isVolatilePath(schema, [key]), keys.includes(key), `${rowId}.${key}: volatile path classification`)
      assert.equal(Object.hasOwn(form.dict, key), keys.includes(key))
    }
    assert.equal(isVolatilePath(schema, []), false)
    const json = form.toJSON()
    assert.equal(typeof json.uid, 'number')
    assert.equal(typeof json.refs, 'object')
    assert.equal(JSON.stringify(json).includes('"volatile":true'), false, `${rowId}: form JSON must not carry volatile markers`)
  }
  assert.equal(total, 46)
  assert.equal(new Set(seen).size, 46)
  assert.deepEqual([...seen].sort(), PARAM_CARDS.flatMap(card => card.fields).map((field) => field.id).sort())
  assert.deepEqual(E3_DEFAULTS['evolution-approval'] && Object.keys(E3_DEFAULTS['evolution-approval']), ['enabled', 'pendingTtlMs', 'approvalConfirm'])
})

test('E3 schema defaults equal the domain reader defaults', () => {
  for (const card of PARAM_CARDS) {
    const rowId = card.row as RowId
    const schema = SCHEMAS[rowId]
    for (const field of card.fields) {
      const node = schema.dict[field.key]
      assert.equal(node.meta.volatile, true, `${field.id}: must be volatile`)
      assert.deepEqual(node.meta.default, E3_DEFAULTS[rowId][field.key], `${field.id}: schema default`)
    }
  }
  // approval + merge + maintenance: defaults live in write-shared / merge config / maintenance settings.
  assert.equal(E3_DEFAULTS['evolution-approval'].enabled, WRITE_CONFIG_DEFAULTS['evolution-approval.enabled'])
  assert.equal(E3_DEFAULTS['evolution-approval'].approvalConfirm, 'auto')
  assert.deepEqual(readApprovalSettings(createConfigPort({})), { enabled: E3_DEFAULTS['evolution-approval'].enabled, stageForeground: true })
  const mergeDefaults = readMergeConfig(createConfigPort({}))
  assert.deepEqual(mergeDefaults, { approval: false, skippedTtlDays: 0, runTimeoutMinutes: 0, pairTimeoutMinutes: 15 })
  assert.equal(mergeDefaults.approval, E3_DEFAULTS.merge.mergeApproval)
  assert.equal(mergeDefaults.skippedTtlDays, E3_DEFAULTS.merge.mergeSkippedTtlDays)
  assert.equal(mergeDefaults.runTimeoutMinutes, E3_DEFAULTS.merge.mergeRunTimeoutMinutes)
  assert.equal(mergeDefaults.approval, MERGE_CONFIG_DEFAULTS.approval)
  assert.equal(mergeDefaults.pairTimeoutMinutes, SCHEMAS.merge.dict.mergePairTimeoutMinutes.meta.default)
  const maintenanceDefaults = readMaintenanceSettings(createConfigPort({}))
  assert.deepEqual(maintenanceDefaults, MAINTENANCE_DEFAULTS)
  assert.equal(maintenanceDefaults.maintainHandoffOnSettle, E3_DEFAULTS.maintenance.maintainHandoffOnSettle)
  assert.equal(maintenanceDefaults.maintainCooldownMs, SCHEMAS.maintenance.dict.maintainCooldownMs.meta.default)
  assert.equal(maintenanceDefaults.maintainTimeoutMs, SCHEMAS.maintenance.dict.maintainTimeoutMs.meta.default)
  // skill-authoring: write-shared defaults and confirm defaults.
  for (const key of ['skillContentChars', 'maxSkillFileBytes', 'maxSkillNameLength', 'maxDescriptionLength', 'descriptionStrict', 'supportFileCharPolicy', 'skillWriteConfirm', 'skillWriteConfirmTimeoutSeconds'] as const) {
    assert.equal(E3_DEFAULTS['skill-authoring'][key], WRITE_CONFIG_DEFAULTS[`skill-authoring.${key}`], `skill-authoring.${key}`)
  }
  const limits = readSkillLimits(createConfigPort({}))
  assert.equal(limits.maxNameLength, E3_DEFAULTS['skill-authoring'].maxSkillNameLength)
  assert.equal(limits.maxDescriptionLength, E3_DEFAULTS['skill-authoring'].maxDescriptionLength)
  assert.equal(limits.maxSkillContentChars, E3_DEFAULTS['skill-authoring'].skillContentChars)
  assert.equal(limits.descriptionStrict, E3_DEFAULTS['skill-authoring'].descriptionStrict)
  assert.equal(readMaxSkillFileBytes(createConfigPort({})), E3_DEFAULTS['skill-authoring'].maxSkillFileBytes)
  assert.equal(readCitationPolicy(createConfigPort({})), E3_DEFAULTS['skill-authoring'].citationPolicy)
  assert.equal(readSupportFileCharPolicy(createConfigPort({})), E3_DEFAULTS['skill-authoring'].supportFileCharPolicy)
  assert.equal(readSummaryLimit(createConfigPort({})), SCHEMAS['skill-authoring'].dict.skillWriteSummaryChars.meta.default)
  const confirm = readConfirmSettings(createConfigPort({}), 'foreground')
  assert.equal(confirm.mode, E3_DEFAULTS['skill-authoring'].skillWriteConfirm)
  assert.equal(confirm.timeoutSeconds, E3_DEFAULTS['skill-authoring'].skillWriteConfirmTimeoutSeconds)
  assert.equal(readReferenceRewritePolicy(createConfigPort({})), 'plan')
  // curator: CURATOR_DEFAULTS + health thresholds.
  const curatorDefaults = readCuratorSettings(createConfigPort({}))
  assert.equal(curatorDefaults.curatorIntervalHours, E3_DEFAULTS.curator.curatorIntervalHours)
  assert.equal(curatorDefaults.curatorIntervalHours, CURATOR_DEFAULTS.curatorIntervalHours)
  assert.equal(curatorDefaults.staleAfterDays, E3_DEFAULTS.curator.staleAfterDays)
  assert.equal(curatorDefaults.staleAfterDays, CURATOR_DEFAULTS.staleAfterDays)
  assert.equal(curatorDefaults.archiveAfterDays, E3_DEFAULTS.curator.archiveAfterDays)
  assert.equal(curatorDefaults.archiveAfterDays, CURATOR_DEFAULTS.archiveAfterDays)
  assert.equal(curatorDefaults.minIdleHours, E3_DEFAULTS.curator.minIdleHours)
  assert.equal(curatorDefaults.minIdleFailOpen, E3_DEFAULTS.curator.minIdleFailOpen)
  assert.equal(curatorDefaults.llmReview, E3_DEFAULTS.curator.llmReview)
  assert.equal(curatorDefaults.curatorReviewMaxTokens, E3_DEFAULTS.curator.curatorReviewMaxTokens)
  assert.equal(curatorDefaults.curatorReviewMaxTokens, CURATOR_DEFAULTS.curatorReviewMaxTokens)
  assert.equal(curatorDefaults.curatorReviewTimeoutMs, E3_DEFAULTS.curator.curatorReviewTimeoutMs)
  assert.equal(curatorDefaults.curatorReviewTimeoutMs, CURATOR_DEFAULTS.curatorReviewTimeoutMs)
  assert.equal(curatorDefaults.qualityWarnStaleAfterDays, CURATOR_DEFAULTS.qualityWarnStaleAfterDays)
  assert.equal(curatorDefaults.qualityWarnStaleAfterDays, SCHEMAS.curator.dict.qualityWarnStaleAfterDays.meta.default)
  assert.equal(curatorDefaults.enabled, SCHEMAS.curator.dict.enabled.meta.default)
  assert.equal(curatorDefaults.autoStart, SCHEMAS.curator.dict.autoStart.meta.default)
  assert.deepEqual(curatorDefaults.protectedSkillNames, [])
  assert.equal(E3_DEFAULTS.curator.healthSoftBodyTokens, DEFAULT_HEALTH_THRESHOLDS.softBodyTokens)
  assert.equal(E3_DEFAULTS.curator.healthStampDensityPerKb, DEFAULT_HEALTH_THRESHOLDS.stampDensityPerKb)
  assert.equal(E3_DEFAULTS.curator.healthChurnMinPatches, DEFAULT_HEALTH_THRESHOLDS.churnMinPatches)
  assert.equal(SCHEMAS.curator.dict.healthSoftBodyChars.meta.default, undefined)
  // review: REVIEW_DEFAULTS + analyzer/activity defaults.
  const reviewDefaults = resolveReviewSettings(createConfigPort({}))
  assert.equal(reviewDefaults.reviewSkillInterval, E3_DEFAULTS.review.reviewSkillInterval)
  assert.equal(reviewDefaults.reviewMemoryInterval, E3_DEFAULTS.review.reviewMemoryInterval)
  assert.equal(reviewDefaults.reviewSkillInterval, REVIEW_DEFAULTS.reviewSkillInterval)
  assert.equal(reviewDefaults.reviewMemoryInterval, REVIEW_DEFAULTS.reviewMemoryInterval)
  assert.equal(reviewDefaults.skillReviewTrigger, E3_DEFAULTS.review.skillReviewTrigger)
  assert.equal(reviewDefaults.skillReviewCompletionMinToolCalls, E3_DEFAULTS.review.skillReviewCompletionMinToolCalls)
  assert.equal(reviewDefaults.reviewEnabled, E3_DEFAULTS.review.reviewEnabled)
  assert.equal(reviewDefaults.reviewMode, E3_DEFAULTS.review.reviewMode)
  assert.equal(reviewDefaults.reviewWakeInject, E3_DEFAULTS.review.reviewWakeInject)
  assert.equal(reviewDefaults.reviewNotice, E3_DEFAULTS.review.reviewNotice)
  assert.equal(reviewDefaults.reviewTimeoutMs, REVIEW_DEFAULTS.reviewTimeoutMs)
  assert.equal(reviewDefaults.reviewMaxRounds, REVIEW_DEFAULTS.reviewMaxRounds)
  assert.equal(reviewDefaults.reviewMaxToolCalls, REVIEW_DEFAULTS.reviewMaxToolCalls)
  assert.equal(reviewDefaults.substantiveMinToolCalls, REVIEW_DEFAULTS.substantiveMinToolCalls)
  assert.equal(reviewDefaults.substantiveMinUserChars, REVIEW_DEFAULTS.substantiveMinUserChars)
  assert.equal(reviewDefaults.substantiveMinAgentChars, REVIEW_DEFAULTS.substantiveMinAgentChars)
  assert.equal(SCHEMAS.review.dict.reviewTimeoutMs.meta.default, REVIEW_DEFAULTS.reviewTimeoutMs)
  assert.equal(SCHEMAS.review.dict.reviewMaxRounds.meta.default, REVIEW_DEFAULTS.reviewMaxRounds)
  assert.equal(SCHEMAS.review.dict.reviewMaxToolCalls.meta.default, REVIEW_DEFAULTS.reviewMaxToolCalls)
  assert.deepEqual(readThreatSettings(createConfigPort({})), { enabled: true, maxScanChars: 65_536, exemptLabels: [] })
  assert.equal(readFeedbackEnabled(createConfigPort({})), true)
  assert.equal(DEFAULT_MAX_PLANS, 50)
  assert.deepEqual(DEFAULT_WEIGHTS, { accepted: 10, rejectedPenalty: 15, evidence: 2, cost: 0.001 })
  assert.equal(FEEDBACK_WARN_THRESHOLD, -0.25)
  // memory: budget + preview + provider defaults.
  const memoryDefaults = readMemoryLimits(createConfigPort({}))
  assert.equal(memoryDefaults.memoryCharLimit, E3_DEFAULTS.memory.memoryChars)
  assert.equal(memoryDefaults.memoryCharLimit, DEFAULT_MEMORY_CHAR_LIMIT)
  assert.equal(memoryDefaults.userCharLimit, E3_DEFAULTS.memory.userChars)
  assert.equal(memoryDefaults.userCharLimit, DEFAULT_USER_CHAR_LIMIT)
  assert.equal(memoryDefaults.addDatePrefix, E3_DEFAULTS.memory.addDatePrefix)
  assert.equal(E3_DEFAULTS.memory.memoryTokens, Math.round(DEFAULT_MEMORY_CHAR_LIMIT / 2.75))
  assert.equal(E3_DEFAULTS.memory.userTokens, Math.round(DEFAULT_USER_CHAR_LIMIT / 2.75))
  assert.equal(E3_DEFAULTS.memory.maxConsolidationFailures, 3)
  assert.equal(E3_DEFAULTS.memory.entryPreviewChars, DEFAULT_ENTRY_PREVIEW_CHARS)
  assert.equal(readEntryPreviewChars(createConfigPort({})), DEFAULT_ENTRY_PREVIEW_CHARS)
  assert.deepEqual(readMemoryProvider(createConfigPort({})), { providerName: DEFAULT_MEMORY_PROVIDER_NAME, provider: '' })
  assert.equal(SCHEMAS.memory.dict.provider.meta.default, '')
  assert.equal(SCHEMAS.memory.dict.providerName.meta.default, DEFAULT_MEMORY_PROVIDER_NAME)
})

test('shipped bundle-patch configs resolve through each row schema (all and host install forms)', () => {
  const patchConfigOf = (rowId: RowId, form: 'all' | 'host'): Record<string, unknown> => {
    const row = (ROWS as readonly any[]).find((entry) => entry.id === rowId)
    assert.ok(row !== undefined, `capabilities row ${rowId}`)
    return { ...(row.config ?? {}), ...(form === 'all' ? (row.allConfig ?? {}) : (row.hostConfig ?? {})) }
  }
  for (const rowId of ROW_IDS) {
    for (const form of ['all', 'host'] as const) {
      const raw = patchConfigOf(rowId, form)
      if (rowId === 'skill-authoring' && form === 'host') {
        // host does not mount skill-authoring; its config is irrelevant, but an empty row config still resolves.
      }
      const resolved = plain(SCHEMAS[rowId](raw))
      for (const field of PARAM_CARDS.find((card) => card.row === rowId)!.fields) {
        assert.deepEqual(resolved[field.key], E3_DEFAULTS[rowId][field.key], `${rowId} (${form}) ${field.key} default/shipped value`)
      }
      if (rowId === 'memory') {
        assert.deepEqual(resolved.files, { enabled: true })
        assert.equal(resolved.modelTool, form === 'all')
        assert.equal(resolved.providerName, 'files')
      }
      if (rowId === 'review') {
        assert.equal(resolved.sessionScoped, true)
        assert.equal(resolved.reviewMode, 'aux')
        assert.equal(resolved.reviewEnabled, true)
        assert.deepEqual(resolved.analyzers.threat, { enabled: true, maxScanChars: 65_536, threatExemptLabels: [] })
        assert.equal(resolved.analyzers.feedback.enabled, true)
        assert.equal(resolved.analyzers.learningGraph.enabled, true)
        assert.equal(resolved.analyzers.replay.enabled, true)
        assert.equal(resolved.activity.enabled, true)
      }
      if (rowId === 'evolution-approval') {
        assert.equal(resolved.enabled, false)
        assert.equal(resolved.stageForeground, true)
      }
      if (rowId === 'curator') assert.equal(resolved.enabled, true)
    }
  }
})

test('schema accepts nested deployment config, legacy aliases and unknown keys without loss', () => {
  const reviewRaw = {
    reviewSkillInterval: 4, skillReviewTrigger: 'both', reviewEnabled: false,
    sessionScoped: true,
    analyzers: {
      threat: { enabled: false, maxScanChars: 1_234, threatExemptLabels: ['docs'], customThreat: true },
      feedback: { enabled: false, path: 'X:/fb.json', qualityWarnThreshold: 0.5 },
      learningGraph: { enabled: false },
      replay: { enabled: false, maxPlans: 7, weights: { accepted: 1 } },
      unknownAnalyzer: { x: 1 },
    },
    activity: { enabled: false, maxItems: 9 },
    threat: { enabled: true, maxScanChars: 999, threatExemptLabels: ['legacy'] },
    unknownKey: 'keep',
  }
  const review = reviewConfig(reviewRaw)
  assert.equal(review.reviewSkillInterval.get(), 4)
  assert.equal(review.skillReviewTrigger.get(), 'both')
  assert.equal(review.reviewEnabled.get(), false)
  assert.equal(review.sessionScoped, true)
  assert.equal(review.analyzers.threat.enabled, false)
  assert.equal(review.analyzers.threat.maxScanChars, 1_234)
  assert.deepEqual(review.analyzers.threat.threatExemptLabels, ['docs'])
  assert.equal(review.analyzers.threat.customThreat, true)
  assert.equal(review.analyzers.feedback.enabled, false)
  assert.equal(review.analyzers.feedback.path, 'X:/fb.json')
  assert.equal(review.analyzers.feedback.qualityWarnThreshold, 0.5)
  assert.equal(review.analyzers.learningGraph.enabled, false)
  assert.equal(review.analyzers.replay.enabled, false)
  assert.equal(review.analyzers.replay.maxPlans, 7)
  assert.deepEqual(plain(review.analyzers.replay.weights), { accepted: 1, rejectedPenalty: 15, evidence: 2, cost: 0.001 })
  assert.deepEqual(review.analyzers.unknownAnalyzer, { x: 1 })
  assert.equal(review.activity.enabled, false)
  assert.equal(review.activity.maxItems, 9)
  assert.deepEqual(review.threat, { enabled: true, maxScanChars: 999, threatExemptLabels: ['legacy'] })
  assert.equal(review.unknownKey, 'keep')
  // The legacy `review.threat.*` alias is only filled when configured; `analyzers.threat.*` supplies defaults.
  assert.deepEqual(reviewConfig({}).threat, { threatExemptLabels: [] })
  // `threatExemptLabels` default is [] and threat scanning defaults stay unchanged.
  assert.deepEqual(reviewConfig({}).analyzers.threat, { enabled: true, maxScanChars: 65_536, threatExemptLabels: [] })

  const memory = memoryConfig({
    root: 'X:/e/memories', files: { enabled: false }, modelTool: false, provider: 'files', providerName: 'files',
    memoryChars: 900, userChars: 400, memoryTokens: 300, userTokens: 200, addDatePrefix: true,
    maxConsolidationFailures: 5, entryPreviewChars: 50, unknownMemoryKey: true,
  })
  assert.equal(memory.root, 'X:/e/memories')
  assert.deepEqual(memory.files, { enabled: false })
  assert.equal(memory.modelTool, false)
  assert.equal(memory.memoryChars.get(), 900)
  assert.equal(memory.userChars.get(), 400)
  assert.equal(memory.memoryTokens.get(), 300)
  assert.equal(memory.userTokens.get(), 200)
  assert.equal(memory.addDatePrefix.get(), true)
  assert.equal(memory.maxConsolidationFailures.get(), 5)
  assert.equal(memory.entryPreviewChars.get(), 50)
  assert.equal(memory.unknownMemoryKey, true)

  // Legacy `approvalConfirm: 'timeout'` stays loadable and maps to `ask` in the approval view.
  const approval = approvalConfig({ enabled: true, stageForeground: false, pendingTtlMs: 2_500, approvalConfirm: 'timeout' })
  assert.equal(approval.enabled.get(), true)
  assert.equal(approval.stageForeground, false)
  assert.equal(approval.pendingTtlMs.get(), 2_500)
  assert.equal(approval.approvalConfirm.get(), 'timeout')
  assert.equal(approvalConfig({ approvalConfirm: 'ask' }).approvalConfirm.get(), 'ask')
  assert.throws(() => approvalConfig({ approvalConfirm: 'bogus' }), /expected/)

  const curator = curatorConfig({
    enabled: true, autoStart: false, curatorIntervalHours: 12, staleAfterDays: 5, archiveAfterDays: 60, qualityWarnStaleAfterDays: 6,
    minIdleHours: 0, minIdleFailOpen: false, llmReview: true, curatorReviewMaxTokens: 100, curatorReviewTimeoutMs: 200,
    healthSoftBodyTokens: 300, healthSoftBodyChars: 400, healthStampDensityPerKb: 3, healthChurnMinPatches: 4,
    excludeSkillNames: ['a'], protectedSkillNames: ['plan', 'x'], manageUnmanaged: true, pruneBuiltins: true,
    referencedSkillNames: ['r'], bootGraceSeconds: 20, curatorProvider: 'p', curatorModel: 'm', root: 'ignored-legacy',
  })
  assert.equal(curator.curatorIntervalHours.get(), 12)
  assert.equal(curator.healthSoftBodyChars.get(), 400)
  assert.deepEqual(curator.protectedSkillNames, ['plan', 'x'])
  assert.equal(curator.bootGraceSeconds, 20)
  assert.equal(curator.root, 'ignored-legacy')

  const authoring = skillAuthoringConfig({
    skillContentChars: 5_000, maxSkillFileBytes: 500, maxSkillNameLength: 10, maxDescriptionLength: 20, descriptionStrict: true,
    strictCrossSource: true, citationPolicy: 'refuse', supportFileCharPolicy: 'enforce', skillWriteConfirm: 'timeout',
    skillWriteConfirmTimeoutSeconds: 30, skillWriteSummaryChars: 12, referenceRewrite: 'apply', archiveRetention: 'prune', skillVersionKeep: 4,
  })
  assert.equal(authoring.skillContentChars.get(), 5_000)
  assert.equal(authoring.citationPolicy.get(), 'refuse')
  assert.equal(authoring.skillWriteConfirm.get(), 'timeout')
  assert.equal(authoring.referenceRewrite, 'apply')
  assert.equal(authoring.archiveRetention, 'prune')
  assert.equal(authoring.skillVersionKeep, 4)

  const merge = mergeConfig({ mergeApproval: true, mergeSkippedTtlDays: 7, mergeRunTimeoutMinutes: 30, mergePairTimeoutMinutes: 9 })
  assert.equal(merge.mergeApproval.get(), true)
  assert.equal(merge.mergeSkippedTtlDays.get(), 7)
  assert.equal(merge.mergeRunTimeoutMinutes.get(), 30)
  assert.equal(merge.mergePairTimeoutMinutes, 9)

  const maintenance = maintenanceConfig({ maintainHandoffOnSettle: true, maintainCooldownMs: 1, maintainTimeoutMs: 2 })
  assert.equal(maintenance.maintainHandoffOnSettle.get(), true)
  assert.equal(maintenance.maintainCooldownMs, 1)
  assert.equal(maintenance.maintainTimeoutMs, 2)
})

test('settings-page projection reads plain E3 values; overrides are user-layer presence', () => {
  for (const card of PARAM_CARDS) {
    const rowId = card.row as RowId
    const schema = SCHEMAS[rowId]
    const form = volatileForm(schema)
    const value = projectForm(form, plain(schema({})))
    const user = projectForm(form, {})
    const snapshot = { value, base: value, user }
    for (const field of card.fields) {
      const expected = E3_DEFAULTS[rowId][field.key]
      if (expected === undefined) {
        assert.equal(Object.hasOwn(value, field.key), false, `${field.id}: unset default stays absent`)
        assert.equal(effectiveValue(snapshot, field), undefined)
      } else {
        assert.equal(Object.hasOwn(value, field.key), true, `${field.id}: default present in value`)
        assert.deepEqual(effectiveValue(snapshot, field), expected, `${field.id}: effectiveValue`)
      }
      assert.equal(isOverridden(snapshot, field), false)
    }
    const first = card.fields[0]!
    // A user-layer write is reported in `value` (effective), `user` (override presence) and flagged overridden.
    const overridden = { ...value, [first.key]: 'user-value' }
    const snapshotWithOverride = { value: overridden, base: value, user: { [first.key]: 'user-value' } }
    assert.equal(effectiveValue(snapshotWithOverride, first), 'user-value')
    assert.equal(isOverridden(snapshotWithOverride, first), true)
  }
})

test('liveConfigPort + createConfigPort feed live row config to domain readers unchanged', () => {
  const entries = [
    { options: { id: 'evolution-approval', config: { enabled: true, stageForeground: false, pendingTtlMs: 5_000, approvalConfirm: 'ask' } } },
    { options: { id: 'merge', config: { mergeApproval: true, mergeSkippedTtlDays: 7, mergeRunTimeoutMinutes: 30, mergePairTimeoutMinutes: 9 } } },
    { options: { id: 'maintenance', config: { maintainHandoffOnSettle: true, maintainCooldownMs: 123, maintainTimeoutMs: 456 } } },
    { options: { id: 'curator', config: {
      enabled: false, autoStart: false, curatorIntervalHours: 12, staleAfterDays: 5, archiveAfterDays: 60, qualityWarnStaleAfterDays: 6,
      minIdleHours: 0, minIdleFailOpen: false, llmReview: true, curatorReviewMaxTokens: 100, curatorReviewTimeoutMs: 200,
      healthSoftBodyTokens: 300, healthSoftBodyChars: 400, healthStampDensityPerKb: 3, healthChurnMinPatches: 4,
      excludeSkillNames: ['a'], protectedSkillNames: ['plan', 'x'], manageUnmanaged: true, pruneBuiltins: true, referencedSkillNames: ['r'],
    } } },
    { options: { id: 'review', config: {
      reviewSkillInterval: 3, reviewMemoryInterval: 4, skillReviewTrigger: 'both', skillReviewCompletionMinToolCalls: 7, reviewEnabled: false,
    reviewMode: 'inject', reviewWakeInject: false, reviewNotice: 'off', reviewTimeoutMs: 1_111, reviewMaxRounds: 5, reviewMaxToolCalls: 6,
      sessionScoped: true,
      analyzers: {
        threat: { enabled: false, maxScanChars: 1_234, threatExemptLabels: ['docs'] },
        feedback: { enabled: false, path: 'X:/fb.json', qualityWarnThreshold: 0.5 },
        learningGraph: { enabled: false },
        replay: { enabled: false, maxPlans: 7, weights: { accepted: 1, rejectedPenalty: 2, evidence: 3, cost: 0.5 } },
      },
      activity: { enabled: false, maxItems: 9 },
    } } },
    { options: { id: 'memory', config: {
      memoryChars: 900, userChars: 400, memoryTokens: 300, userTokens: 200, addDatePrefix: true, maxConsolidationFailures: 5,
      entryPreviewChars: 50, files: { enabled: false }, modelTool: false, provider: 'files', providerName: 'files', root: 'X:/e/memories',
    } } },
    { options: { id: 'skill-authoring', config: {
      skillContentChars: 5_000, maxSkillFileBytes: 500, maxSkillNameLength: 10, maxDescriptionLength: 20, descriptionStrict: true,
      strictCrossSource: true, citationPolicy: 'refuse', supportFileCharPolicy: 'enforce', skillWriteConfirm: 'timeout',
      skillWriteConfirmTimeoutSeconds: 30, skillWriteSummaryChars: 12, referenceRewrite: 'apply',
    } } },
    { options: { id: 'skills', config: { usage: { enabled: true, sessionScoped: true }, protectedSkillNames: ['legacy'] } } },
  ]
  const live = liveConfigPort({ entries: () => entries })
  const snapshot = live.snapshot()
  assert.deepEqual(Object.keys(snapshot).sort(), ['curator', 'evolution-approval', 'maintenance', 'memory', 'merge', 'review', 'skill-authoring', 'skills'])
  const port = createConfigPort(snapshot as Record<string, unknown>)

  // liveConfigPort nested dotted reads (the row-kit contract every domain reader depends on).
  assert.equal(live.get('evolution-approval.enabled'), true)
  assert.equal(live.get('evolution-approval.pendingTtlMs'), 5_000)
  assert.equal(live.get('review.analyzers.threat.maxScanChars'), 1_234)
  assert.equal(live.get('review.analyzers.replay.weights.accepted'), 1)
  assert.equal(live.get('memory.files.enabled'), false)
  assert.equal(live.get('memory.root'), 'X:/e/memories')
  assert.equal(live.get('skills.usage.sessionScoped'), true)
  assert.equal(live.get('merge.mergePairTimeoutMinutes'), 9)
  assert.equal(live.get('maintenance.maintainTimeoutMs'), 456)
  assert.equal(live.get('curator.protectedSkillNames.0'), 'plan')
  assert.equal(live.get('evolution-approval.unsetField'), undefined)
  assert.equal(live.get('unknown-row.key'), undefined)

  // Approval: live gate (the retired ApprovalService facade no longer exposes settings()).
  assert.deepEqual(readApprovalSettings(port), { enabled: true, stageForeground: false })

  // merge + maintenance.
  assert.deepEqual(readMergeConfig(port), { approval: true, skippedTtlDays: 7, runTimeoutMinutes: 30, pairTimeoutMinutes: 9 })
  assert.deepEqual(readMaintenanceSettings(port), { maintainCooldownMs: 123, maintainTimeoutMs: 456, maintainHandoffOnSettle: true })

  // curator: live settings + protected-name effective source (`curator.*`, not the `skills.*` alias).
  const curator = readCuratorSettings(port)
  assert.equal(curator.enabled, false)
  assert.equal(curator.autoStart, false)
  assert.equal(curator.curatorIntervalHours, 12)
  assert.equal(curator.staleAfterDays, 5)
  assert.equal(curator.archiveAfterDays, 60)
  assert.equal(curator.qualityWarnStaleAfterDays, 6)
  assert.equal(curator.minIdleHours, 0)
  assert.equal(curator.minIdleFailOpen, false)
  assert.equal(curator.llmReview, true)
  assert.equal(curator.curatorReviewMaxTokens, 100)
  assert.equal(curator.curatorReviewTimeoutMs, 200)
  assert.deepEqual(curator.excludeSkillNames, ['a'])
  assert.deepEqual(curator.protectedSkillNames, ['plan', 'x'])
  assert.deepEqual(curator.referencedSkillNames, ['r'])
  assert.equal(curator.manageUnmanaged, true)
  assert.equal(curator.pruneBuiltins, true)
  assert.deepEqual(readProtectedSkillNames(port), ['plan', 'x'])
  const aliasOnly = createConfigPort({ skills: { protectedSkillNames: ['legacy'] } })
  assert.deepEqual(readCuratorSettings(aliasOnly).protectedSkillNames, ['legacy'])

  // review: live settings, analyzer switches and threat settings.
  const review = resolveReviewSettings(port)
  assert.equal(review.reviewEnabled, false)
  assert.equal(review.reviewMode, 'inject')
  assert.equal(review.reviewSkillInterval, 3)
  assert.equal(review.reviewMemoryInterval, 4)
  assert.equal(review.reviewTimeoutMs, 1_111)
  assert.equal(review.reviewMaxRounds, 5)
  assert.equal(review.reviewMaxToolCalls, 6)
  assert.equal(review.skillReviewTrigger, 'both')
  assert.equal(review.skillReviewCompletionMinToolCalls, 7)
  assert.equal(review.reviewWakeInject, false)
    assert.equal(review.reviewNotice, 'off')
  assert.equal(review.sessionScoped, undefined)
  // Substantive thresholds are deployment constants in the 1.0 service (not read from row config).
  assert.equal(review.substantiveMinToolCalls, REVIEW_DEFAULTS.substantiveMinToolCalls)
  assert.equal(review.substantiveMinUserChars, REVIEW_DEFAULTS.substantiveMinUserChars)
  assert.equal(review.substantiveMinAgentChars, REVIEW_DEFAULTS.substantiveMinAgentChars)
  assert.deepEqual(analyzerSwitches(port), {
    threat: false, feedback: false, quality: true, citations: true, health: true, learningGraph: false, replay: false, activity: false,
  })
  assert.deepEqual(readThreatSettings(port), { enabled: false, maxScanChars: 1_234, exemptLabels: ['docs'] })
  assert.equal(readFeedbackEnabled(port), false)

  // memory: budgets, preview width, provider and file switch.
  const memory = readMemoryLimits(port)
  assert.equal(memory.memoryCharLimit, 900)
  assert.equal(memory.userCharLimit, 400)
  assert.equal(memory.memoryTokenLimit, 300)
  assert.equal(memory.userTokenLimit, 200)
  assert.equal(memory.addDatePrefix, true)
  assert.equal(readEntryPreviewChars(port), 50)
  assert.deepEqual(readMemoryProvider(port), { providerName: 'files', provider: 'files' })
  assert.equal(live.get('memory.files.enabled'), false)

  // skill-authoring: write caps, summary, confirm and consolidate rewrite policy.
  assert.deepEqual(readSkillLimits(port), { maxNameLength: 10, maxDescriptionLength: 20, maxSkillContentChars: 5_000, descriptionStrict: true })
  assert.equal(readMaxSkillFileBytes(port), 500)
  assert.equal(readSummaryLimit(port), 12)
  assert.equal(readCitationPolicy(port), 'refuse')
  assert.equal(readSupportFileCharPolicy(port), 'enforce')
  assert.deepEqual(readConfirmSettings(port, 'foreground'), { mode: 'timeout', timeoutSeconds: 30, origin: 'foreground' })
  assert.equal(readReferenceRewritePolicy(port), 'apply')

  // E3 writes land in `entry.options.config` (what mutate persists) and the readers observe them live.
  entries[0]!.options.config.enabled = false
  entries[0]!.options.config.approvalConfirm = 'auto'
  assert.deepEqual(readApprovalSettings(live), { enabled: false, stageForeground: false })
  assert.equal(readApprovalSettings(live).enabled, false)
})

test('reviewNotice accepts legacy boolean config and maps it to all/off', () => {
  const schema = reviewConfig as unknown as { '~standard': { validate(value: unknown): { issues?: unknown } } }
  assert.equal(schema['~standard'].validate({ reviewNotice: true }).issues, undefined)
  assert.equal(schema['~standard'].validate({ reviewNotice: false }).issues, undefined)
  assert.equal(resolveReviewSettings(createConfigPort({ review: { reviewNotice: true } })).reviewNotice, 'all')
  assert.equal(resolveReviewSettings(createConfigPort({ review: { reviewNotice: false } })).reviewNotice, 'off')
  assert.equal(resolveReviewSettings(createConfigPort({ review: { reviewNotice: 'errors' } })).reviewNotice, 'errors')
  assert.equal(resolveReviewSettings(createConfigPort({ review: { reviewNotice: 'bogus' } })).reviewNotice, 'errors')
  const noticeField = PARAM_CARDS.flatMap(card => card.fields).find(field => field.key === 'reviewNotice')
  assert.ok(noticeField)
  assert.equal(effectiveValue({ value: { reviewNotice: true } }, noticeField), 'all')
  assert.equal(effectiveValue({ base: { reviewNotice: false } }, noticeField), 'off')
  assert.equal(effectiveValue({ value: { reviewNotice: 'errors' } }, noticeField), 'errors')
  const confirmField = PARAM_CARDS.flatMap(card => card.fields).find(field => field.key === 'approvalConfirm')
  assert.ok(confirmField)
  assert.equal(effectiveValue({ value: { approvalConfirm: 'timeout' } }, confirmField), 'ask')
  assert.equal(effectiveValue({ value: { approvalConfirm: 'auto' } }, confirmField), 'auto')
  assert.equal(effectiveValue({ base: { approvalConfirm: 'ask' } }, confirmField), 'ask')
  const staleField = PARAM_CARDS.flatMap(card => card.fields).find(field => field.key === 'staleAfterDays')
  const archiveField = PARAM_CARDS.flatMap(card => card.fields).find(field => field.key === 'archiveAfterDays')
  assert.ok(staleField && archiveField)
  const reasonT = ((key: string) => key) as never
  assert.equal(invalidReason('en', reasonT, staleField, '100', '40', archiveField), 'settings.invalidAtLeast')
  assert.equal(invalidReason('en', reasonT, archiveField, '40', '100', staleField), 'settings.invalidAtLeast')
  assert.equal(invalidReason('en', reasonT, staleField, '40', '100', archiveField), null)
  assert.equal(invalidReason('en', reasonT, staleField, '', '40', archiveField), null)
  const numericField = (key: string) => {
    const found = PARAM_CARDS.flatMap(card => card.fields).find(field => field.key === key)
    assert.ok(found, key)
    return found
  }
  assert.notEqual(invalidReason('en', reasonT, numericField('pendingTtlMs'), '-1', undefined, undefined), null)
  assert.equal(invalidReason('en', reasonT, numericField('pendingTtlMs'), '0', undefined, undefined), null)
  assert.notEqual(invalidReason('en', reasonT, numericField('reviewSkillInterval'), '0', undefined, undefined), null)
  assert.notEqual(invalidReason('en', reasonT, numericField('curatorReviewTimeoutMs'), '2147483648', undefined, undefined), null)
  assert.equal(invalidReason('en', reasonT, numericField('curatorReviewTimeoutMs'), '2147483647', undefined, undefined), null)
  assert.equal(invalidReason('en', reasonT, numericField('memoryChars'), '1', undefined, undefined), null)
  assert.equal(invalidReason('en', reasonT, numericField('healthStampDensityPerKb'), '1.5', undefined, undefined), null)
})
