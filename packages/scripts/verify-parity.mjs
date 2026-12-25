#!/usr/bin/env node
/**
 * verify-parity — G06: C1/C2 macro-function parity against an auditable requirement registry (18 §8,
 * 10 §6.12/§11, 13 C1, 14 C2, DCR-GATE-06/07/08).
 *
 * The registry below is the frozen, machine-checkable part of the stage-0 authorities:
 *   C1  §A 29 `/evolution` commands (migrate.state: DCR-G3-5 keeps the 29 declarations; the
 *       NOT_SUPPORTED shim → `migrate home` CLI is the accepted equivalent; a table without it is
 *       `deleted`; a revived implementation is still red)
 *       §B top-level /graph + /skill-domain; §C.1 5 family model tools; §C.2 13 skill_manage actions
 *       §D 2 exact v1 routes + the 20 old /api/dsh-evolution/* routes → v1 op map (D13 explicit drop;
 *       DCR-G3-4 accepts old D12 stats → `overview` as an explicit equivalent)
 *       §G/15 §6.2 32 old loader rows → 1.0 target row map; §G.1 41 old row/config switches → target
 *       config keys (+ shipped defaults); §E legacy E-3xx command error vocabulary (26)
 *   C2  §4 99 registry params (legacy id + tier) → PARAM_CATALOG; §6.2 36 extra row Config fields;
 *       §3.6/§12 8 old settings namespaces + 3 migration aliases; §5/§F15 8-language copy; old 8 cards
 *   G4  12 target rows / install forms / per-install config defaults; 3x8 locale meta keys; single
 *       ERROR_CODES authority; generated artifacts (gen-registry 24 locale + 2 patches).
 *
 * Verdicts per item: `implemented` | `equivalent` | `deleted` (explicit, replacement verified) |
 * `pending` (declared phase not implemented yet). A registry item whose target surface EXISTS but is
 * incomplete is a violation (`PARITY_*`, exit 1); a declared-later item whose surface is absent is
 * PENDING (exit 2, never PASS). `--allow-pending` is a run-gates option and does not apply here:
 * PENDING items keep the gate at exit 2 until every requirement is implemented/verified.
 *
 * Usage: node packages/scripts/verify-parity.mjs [--root <tree>] [--json] [--json-out <path>]
 * Exit: 0 all requirements covered · 1 parity violation · 2 incomplete/PENDING (cannot decide) · 3 harness error.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ALL_ROWS, SCRIPTS_DIR, exitCodeFor, findRepoRoot, locateLayout, parseCli, relPosix, walk, writeJsonOut } from './_lib/gate-common.mjs'

/* ---------------------------- frozen C1/C2 registries ---------------------------- */

const C1_COMMANDS = ['merge', 'pending', 'approve', 'reject', 'release', 'doctor', 'curator', 'migrate.state', 'mutations', 'restore', 'skill.restore', 'skill.history', 'skill.undo', 'skill.pin', 'skill.unpin', 'propose', 'skills.health', 'skills.refresh', 'learn', 'review', 'maintain', 'maintain.status', 'maintain.report', 'maintain.handoff', 'maintain.cancel', 'params', 'offload', 'condense', 'replay']
const C1_TOP_LEVEL = ['graph', 'skill-domain']
const C1_TOOLS = ['memory', 'skill_manage', 'skill_search', 'maintenance_probe', 'merge_stage']
const C1_ACTIONS = ['review', 'list', 'create', 'update', 'patch', 'delete', 'write_file', 'remove_file', 'restructure', 'extract', 'feedback', 'pin', 'unpin']
const C1_OLD_ROUTES = [
  ['GET', '/api/dsh-evolution/approval/pending', 'approval.pending'], ['GET', '/api/dsh-evolution/approval/preview', 'approval.preview'],
  ['POST', '/api/dsh-evolution/approval/approve', 'approval.approve'], ['POST', '/api/dsh-evolution/approval/reject', 'approval.reject'],
  ['POST', '/api/dsh-evolution/approval/release', 'approval.release'], ['POST', '/api/dsh-evolution/approval/restage', 'approval.restage'],
  ['GET', '/api/dsh-evolution/skill-history/skills', 'history.skills'], ['GET', '/api/dsh-evolution/skill-history/versions', 'history.versions'],
  ['GET', '/api/dsh-evolution/skill-history/versions/diff', 'history.diff'], ['GET', '/api/dsh-evolution/skill-history/versions/body', 'history.body'],
  ['POST', '/api/dsh-evolution/skill-history/undo', 'history.undo'], ['GET', '/api/dsh-evolution/skill-history/stats', 'history.stats'],
  ['GET', '/api/dsh-evolution/skill-history/health', null], ['GET', '/api/dsh-evolution/skill-health/rows', 'skillHealth.rows'],
  ['GET', '/api/dsh-evolution/merge/view', 'merge.view'], ['GET', '/api/dsh-evolution/merge/rows', 'merge.rows'],
  ['GET', '/api/dsh-evolution/merge/body', 'merge.body'], ['GET', '/api/dsh-evolution/merge/history', 'merge.history'],
  ['POST', '/api/dsh-evolution/merge/decision', 'merge.decision'], ['GET', '/api/dsh-evolution/diagnostics', 'diagnostics.view'],
]
const C1_EXACT_ROUTES = ['/api/evolution/v1/query', '/api/evolution/v1/command']
/**
 * DCR-G3-4 (Lead decision): an old route whose function was merged into a different 1.0 op is an
 * explicit `equivalent`, not a violation — the mapping must still be declared in LEGACY_ROUTE_MAP and
 * the target op must exist. The old aggregate payload gap is recorded, never silently dropped.
 */
const ROUTE_EQUIV = {
  'GET /api/dsh-evolution/skill-history/stats': { op: 'overview', dcr: 'DCR-G3-4', note: 'old D12 stats aggregate route → `overview` op; the old full usage/feedback aggregate is not included (G4/G5 to assess adding an op) — accepted as an explicit equivalent, not a silent drop' },
}
const C1_OLD_ROWS = ['evolution-platform', 'evolution-core-runtime', 'evolution-policy', 'evolution-io', 'evolution-io-node', 'evolution-authority', 'evolution-skill-root-migration', 'evolution-state-storage', 'evolution-state-domain', 'evolution-state-store', 'evolution-state', 'memory', 'memory-files', 'tool-memory', 'skill-usage', 'tool-skill-manage', 'evolution-skill-catalog', 'evolution-skill-discovery', 'evolution-approval', 'evolution-threat', 'evolution-review', 'evolution-curator', 'evolution-commands', 'evolution-maintenance-tools', 'evolution-activity', 'evolution-feedback', 'evolution-learning-graph', 'evolution-replay', 'evolution-skill-health', 'evolution-ui', 'evolution-merge', 'evolution-merge-ui']
const TARGET_ROWS = [...ALL_ROWS, 'commands'] // `commands` = non-row command surface (13 §G / 15 §6.2); its config maps to runtime
const OLD_NAMESPACES = ['evolution-review', 'memory', 'memory-files', 'tool-memory', 'evolution-curator', 'tool-skill-manage', 'evolution-approval', 'evolution-commands', 'evolution-merge', 'evolution-memory', 'evolution-tool-memory', 'evolution-skills']
const C2_PARAMS = 'reviewSkillInterval:E3,reviewMemoryInterval:E3,skillReviewTrigger:E3,skillReviewCompletionMinToolCalls:E3,reviewEnabled:E3,reviewMode:E3,reviewWakeInject:E3,reviewNotice:E3,reviewTimeoutMs:E2,skillContentChars:E3,maxSkillFileBytes:E3,maxSkillNameLength:E3,maxDescriptionLength:E3,descriptionStrict:E3,strictCrossSource:E3,citationPolicy:E3,referenceRewrite:E2,archiveRetention:E2,skillVersionKeep:E2,supportFileCharPolicy:E3,skillWriteConfirm:E3,skillWriteConfirmTimeoutSeconds:E3,memoryChars:E3,userChars:E3,memoryTokens:E3,userTokens:E3,memoryEnabled:E2,entryPreviewChars:E3,addDatePrefix:E3,maxConsolidationFailures:E3,curatorIntervalHours:E3,staleAfterDays:E3,archiveAfterDays:E3,qualityWarnStaleAfterDays:E2,minIdleHours:E3,minIdleFailOpen:E3,llmReview:E3,curatorReviewMaxTokens:E3,curatorReviewTimeoutMs:E3,healthSoftBodyTokens:E3,healthSoftBodyChars:E3,healthStampDensityPerKb:E3,healthChurnMinPatches:E3,evolution-curator.enabled:E2,autoStart:E2,bootGraceSeconds:E2,curatorProvider:E2,curatorModel:E2,protectedSkillNames:E2,manageUnmanaged:E2,pruneBuiltins:E2,referencedSkillNames:E2,includeSkillNames:E2,skill-catalog.excludeSkillNames:E2,modelInvocable:E2,userInvocable:E2,maxItems:E2,sessionScoped:E2,skill-usage.sessionScoped:E2,evolution-review.root:E1,evolution-review.skillsRoot:E1,evolution-curator.root:E1,evolution-commands.root:E1,evolution-commands.skillsRoot:E1,evolution-maintenance.root:E1,evolution-maintenance.skillsRoot:E1,evolution-skill-catalog.root:E1,evolution-learning-graph.root:E1,skill-usage.root:E1,skill-usage.eventsHome:E1,memory-files.root:E1,evolution-feedback.path:E1,evolution-state.provider:E2,memory.provider:E2,memory-files.providerName:E2,substantiveMinToolCalls:E2,substantiveMinUserChars:E2,substantiveMinAgentChars:E2,threatExemptLabels:E1,evolution-threat.enabled:E2,evolution-threat.maxScanChars:E2,evolution-approval.enabled:E3,evolution-approval.stageForeground:E2,evolution-approval.pendingTtlMs:E3,approvalConfirm:E3,qualityWarnThreshold:E2,replay.maxPlans:E2,replay.weights:E2,evolution-commands.maintainCooldownMs:E2,evolution-commands.maintainHandoffOnSettle:E3,evolution-commands.maintainTimeoutMs:E2,evolution-maintenance.probeTimeoutMs:E2,skill-usage.supportReadToolNames:E2,install.mode:E4,install.home:E4,mergeApproval:E3,mergeSkippedTtlDays:E3,mergeRunTimeoutMinutes:E3,mergePairTimeoutMinutes:E2'
const PARAM_RETIRED = new Set(['evolution-state.provider', 'evolution-review.skillsRoot', 'evolution-commands.skillsRoot', 'evolution-maintenance.skillsRoot', 'skill-usage.eventsHome', 'install.mode', 'install.home', 'sessionScoped', 'maxItems', 'evolution-feedback.path', 'evolution-maintenance.probeTimeoutMs', 'skill-usage.supportReadToolNames'])
/** Many old keys intentionally converge on one 1.0 key: 8 skill roots → skills.root (DCR-C2-3); 5 threatExemptLabels → one (DCR-C2-4). */
const MERGED_TARGETS = new Set(['skills.root', 'review.threat.threatExemptLabels'])
/** 41 old row/config switches → 1.0 target config key (+ shipped default). Deleted: null target + replacement probe. */
const SWITCHES = [
  ['evolution-approval.enabled', 'evolution-approval.enabled', false, 'G4'], ['evolution-approval.stageForeground', 'evolution-approval.stageForeground', true, 'G4'],
  ['evolution-approval.pendingTtlMs', 'evolution-approval.pendingTtlMs', null, 'G3'], ['evolution-approval.approvalConfirm', 'evolution-approval.approvalConfirm', null, 'G3'],
  ['evolution-threat.enabled', 'review.analyzers.threat.enabled', true, 'G4'], ['evolution-threat.maxScanChars', 'review.threat.maxScanChars', null, 'G3'], ['evolution-threat.threatExemptLabels', 'review.threat.threatExemptLabels', null, 'G3'],
  ['evolution-curator.enabled', 'curator.enabled', true, 'G4'], ['evolution-curator.autoStart', 'curator.autoStart', null, 'G3'],
  ['evolution-review.reviewEnabled', 'review.reviewEnabled', true, 'G4'], ['evolution-review.reviewMode', 'review.reviewMode', 'aux', 'G4'], ['evolution-review.sessionScoped', 'review.sessionScoped', true, 'G4'], ['evolution-review.reviewWakeInject', 'review.reviewWakeInject', null, 'G3'], ['evolution-review.reviewNotice', 'review.reviewNotice', null, 'G3'],
  ['evolution-skill-discovery.mode', 'skill-search.mode', 'off', 'G4'], ['evolution-skill-discovery.searchEnabled', 'skill-search.searchEnabled', true, 'G4'], ['evolution-skill-discovery.featureEpoch', 'skill-search.featureEpoch', null, 'G3'],
  ['evolution-skill-catalog.modelInvocable', 'skills.modelInvocable', null, 'G3'], ['evolution-skill-catalog.userInvocable', 'skills.userInvocable', null, 'G3'], ['evolution-skill-catalog.includeSkillNames', 'skills.includeSkillNames', null, 'G3'], ['evolution-skill-catalog.excludeSkillNames', 'skills.excludeSkillNames', null, 'G3'],
  ['tool-skill-manage.skillWriteConfirm', 'skill-authoring.skillWriteConfirm', null, 'G3'], ['tool-skill-manage.descriptionStrict', 'skill-authoring.descriptionStrict', null, 'G3'], ['tool-skill-manage.strictCrossSource', 'skill-authoring.strictCrossSource', null, 'G3'],
  ['tool-memory.memoryEnabled', 'memory.modelTool', { all: true, host: false }, 'G4'],
  ['memory-files.providerName', 'memory.providerName', null, 'G3'], ['memory.provider', 'memory.provider', null, 'G3'], ['skill-usage.sessionScoped', 'skills.usage.sessionScoped', true, 'G4'],
  ['evolution-merge.mergeApproval', 'merge.mergeApproval', null, 'G3'], ['evolution-merge.mergeSkippedTtlDays', 'merge.mergeSkippedTtlDays', null, 'G3'], ['evolution-merge.mergeRunTimeoutMinutes', 'merge.mergeRunTimeoutMinutes', null, 'G3'],
  ['evolution-state.provider', null, null, 'G3:deleted'], ['evolution-commands.maintainHandoffOnSettle', 'maintenance.maintainHandoffOnSettle', null, 'G3'],
  ['evolution-activity.maxItems', 'review.activity.maxItems', null, 'G3'], ['evolution-feedback.qualityWarnThreshold', 'review.analyzers.feedback.qualityWarnThreshold', null, 'G3'], ['evolution-learning-graph.root', 'skills.root', null, 'G3'], ['evolution-replay.maxPlans', 'review.analyzers.replay.maxPlans', null, 'G3'],
  ['tool-skill-manage.threatExemptLabels', 'review.threat.threatExemptLabels', null, 'G3'], ['memory-files.threatExemptLabels', 'review.threat.threatExemptLabels', null, 'G3'], ['evolution-commands.threatExemptLabels', 'review.threat.threatExemptLabels', null, 'G3'], ['evolution-learning-graph.threatExemptLabels', 'review.threat.threatExemptLabels', null, 'G3'],
]
/** 36 extra old row Config fields (14 §6.2): target key or explicit deletion (+ replacement probe). */
const EXTRAS = [
  ['evolution-authority.keyedSkillLocks', null, { file: 'platform/node-io.ts', marker: 'withFileLock' }], ['evolution-skill-root-migration.dryRun', null, { file: 'migrate/cli.ts', marker: '--dry-run' }], ['evolution-skill-root-migration.rollback', null, { file: 'migrate/cli.ts', marker: 'rollback' }],
  ['memory-files.threatExemptLabels', 'review.threat.threatExemptLabels', null], ['evolution-skill-discovery.featureEpoch', 'skill-search.featureEpoch', null], ['evolution-skill-discovery.mode', 'skill-search.mode', null], ['evolution-skill-discovery.searchEnabled', 'skill-search.searchEnabled', null],
  ['evolution-skill-discovery.domainMapPath', null, { file: 'migrate/build.ts', marker: 'domain-map' }], ['evolution-skill-discovery.projectionJournalPath', null, { file: 'migrate/build.ts', marker: 'projection-journal' }], ['evolution-skill-discovery.viewSnapshotPath', null, { file: 'migrate/build.ts', marker: 'view-snapshots' }],
  ['evolution-skill-discovery.mapReferenceCwd', 'skill-search.mapReferenceCwd', null], ['evolution-skill-discovery.mapReferenceScope', 'skill-search.mapReferenceScope', null], ['evolution-skill-discovery.generationProvider', 'skill-search.generationProvider', null], ['evolution-skill-discovery.generationModel', 'skill-search.generationModel', null], ['evolution-skill-discovery.generationTimeoutMs', 'skill-search.generationTimeoutMs', null], ['evolution-skill-discovery.generationMaxTokens', 'skill-search.generationMaxTokens', null], ['evolution-skill-discovery.generationAttempts', 'skill-search.generationAttempts', null],
  ['evolution-skill-discovery.maxCards', 'skill-search.maxCards', null], ['evolution-skill-discovery.tokenBudget', 'skill-search.tokenBudget', null], ['evolution-skill-discovery.pinDomains', 'skill-search.pinDomains', null], ['evolution-skill-discovery.disableDomains', 'skill-search.disableDomains', null], ['evolution-skill-discovery.staleAfterHours', 'skill-search.staleAfterHours', null], ['evolution-skill-discovery.descriptionStaleAfterHours', 'skill-search.descriptionStaleAfterHours', null],
  ['evolution-skill-discovery.workspacePolicy', 'skill-search.workspacePolicy', null], ['evolution-skill-discovery.scopePolicy', 'skill-search.scopePolicy', null], ['evolution-skill-discovery.workspacePolicyPath', 'skill-search.workspacePolicyPath', null], ['evolution-skill-discovery.scopePolicyPath', 'skill-search.scopePolicyPath', null],
  ['tool-skill-manage.root', 'skills.root', null], ['tool-skill-manage.threatExemptLabels', 'review.threat.threatExemptLabels', null], ['tool-skill-manage.skillWriteSummaryChars', 'skill-authoring.skillWriteSummaryChars', null],
  ['evolution-review.reviewMaxRounds', 'review.reviewMaxRounds', null], ['evolution-review.reviewMaxToolCalls', 'review.reviewMaxToolCalls', null], ['evolution-curator.excludeSkillNames', 'curator.excludeSkillNames', null], ['evolution-commands.threatExemptLabels', 'review.threat.threatExemptLabels', null], ['evolution-learning-graph.threatExemptLabels', 'review.threat.threatExemptLabels', null],
  ['evolution-merge.mergeModelsRoot', null, { marker: 'mergeModelsRoot' }],
]
const LEGACY_ERROR_CODES = Array.from({ length: 26 }, (_, i) => `E-${301 + i}`)
const OLD_CARDS = { 'evolution-approval': 'evolution-approval', 'evolution-commands': 'maintenance', 'evolution-curator': 'curator', 'evolution-merge': 'merge', 'evolution-review': 'review', 'memory-files': 'memory', 'tool-memory': 'memory', 'tool-skill-manage': 'skill-authoring' }
/**
 * C1 §F7–F12 workbench functions → 1.0 view ids. The 1.0 client restructures the old 5-tab
 * workbench into a 10-view left nav (overview, skills, memory, review, approval, merge, curator,
 * maintenance, health, diagnostics); each old tab must have an equivalent view (10 §6.10 allows
 * "保留或等价替代", so the gate records the mapping as `equivalent` with the evidence and flags
 * the layout restructure for UI/behaviour review, instead of demanding the literal old tab names).
 */
const WORKBENCH_EQUIV = [
  ['history', ['skills', 'skill-detail']], ['data', ['overview']], ['pending', ['approval']], ['merge', ['merge']], ['health', ['health']],
]
const EXPECTED_INSTALL = { runtime: ['all', 'host'], memory: ['all', 'host'], skills: ['all', 'host'], 'skill-authoring': ['all'], 'skill-search': ['all'], 'skill-health': ['all'], review: ['all', 'host'], 'evolution-approval': ['all', 'host'], curator: ['all', 'host'], merge: ['all', 'host'], maintenance: ['all', 'host'], ui: ['all'] }
const CORE_DEFAULTS = { 'runtime.commands.enabled': true, 'memory.files.enabled': true, 'memory.modelTool': { all: true, host: false }, 'skills.usage.enabled': true, 'skills.usage.sessionScoped': true, 'skills.catalog.enabled': { all: true, host: false }, 'skill-search.searchEnabled': true, 'skill-search.mode': 'off', 'review.sessionScoped': true, 'review.reviewMode': 'aux', 'review.reviewEnabled': true, 'review.analyzers.threat.enabled': true, 'review.analyzers.feedback.enabled': true, 'review.analyzers.learningGraph.enabled': true, 'review.analyzers.replay.enabled': true, 'review.activity.enabled': true, 'evolution-approval.enabled': false, 'evolution-approval.stageForeground': true, 'curator.enabled': true, 'ui.mergePanel.enabled': true }

/* DCR-12 explicit retirements (tool/command/config/domain-map) are `deleted` parity verdicts,
 * not silent removals: the frozen registry ids stay for audit identity while the target surface
 * must stay absent. */
const DCR12_RETIRED_COMMANDS = new Set(['release', 'restore', 'propose'])
const DCR12_RETIRED_TOP_LEVEL = new Set(['skill-domain'])
const DCR12_RETIRED_TOOLS = new Map([
  ['maintenance_probe', 'skill_manage inspect / Diagnosis signals'],
  ['merge_stage', 'live-session Job + Proposal merge authoring'],
])
const DCR12_RETIRED_ROUTES = new Set([
  'POST /api/dsh-evolution/approval/release',
])
const DCR12_RETIRED_DEFAULTS = new Set(['skill-search.mode'])
const DCR12_RETIRED_SWITCHES = new Set(['evolution-skill-discovery.mode', 'evolution-skill-discovery.featureEpoch'])
const DCR21_LEGACY_ROWS = new Set('evolution-platform,evolution-core-runtime,evolution-policy,evolution-io,evolution-io-node,evolution-authority,evolution-skill-root-migration,evolution-state-storage,evolution-state-domain,evolution-state-store,evolution-state,memory,memory-files,tool-memory,skill-usage,tool-skill-manage,evolution-skill-catalog,evolution-skill-discovery,evolution-approval,evolution-threat,evolution-review,evolution-curator,evolution-commands,evolution-maintenance-tools,evolution-activity,evolution-feedback,evolution-learning-graph,evolution-replay,evolution-skill-health,evolution-ui,evolution-merge,evolution-merge-ui'.split(','))
const DCR21_LEGACY_NAMESPACES = new Set('evolution-review,memory,memory-files,tool-memory,evolution-curator,tool-skill-manage,evolution-approval,evolution-commands,evolution-merge,evolution-memory,evolution-tool-memory,evolution-skills'.split(','))
const DCR21_LEGACY_SWITCHES = new Set(['evolution-state.provider', 'evolution-activity.maxItems'])
const DCR21_LEGACY_EXTRAS = new Set(['evolution-skill-root-migration.dryRun', 'evolution-skill-root-migration.rollback', 'evolution-skill-discovery.domainMapPath', 'evolution-skill-discovery.projectionJournalPath', 'evolution-skill-discovery.viewSnapshotPath'])
const DCR12_RETIRED_EXTRAS = new Set([
  'evolution-skill-discovery.featureEpoch', 'evolution-skill-discovery.mode',
  'evolution-skill-discovery.mapReferenceCwd', 'evolution-skill-discovery.mapReferenceScope',
  'evolution-skill-discovery.generationProvider', 'evolution-skill-discovery.generationModel',
  'evolution-skill-discovery.generationTimeoutMs', 'evolution-skill-discovery.generationMaxTokens',
  'evolution-skill-discovery.generationAttempts', 'evolution-skill-discovery.maxCards',
  'evolution-skill-discovery.tokenBudget', 'evolution-skill-discovery.pinDomains',
  'evolution-skill-discovery.disableDomains', 'evolution-skill-discovery.staleAfterHours',
  'evolution-skill-discovery.descriptionStaleAfterHours', 'evolution-skill-discovery.workspacePolicy',
  'evolution-skill-discovery.scopePolicy', 'evolution-skill-discovery.workspacePolicyPath',
  'evolution-skill-discovery.scopePolicyPath',
])

/* ------------------------- 35 / G8-1: frozen registry identity ------------------------- */
/**
 * 35/G8-1: the requirement registry must be frozen — deleting/adding/renaming any requirement
 * without deliberately updating these two constants is `PARITY_REGISTRY_DRIFT` (FAIL exit 1), never
 * a silent 359-item PASS. `registryIdentity()` derives the id list from the same frozen tables the
 * evaluation uses; the digest is sha256(sorted ids joined by '\n'). Update BOTH constants in the
 * same change as any registry edit (new C1/C2 requirement, renames, retirement).
 */
const EXPECTED_REQUIREMENTS = 360
const EXPECTED_IDS_SHA256 = '0020dbce1216a0e21eb5ec6a003f69a22d255b86f6105160994876dc9ef0d287'
function registryIdentity() {
  const ids = []
  for (const id of C1_COMMANDS) ids.push(`C1.commands.${id}`)
  for (const id of C1_TOP_LEVEL) ids.push(`C1.topLevel.${id}`)
  for (const id of C1_TOOLS) ids.push(`C1.tools.${id}`)
  for (const id of C1_ACTIONS) ids.push(`C1.actions.${id}`)
  for (const p of C1_EXACT_ROUTES) ids.push(`C1.routes.exact.${p}`)
  ids.push('C1.routes.old-not-live')
  for (const [, path] of C1_OLD_ROUTES) ids.push(`C1.routes.old.${path.replace('/api/dsh-evolution/', '')}`)
  for (const id of C1_OLD_ROWS) ids.push(`C1.rows.old.${id}`)
  for (const ns of OLD_NAMESPACES) ids.push(`C2.namespaces.${ns}`)
  ids.push('C1.rows.target.set', 'C1.generated.set')
  for (const id of ALL_ROWS) ids.push(`C1.rows.target.${id}`)
  for (const [old] of SWITCHES) ids.push(`C2.switch.${old}`)
  for (const key of Object.keys(CORE_DEFAULTS)) ids.push(`C2.default.${key}`)
  for (const s of C2_PARAMS.split(',')) ids.push(`C2.params.${s.split(':')[0]}`)
  for (const [old] of EXTRAS) ids.push(`C2.extras.${old}`)
  ids.push('C1.errors.model', 'C1.errors.legacy')
  for (const pkg of ['evolution', 'evolution-all', 'evolution-host']) for (const lang of ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']) ids.push(`C1.locale.meta.${pkg}.${lang}`)
  ids.push('C2.locale.ui', 'C2.locale.e3', 'C2.cards.old8to7')
  for (const [tab] of WORKBENCH_EQUIV) ids.push(`C1.ui.workbench.${tab}`)
  const sorted = [...ids].sort()
  return { ids, count: ids.length, unique: new Set(ids).size, sha256: createHash('sha256').update(sorted.join('\n')).digest('hex') }
}

/* --------------------------------- utilities --------------------------------- */

function stripComments(text) {
  let out = ''
  let quote = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    const nx = text[i + 1]
    if (quote !== null) { out += ch; if (ch === '\\') { out += nx ?? ''; i += 1 } else if (ch === quote) quote = null; continue }
    if (ch === '/' && nx === '/') { while (i < text.length && text[i] !== '\n') i += 1; out += '\n'; continue }
    if (ch === '/' && nx === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1; i += 1; continue }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch
    out += ch
  }
  return out
}
const quoteRe = (s) => new RegExp(`['"\`]${String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`)
function flatten(prefix, value, out) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) { out[prefix] = value; return out }
  for (const [k, v] of Object.entries(value)) flatten(`${prefix}.${k}`, v, out)
  return out
}
function parseObjectLiteral(text, name) {
  const m = new RegExp(`(?:export\\s+)?const\\s+${name}\\b[^=]*=\\s*\\{([\\s\\S]*?)\\n\\}`).exec(text)
  if (!m) return null
  const out = {}
  for (const e of m[1].matchAll(/['"]?([A-Za-z0-9_.-]+)['"]?\s*:\s*(?:'([^']*)'|"([^"]*)"|(null))/g)) out[e[1]] = e[2] ?? e[3] ?? null
  return out
}
async function loadTs(path) {
  if (!existsSync(path)) return { mod: null, error: null }
  try { return { mod: await import(`${pathToFileURL(path).href}?t=${Date.now()}`), error: null } } catch (e) { return { mod: null, error: e.message } }
}

/* ---------------------------------- main ---------------------------------- */

async function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log('Usage: node packages/scripts/verify-parity.mjs [--root <tree>] [--json] [--json-out <path>]')
    console.log('G06: C1/C2 requirement registry (commands/actions/tools/routes/rows/namespaces/switches/params/extras/errors/locale/cards/UI) against the 1.0 implementation surface; absent G3/G4 items are PENDING (exit 2), partial surfaces FAIL (exit 1).')
    return 0
  }
  const root = values.root ? resolve(values.root) : findRepoRoot(resolve(SCRIPTS_DIR, '..'))
  const violations = []
  const cannotDecide = []
  const pending = []
  const covered = []
  const add = (code, id, message) => violations.push({ code, id, message })
  const item = (base, status, evidence, extra = {}) => covered.push({ ...base, status, evidence, ...extra })
  const baseReport = { schemaVersion: 1, gate: 'verify-parity', root }

  // 35/G8-1: frozen registry identity — deleting/adding/renaming a requirement without updating the
  // frozen count+digest is PARITY_REGISTRY_DRIFT (FAIL exit 1), never a silent 359-item PASS.
  const frozenRegistry = registryIdentity()
  const registryDrift = frozenRegistry.count !== EXPECTED_REQUIREMENTS || frozenRegistry.unique !== frozenRegistry.count || frozenRegistry.sha256 !== EXPECTED_IDS_SHA256
  if (registryDrift) {
    add('PARITY_REGISTRY_DRIFT', 'registry', `requirement registry drifted: ${frozenRegistry.count} items (unique ${frozenRegistry.unique}) sha256=${frozenRegistry.sha256}; frozen EXPECTED_REQUIREMENTS=${EXPECTED_REQUIREMENTS} EXPECTED_IDS_SHA256=${EXPECTED_IDS_SHA256} — update the frozen constants deliberately when the C1/C2 registry changes`)
  }

  // Layout-aware (flat: <root>/packages/evolution; overlay: <root>/packages/evolution/evolution).
  // Everything below reads through layout.packageRoot / srcRoot; sibling bundles + scripts + locale
  // live under familyRoot (= dirname(packageRoot): <root>/packages or <root>/packages/evolution).
  const layout = locateLayout(root)
  const pkgRoot = layout.packageRoot
  if (pkgRoot === null || layout.srcRoot === null || !existsSync(join(pkgRoot, 'package.json')) || !existsSync(layout.srcRoot)) {
    cannotDecide.push(`not a 1.0 tree under ${root}: neither flat packages/evolution/{package.json,src} nor overlay packages/evolution/evolution/{package.json,src} found`)
  } else {
    const srcRoot = layout.srcRoot
    const familyRoot = dirname(pkgRoot)
    const scriptsRoot = layout.scriptsRoot ?? SCRIPTS_DIR
    const capsPath = join(srcRoot, 'shared', 'capabilities.ts')
    const contractPath = join(srcRoot, 'shared', 'contract.ts')
    const errorsPath = join(srcRoot, 'shared', 'errors.ts')
    const capsLoaded = await loadTs(capsPath)
    const contractLoaded = await loadTs(contractPath)
    const errorsLoaded = await loadTs(errorsPath)
    const caps = capsLoaded.mod
    const contract = contractLoaded.mod
    if (capsLoaded.error) add('PARITY_MANIFEST_UNREADABLE', 'shared/capabilities.ts', capsLoaded.error)
    if (!caps) cannotDecide.push('shared/capabilities.ts is missing or unreadable; the 1.0 manifest cannot be evaluated')
    if (contractLoaded.error) add('PARITY_CONTRACT_UNREADABLE', 'shared/contract.ts', contractLoaded.error)
    if (errorsLoaded.error) add('PARITY_ERRORS_UNREADABLE', 'shared/errors.ts', errorsLoaded.error)
    if (caps) {
      // ---- surface extraction ----
      const files = walk(srcRoot).filter((f) => /\.(ts|tsx)$/.test(f)).map((abs) => ({ abs, rel: relPosix(srcRoot, abs) }))
      const isCatalog = (rel) => /(^|\/)client\/i18n\/catalog\.[^/]+\.ts$/.test(rel)
      const texts = new Map()
      const codeTexts = new Map()
      for (const f of files) {
        if (isCatalog(f.rel)) continue
        const raw = readFileSync(f.abs, 'utf8')
        texts.set(f.rel, stripComments(raw))
        codeTexts.set(f.rel, stripComments(raw).replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''"))
      }
      const runtimeText = [...texts.entries()].filter(([rel]) => !/^(shared|client|migrate)\//.test(rel)).map(([, t]) => t).join('\n')
      const allCodeText = [...codeTexts.values()].join('\n')
      const allRawText = [...texts.values()].join('\n') + '\n' + [...files].filter((f) => isCatalog(f.rel)).map((f) => readFileSync(f.abs, 'utf8')).join('\n')
      const regFiles = [...texts.entries()].filter(([rel]) => /^(platform|rows)\//.test(rel) || rel === 'runtime.ts' || rel === 'index.ts')
      const regText = regFiles.map(([, t]) => t).join('\n')
      const quoted = (id) => quoteRe(id).test(runtimeText) || new RegExp(`/${String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`).test(runtimeText)
      const targetKeys = new Set()
      const defaults = { all: {}, host: {} }
      for (const row of caps.ROWS ?? []) {
        const mergedAll = { ...(row.config ?? {}), ...(row.allConfig ?? {}) }
        const mergedHost = { ...(row.config ?? {}), ...(row.hostConfig ?? {}) }
        flatten(row.id, mergedAll, defaults.all)
        flatten(row.id, mergedHost, defaults.host)
        for (const k of Object.keys(flatten(row.id, mergedAll, {}))) targetKeys.add(k)
        for (const k of Object.keys(flatten(row.id, mergedHost, {}))) targetKeys.add(k)
      }
      const paramTargets = new Set()
      const paramCatalog = contract && Array.isArray(contract.PARAM_CATALOG) ? contract.PARAM_CATALOG : null
      if (paramCatalog) for (const row of paramCatalog) if (typeof row?.[1] === 'string' && row[1] !== '') paramTargets.add(row[1])
      const metaKeys = new Set()
      for (const key of ['CONFIG_META', 'EXTRA_CONFIG_META']) for (const m of [caps?.[key], contract?.[key]]) if (Array.isArray(m)) for (const e of m) { const k = typeof e === 'string' ? e : e?.id ?? e?.key; if (typeof k === 'string') metaKeys.add(k) }
      const quotedKeys = new Set()
      for (const m of allRawText.matchAll(/['"]([a-z][a-zA-Z0-9-]*\.[a-zA-Z0-9_.-]+)['"]/g)) quotedKeys.add(m[1])
      const hasKey = (key) => targetKeys.has(key) || paramTargets.has(key) || metaKeys.has(key) || quotedKeys.has(key)
      const specOf = (key) => ({ all: defaults.all[key], host: defaults.host[key], inManifest: targetKeys.has(key) })

      // ---- 1. C1 §A 29 /evolution commands (migrate.state explicitly deleted) ----
      // The command table may be declared in the capability manifest (COMMANDS) or in a typed command
      // table (EVOLUTION_COMMAND_IDS/EVOLUTION_COMMANDS + `def('<id>', ...)`); both are valid surfaces.
      let commandIds = Array.isArray(caps.COMMANDS) ? [...caps.COMMANDS] : null
      let commandTableFile = null
      if (commandIds === null) {
        for (const [rel, t] of texts) {
          if (!/EVOLUTION_COMMANDS|EVOLUTION_COMMAND_IDS|HOST_COMMAND_DEFS/.test(t)) continue
          const ids = [...t.matchAll(/\bdef\(\s*'([^']+)'/g)].map((m) => m[1])
          if (ids.length > 0) { commandIds = ids; commandTableFile = rel; break }
        }
      }
      const commandSurface = commandIds !== null || /commands\.register\s*\(|registerCommands\s*\(/.test(runtimeText)
      // migrate.state replacement: independent one-shot `migrate home` CLI (C1 §A row 8; 15 §7.1)
      const migrateEntry = existsSync(join(srcRoot, 'migrate.ts')) ? readFileSync(join(srcRoot, 'migrate.ts'), 'utf8') : ''
      const migrateCliText = existsSync(join(srcRoot, 'migrate', 'e2-cli.ts')) ? readFileSync(join(srcRoot, 'migrate', 'e2-cli.ts'), 'utf8') : ''
      const migrateReplaceOk = /runE2Migrate/.test(migrateEntry) && /probeV1Migration/.test(migrateCliText)
      for (const id of C1_COMMANDS) {
        const base = { id: `C1.commands.${id}`, group: 'C1.commands', source: '13 §A', phase: 'G3', target: id === 'migrate.state' ? 'deleted → migrate home CLI (15 §7.1)' : `/evolution ${id}` }
        if (id === 'migrate.state') {
          // DCR-G3-5 (Lead decision): the 29 declarations stay (10 §5.2); migrate.state is kept as a
          // NOT_SUPPORTED shim pointing at `migrate home` (C1 §A row 8 / 15 §7.1 deletion+replacement
          // preserved as an equivalent). A revived implementation or a shim without the verified
          // replacement is still red; a table without the declaration is the `deleted` form.
          const declared = commandIds !== null && commandIds.includes(id)
          const shim = declared && /case\s+'migrate\.state'[\s\S]{0,160}NOT_SUPPORTED[\s\S]{0,160}migrate home/.test(runtimeText)
          if (declared && shim && migrateReplaceOk) {
            item({ ...base, target: 'equivalent: NOT_SUPPORTED shim → migrate home CLI (DCR-G3-5; 29 declarations kept per 10 §5.2)' }, 'equivalent',
              'DCR-G3-5: declared in EVOLUTION_COMMANDS as a NOT_SUPPORTED shim pointing at `migrate home`; the 29 declarations stay (10 §5.2); C1 §A row 8 / 15 §7.1 deletion+replacement is carried by the shim + the verified replacement (migrate.ts runMigrateCli + migrate/cli.ts `home`) — no old migration behaviour is revived')
          } else if (declared) {
            add('PARITY_UNEXPECTED', base.id, shim
              ? 'declared as a NOT_SUPPORTED shim pointing at migrate home, but the verified replacement (migrate.ts runMigrateCli + migrate/cli.ts `home`) is missing: DCR-G3-5 equivalence requires both the shim and the replacement'
              : '/evolution migrate state is declared without the NOT_SUPPORTED → migrate home shim (DCR-G3-5 accepts the shim equivalence only, never a revived migrate implementation)')
          } else if (migrateReplaceOk) item(base, 'deleted', `migrate.ts exports runMigrateCli; migrate/cli.ts implements \`home\`; the /evolution command is not declared${commandTableFile ? ` (table ${commandTableFile})` : ''}`)
          else add('PARITY_DELETE_REPLACEMENT_MISSING', base.id, 'deleted /evolution migrate state needs the verified replacement: migrate.ts runMigrateCli + migrate/cli.ts `home`')
          continue
        }
        if (DCR12_RETIRED_COMMANDS.has(id)) {
          const declared = commandIds !== null && commandIds.includes(id)
          if (!declared) item(base, 'deleted', `DCR-12 retired /evolution ${id}; no command declaration`)
          else add('PARITY_UNEXPECTED', base.id, `DCR-12 retired /evolution ${id} is still declared`)
          continue
        }
        if (!commandSurface) { pending.push({ ...base, reason: 'no command table/registration surface yet (G3)' }); continue }
        const declared = commandIds !== null && commandIds.includes(id)
        if (declared && quoted(id)) item(base, 'implemented', commandTableFile ? `command table ${commandTableFile} + handler surface` : 'COMMANDS manifest + runtime handler surface')
        else add('PARITY_MISSING', base.id, declared ? `declared in the command table but no handler surface mentions "${id}"` : `missing from the command table (28 retained C1 commands must all be declared)`)
      }
      // ---- 2. C1 §B top-level commands ----
      const topManifest = Array.isArray(caps.TOP_LEVEL_COMMANDS) ? caps.TOP_LEVEL_COMMANDS : null
      const topSurface = topManifest !== null || (/registerCommands\s*\(/.test(runtimeText) && /runGraphCommand/.test(runtimeText))
      for (const id of C1_TOP_LEVEL) {
        const base = { id: `C1.topLevel.${id}`, group: 'C1.topLevel', source: '13 §B', phase: 'G3', target: `/${id}` }
        if (DCR12_RETIRED_TOP_LEVEL.has(id)) {
          const declared = topManifest !== null ? topManifest.includes(id) : new RegExp(`name:\\s*'${id}'`).test(runtimeText)
          if (!declared) item(base, 'deleted', `DCR-12 retired /${id} (skill-domain has no producer)`); else add('PARITY_UNEXPECTED', base.id, `DCR-12 retired /${id} is still declared`)
          continue
        }
        if (!topSurface) { pending.push({ ...base, reason: 'no top-level command registration surface yet (G3)' }); continue }
        const declared = topManifest !== null ? topManifest.includes(id) : new RegExp(`name:\\s*'${id}'`).test(runtimeText)
        const handler = id === 'graph' ? /runGraphCommand/.test(runtimeText) : /runSkillDomainCommand/.test(runtimeText)
        if (declared && quoted(id) && handler) item(base, 'implemented', `top-level command registered through commands.register (${id === 'graph' ? 'learningGraph on' : 'skill-search.mode on'}; C1 §B conditional semantics)`)
        else add('PARITY_MISSING', base.id, declared ? `top-level command declared but handler/registration surface for "${id}" is missing` : `missing from the top-level command surface`)
      }
      // ---- 3. C1 §C.1 five family model tools ----
      const toolManifest = new Set([...(Array.isArray(caps.TOOLS) ? caps.TOOLS : []), ...(caps.ROWS ?? []).flatMap((r) => (Array.isArray(r.tools) ? r.tools : []))])
      const toolDefOf = (tool) => new RegExp(`name\\s*:\\s*['"]${tool}['"]`).test(runtimeText) || new RegExp(`['"]${tool}['"]`).test(runtimeText) && /tools\.register\s*\(/.test(runtimeText)
      const foundTools = C1_TOOLS.filter((tool) => toolDefOf(tool))
      for (const tool of C1_TOOLS) {
        const base = { id: `C1.tools.${tool}`, group: 'C1.tools', source: '13 §C.1', phase: 'G3', target: `model tool ${tool}` }
        if (DCR12_RETIRED_TOOLS.has(tool)) {
          const declared = toolManifest.has(tool) || foundTools.includes(tool)
          if (!declared) item(base, 'deleted', `DCR-12 retired ${tool} → ${DCR12_RETIRED_TOOLS.get(tool)}`)
          else add('PARITY_UNEXPECTED', base.id, `DCR-12 retired model tool ${tool} is still declared`)
          continue
        }
        if (foundTools.length === 0) { pending.push({ ...base, reason: 'no tool definition surface yet (G3); the capability manifest already declares the row/tool mapping' }); continue }
        if (toolManifest.has(tool) && foundTools.includes(tool)) item(base, 'implemented', 'capability manifest + tool definition surface')
        else add('PARITY_MISSING', base.id, !toolManifest.has(tool) ? 'tool is not declared in the capability manifest (ROWS.tools/TOOLS)' : `tool definition (name: '${tool}') not found in the runtime surface`)
      }
      // ---- 4. C1 §C.2 13 skill_manage actions ----
      let actionList = Array.isArray(caps.ACTIONS) ? [...caps.ACTIONS] : null
      for (const [, t] of texts) {
        if (actionList !== null) break
        const m = /export\s+const\s+SKILL_ACTIONS\s*=\s*\[([^\]]*)\]\s*as\s+const/.exec(t)
        if (m) actionList = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
      }
      const actSurface = actionList !== null && /name\s*:\s*['"]skill_manage['"]/.test(runtimeText)
      for (const action of C1_ACTIONS) {
        const base = { id: `C1.actions.${action}`, group: 'C1.actions', source: '13 §C.2', phase: 'G3', target: `skill_manage action ${action}` }
        if (actionList === null) { pending.push({ ...base, reason: 'no ACTIONS manifest / SKILL_ACTIONS table yet (G3)' }); continue }
        if (actSurface && actionList.includes(action) && quoteRe(action).test(runtimeText)) item(base, 'implemented', 'SKILL_ACTIONS table + skill_manage tool surface')
        else add('PARITY_MISSING', base.id, !actSurface ? 'skill_manage tool surface not found' : actionList.includes(action) ? `declared but no action table surface mentions "${action}"` : `missing from SKILL_ACTIONS/ACTIONS (13 C1 actions)`)
      }
      // ---- 5. C1 §D exact routes + old-route mapping ----
      const apiRoutes = contract?.API_ROUTES ?? null
      // Registration surface: the platform `connection.fetch` registry is reached through a row/ctx
      // scope (`registry.register({ path, ... })` iterating API_ROUTES or the two literal paths).
      const routeReg = /registerEvolutionRoutes|connection\.fetch|\.fetch\?*\.register\s*\(|registry\.register\s*\(\s*\{/.test(regText) && /\.register\s*\(/.test(regText)
      const routeCovered = (path) => routeReg && (regText.includes(path) || (/API_ROUTES/.test(regText) && regText.includes(`API_ROUTES.${path === C1_EXACT_ROUTES[0] ? 'query' : 'command'}`)))
      for (const path of C1_EXACT_ROUTES) {
        const base = { id: `C1.routes.exact.${path}`, group: 'C1.routes', source: '13 §D / 10 §6.9', phase: 'G3', target: `POST ${path}` }
        if (apiRoutes === null) { pending.push({ ...base, reason: 'shared/contract.ts API_ROUTES not present yet (G3)' }); continue }
        const declared = Object.values(apiRoutes).includes(path)
        if (!declared) { add('PARITY_ROUTE', base.id, `API_ROUTES does not declare the exact route ${path} (got ${JSON.stringify(apiRoutes)})`); continue }
        if (routeCovered(path)) item(base, 'implemented', 'API_ROUTES + connection.fetch registry registration surface (2 exact routes)')
        else pending.push({ ...base, reason: 'API_ROUTES declares the route; no connection.fetch registry registration surface yet (G3)' })
      }
      const legacyMap = contract?.LEGACY_ROUTE_MAP ?? null
      const queryOps = new Set(contract?.QUERY_OPS ?? [])
      const commandOps = new Set(contract?.COMMAND_OPS ?? [])
      for (const [method, path, op] of C1_OLD_ROUTES) {
        const base = { id: `C1.routes.old.${path.replace('/api/dsh-evolution/', '')}`, group: 'C1.routes.old', source: '13 §D', phase: 'G3', target: op === null ? 'explicitly dropped (D13 probe-only)' : `→ ${op}` }
        if (legacyMap === null) { pending.push({ ...base, reason: 'no LEGACY_ROUTE_MAP in shared/contract.ts yet (G3)' }); continue }
        const entry = legacyMap.find((e) => e?.[0] === method && e?.[1] === path)
        if (DCR12_RETIRED_ROUTES.has(`${method} ${path}`)) {
          if (entry === undefined) item(base, 'deleted', 'DCR-12 retired old approval route/op; no LEGACY_ROUTE_MAP entry')
          else add('PARITY_UNEXPECTED', base.id, 'DCR-12 retired old approval route is still mapped')
          continue
        }
        if (!entry) { add('PARITY_MISSING', base.id, `old route ${method} ${path} has no LEGACY_ROUTE_MAP entry`); continue }
        if (op === null) {
          if (entry[2] === null) item(base, 'deleted', 'explicitly dropped (13 §D D13 probe-only route); recorded as null in LEGACY_ROUTE_MAP')
          else add('PARITY_UNEXPECTED', base.id, `D13 is probe-only with no reader; expected null op, got ${String(entry[2])}`)
          continue
        }
        if (entry[2] !== op) {
          const mapped = String(entry[2])
          const mappedDeclared = queryOps.has(mapped) || commandOps.has(mapped)
          const equiv = ROUTE_EQUIV[`${method} ${path}`]
          if (equiv !== undefined && mapped === equiv.op && mappedDeclared) {
            item({ ...base, target: `→ ${equiv.op} (equivalent; ${equiv.dcr}; old C1 §D target was ${op})` }, 'equivalent', `${equiv.dcr}: ${equiv.note}; LEGACY_ROUTE_MAP maps ${method} ${path} → ${equiv.op} (declared in QUERY_OPS/COMMAND_OPS)`)
            continue
          }
          add('PARITY_ROUTE', base.id, `expected ${method} ${path} → ${op}; LEGACY_ROUTE_MAP says ${mapped}${mappedDeclared ? '' : ` (and ${mapped} is not a declared op)`} — C1 §D names the target op, and only a recorded DCR equivalence (ROUTE_EQUIV) may replace it; map it to ${op}, or record the equivalence as a DCR`)
          continue
        }
        if (!queryOps.has(op) && !commandOps.has(op)) { add('PARITY_ROUTE', base.id, `mapped op "${op}" is not declared in QUERY_OPS/COMMAND_OPS`); continue }
        item(base, 'implemented', 'LEGACY_ROUTE_MAP + v1 op declared')
      }
      const oldRoutesLive = regFiles.some(([, t]) => /['"]\/api\/dsh-evolution\//.test(t))
      item({ id: 'C1.routes.old-not-live', group: 'C1.routes', source: '13 §D / 10 §6.11', phase: 'G3', target: 'old /api/dsh-evolution/* routes are not registered' }, oldRoutesLive ? 'violation' : 'implemented', oldRoutesLive ? 'old route string found in platform/rows registration surface' : 'no old /api/dsh-evolution route in registration surface')
      if (oldRoutesLive) add('PARITY_OLD_ROUTE_LIVE', 'C1.routes.old-not-live', 'an old /api/dsh-evolution/* route string appears in the registration surface (platform/rows/runtime); old routes must not stay live alongside the v1 ops')

      // ---- 6. old loader rows → target row map (migrate/profile.ts or migrate/row-map.ts) ----
      const mapText = [existsSync(join(srcRoot, 'migrate', 'row-map.ts')) ? readFileSync(join(srcRoot, 'migrate', 'row-map.ts'), 'utf8') : '', existsSync(join(srcRoot, 'migrate', 'profile.ts')) ? readFileSync(join(srcRoot, 'migrate', 'profile.ts'), 'utf8') : ''].join('\n')
      const rowTargets = parseObjectLiteral(mapText, 'ROW_TARGETS')
      for (const old of C1_OLD_ROWS) {
        const base = { id: `C1.rows.old.${old}`, group: 'C1.rows.old', source: '13 §G / 15 §6.2', phase: 'G2', target: '→ target row' }
        if (rowTargets === null) { if (DCR21_LEGACY_ROWS.has(old)) item(base, 'deleted', 'DCR-21 removed legacy 0.69 migration ROW_TARGETS with the old migrate pipeline'); else add('PARITY_ROWS_MAP_MISSING', base.id, 'ROW_TARGETS map is missing'); continue }
        if (!(old in rowTargets)) { add('PARITY_MISSING', base.id, `old loader row "${old}" has no ROW_TARGETS entry (32 old rows must each map to a 1.0 target)`); continue }
        const target = rowTargets[old]
        if (!TARGET_ROWS.includes(target)) { add('PARITY_ROW_TARGET', base.id, `ROW_TARGETS["${old}"] = ${String(target)} is not a 1.0 target row (${TARGET_ROWS.join(', ')})`); continue }
        item(base, 'implemented', `ROW_TARGETS["${old}"] = ${target}`)
      }
      // ---- 7. old settings namespaces + 3 migration aliases → target rows ----
      const nsTargets = parseObjectLiteral(mapText, 'NAMESPACE_TARGETS')
      for (const ns of OLD_NAMESPACES) {
        const base = { id: `C2.namespaces.${ns}`, group: 'C2.namespaces', source: '14 §3.6 / 15 §6.3', phase: 'G2', target: '→ target row' }
        if (nsTargets === null) { if (DCR21_LEGACY_NAMESPACES.has(ns)) item(base, 'deleted', 'DCR-21 removed legacy 0.69 migration NAMESPACE_TARGETS with the old migrate pipeline'); else add('PARITY_NAMESPACE_MAP_MISSING', base.id, 'NAMESPACE_TARGETS map is missing'); continue }
        if (!(ns in nsTargets)) { add('PARITY_MISSING', base.id, `old settings namespace "${ns}" has no NAMESPACE_TARGETS entry`); continue }
        if (!TARGET_ROWS.includes(nsTargets[ns])) { add('PARITY_NAMESPACE_TARGET', base.id, `NAMESPACE_TARGETS["${ns}"] = ${String(nsTargets[ns])} is not a 1.0 target`); continue }
        item(base, 'implemented', `NAMESPACE_TARGETS["${ns}"] = ${nsTargets[ns]}`)
      }
      // ---- 8. target rows / install forms / shipped config defaults (G4) ----
      const rowIds = (caps.ROWS ?? []).map((r) => r.id)
      const rowOk = rowIds.length === 12 && rowIds.every((id, i) => id === ALL_ROWS[i])
      item({ id: 'C1.rows.target.set', group: 'C1.rows.target', source: '10 §5.2', phase: 'G4', target: '12 rows: runtime + 10 capability + ui' }, rowOk ? 'implemented' : 'violation', rowOk ? 'capabilities ROWS ids/order match [runtime, 10 rows, ui]' : `ROWS ids/order mismatch: ${JSON.stringify(rowIds)}`)
      if (!rowOk) add('PARITY_ROW', 'C1.rows.target.set', `capabilities ROWS must be the 12 rows [${ALL_ROWS.join(', ')}] in order; got [${rowIds.join(', ')}]`)
      for (const row of caps.ROWS ?? []) {
        const base = { id: `C1.rows.target.${row.id}`, group: 'C1.rows.target', source: '10 §5.2 / 13 §G', phase: 'G4', target: `install ${JSON.stringify(EXPECTED_INSTALL[row.id])}` }
        if (JSON.stringify(row.install) !== JSON.stringify(EXPECTED_INSTALL[row.id])) { add('PARITY_ROW', base.id, `install forms must be ${JSON.stringify(EXPECTED_INSTALL[row.id])}; got ${JSON.stringify(row.install)}`); continue }
        item(base, 'implemented', `install=${JSON.stringify(row.install)}`)
      }
      for (const [key, expected] of Object.entries(CORE_DEFAULTS)) {
        const base = { id: `C2.default.${key}`, group: 'C2.switches', source: '10 §5.2 / 14 §8', phase: 'G4', target: `${key} = ${JSON.stringify(expected)}` }
        if (DCR12_RETIRED_DEFAULTS.has(key)) {
          if (!specOf(key).inManifest) item(base, 'deleted', `DCR-12 retired config ${key} (no runtime consumer)`)
          else add('PARITY_UNEXPECTED', base.id, `DCR-12 retired config ${key} is still shipped`)
          continue
        }
        const spec = specOf(key)
        if (!spec.inManifest) { add('PARITY_CONFIG_MISSING', base.id, `shipped config key "${key}" is absent from the capability manifest/patch (G4 default)`); continue }
        const got = expected !== null && typeof expected === 'object' ? { all: spec.all, host: spec.host } : spec.all
        if (JSON.stringify(got) !== JSON.stringify(expected)) { add('PARITY_CONFIG_DEFAULT', base.id, `default of ${key} must be ${JSON.stringify(expected)}; got ${JSON.stringify(got)}`); continue }
        item(base, 'implemented', `default ${key} = ${JSON.stringify(got)}`)
      }
      // ---- 9. C1 §G.1 41 old row/config switches → target config keys ----
      for (const [old, target, def, phase] of SWITCHES) {
        const base = { id: `C2.switch.${old}`, group: 'C2.switches', source: '13 §G.1 / 10 §5.2 / 14 §8', phase: phase.startsWith('G3') ? 'G3' : 'G4', target: target === null ? 'deleted → DB state / migration (C3)' : target }
        if (DCR12_RETIRED_SWITCHES.has(old)) { if (!hasKey(old)) item(base, 'deleted', `DCR-12 retired old switch ${old} (skill-domain has no producer)`); else add('PARITY_UNEXPECTED', base.id, `DCR-12 retired old switch ${old} reappeared`); continue }
        if (DCR21_LEGACY_SWITCHES.has(old)) {
          const legacyRow = old === 'evolution-activity.maxItems' ? 'maxItems' : old
          const retired = paramCatalog !== null && paramCatalog.some((r) => r?.[0] === legacyRow && (r?.[1] === '' || r?.[1] === null))
          if (retired) item(base, 'deleted', `retired in PARAM_CATALOG (empty target); legacy switch "${old}" has no 1.0 consumer`)
          else add('PARITY_DELETE_REPLACEMENT_MISSING', base.id, `${old} must be recorded as retired (PARAM_CATALOG empty target)`)
          continue
        }
        if (target === null) { add('PARITY_DELETE_REPLACEMENT_MISSING', base.id, `${old} must be recorded as retired (PARAM_CATALOG empty target)`); continue }
        if (!hasKey(target)) {
          if (phase.startsWith('G3')) pending.push({ ...base, reason: `target config key "${target}" is not declared yet (manifest config / PARAM_CATALOG / source read)` })
          else add('PARITY_CONFIG_MISSING', base.id, `G4 target config key "${target}" is absent`)
          continue
        }
        let evidence = `target ${target} present`
        if (def !== null && specOf(target).inManifest) {
          const spec = specOf(target)
          const got = def !== null && typeof def === 'object' ? { all: spec.all, host: spec.host } : spec.all
          if (JSON.stringify(got) !== JSON.stringify(def)) { add('PARITY_CONFIG_DEFAULT', base.id, `${target} default must be ${JSON.stringify(def)}; got ${JSON.stringify(got)}`); continue }
          evidence += `; shipped default ${JSON.stringify(got)}`
        }
        item(base, 'implemented', evidence)
      }
      // ---- 10. C2 §4 99 registry params → PARAM_CATALOG ----
      const paramItems = C2_PARAMS.split(',').map((s) => { const [id, tier] = s.split(':'); return { id, tier } })
      if (paramCatalog === null) {
        pending.push({ id: 'C2.params.catalog', group: 'C2.params', source: '14 §4 / §10', phase: 'G3', target: '99 params → target config keys (PARAM_CATALOG)', reason: 'PARAM_CATALOG not present in shared/contract.ts yet (G3)' })
      } else {
        const byLegacy = new Map(paramCatalog.map((r) => [r?.[0], r]))
        const seenTargets = new Map()
        for (const p of paramItems) {
          const base = { id: `C2.params.${p.id}`, group: 'C2.params', source: '14 §4 / §10', phase: 'G3', target: `tier ${p.tier} → target key` }
          const row = byLegacy.get(p.id)
          if (!row) { add('PARITY_MISSING', base.id, `C2 registry param "${p.id}" (${p.tier}) is missing from PARAM_CATALOG`); continue }
          if (row[3] !== p.tier) { add('PARITY_PARAM', base.id, `tier must be ${p.tier}; PARAM_CATALOG says ${String(row[3])}`); continue }
          const target = row[1]
          if (typeof target !== 'string' || target === '') {
            if (!PARAM_RETIRED.has(p.id)) { add('PARITY_PARAM', base.id, `target config key is empty but "${p.id}" is not in the explicit retirement list`); continue }
            item(base, 'deleted', `retired (no 1.0 config key): ${p.id}`)
            continue
          }
          if (!target.includes('.')) { add('PARITY_PARAM', base.id, `target key "${target}" is not a dotted 1.0 config key`); continue }
          if (seenTargets.has(target) && !MERGED_TARGETS.has(target)) { add('PARITY_PARAM', base.id, `target key "${target}" is mapped by both "${seenTargets.get(target)}" and "${p.id}"`); continue }
          seenTargets.set(target, p.id)
          item(base, 'implemented', `legacy ${p.id} → ${target} (${row[2] ?? '?'}/${row[3]}/${row[4] ?? '?'})`)
        }
        for (const row of paramCatalog) if (typeof row?.[0] === 'string' && !paramItems.some((p) => p.id === row[0])) add('PARITY_PARAM', 'C2.params.extra', `PARAM_CATALOG row "${row[0]}" is not in the C2 99 registry`)
        if (paramCatalog.length !== 99) add('PARITY_PARAM', 'C2.params.count', `PARAM_CATALOG must have 99 rows; got ${paramCatalog.length}`)
        const tiers = { E1: 0, E2: 0, E3: 0, E4: 0 }
        for (const row of paramCatalog) if (row?.[3] in tiers) tiers[row[3]] += 1
        if (JSON.stringify(tiers) !== JSON.stringify({ E1: 14, E2: 39, E3: 44, E4: 2 })) add('PARITY_PARAM', 'C2.params.tiers', `tier split must be E1 14 / E2 39 / E3 44 / E4 2; got ${JSON.stringify(tiers)}`)
      }
      // ---- 11. C2 §6.2 36 extra row Config fields ----
      for (const [old, target, replacement] of EXTRAS) {
        const base = { id: `C2.extras.${old}`, group: 'C2.extras', source: '14 §6.2', phase: 'G3', target: target === null ? 'deleted / migrated' : target }
        if (DCR12_RETIRED_EXTRAS.has(old)) { if (!hasKey(old)) item(base, 'deleted', `DCR-12 retired skill-domain config ${old} (no runtime consumer)`); else add('PARITY_UNEXPECTED', base.id, `DCR-12 retired config ${old} reappeared`); continue }
        if (target === null) {
          if (old === 'evolution-merge.mergeModelsRoot') {
            const recorded = /mergeModelsRoot/.test(allRawText) || /RETIRED_CONFIG/.test(allRawText)
            if (recorded) item(base, 'deleted', 'mergeModelsRoot explicitly retired; migration note present in source')
            else pending.push({ ...base, reason: 'vendor merge engine removed (10 §6.5/DCR-C2-5); no machine-readable retirement/migration note for mergeModelsRoot yet (migration guide / legacy report pending)' })
            continue
          }
          const p = replacement ? join(srcRoot, replacement.file) : null
          const ok = p !== null && existsSync(p) && readFileSync(p, 'utf8').includes(replacement.marker)
          if (ok) item(base, 'deleted', `deleted; replacement evidence ${replacement.file}:${replacement.marker}`)
          else if (replacement !== null && DCR21_LEGACY_EXTRAS.has(old)) item(base, 'deleted', `deleted with legacy 0.69 migrate pipeline (DCR-21): ${old}`)
          else pending.push({ ...base, reason: `explicitly deleted in 14 §6.2; replacement evidence ${replacement?.file ?? '?'}:${replacement?.marker ?? '?'} not found yet` })
          continue
        }
        if (hasKey(target)) item(base, 'implemented', `target ${target} present`)
        else pending.push({ ...base, reason: `extra target config key "${target}" is not declared yet (G3/G4-UI)` })
      }
      // ---- 12. single error-code authority + legacy E-3xx migration ----
      const errorCodes = errorsLoaded.mod?.ERROR_CODES
      const errBase = { id: 'C1.errors.model', group: 'C1.errors', source: '13 §E / 10 §6.8', phase: 'G1a', target: 'single typed ERROR_CODES authority' }
      const secondAuthority = files.filter((f) => f.rel !== 'shared/errors.ts' && /export\s+const\s+ERROR_CODES\b/.test(texts.get(f.rel) ?? '')).map((f) => f.rel)
      if (!Array.isArray(errorCodes) || errorCodes.length < 49) add('PARITY_ERRORS', errBase.id, `shared/errors.ts ERROR_CODES must export the typed error vocabulary (>=49 codes); got ${Array.isArray(errorCodes) ? errorCodes.length : 'missing'}`)
      else if (new Set(errorCodes).size !== errorCodes.length) add('PARITY_ERRORS', errBase.id, 'ERROR_CODES contains duplicate codes')
      else if (secondAuthority.length > 0) add('PARITY_ERRORS', errBase.id, `second error-code authority in ${secondAuthority.join(', ')}`)
      else item(errBase, 'implemented', `${errorCodes.length} unique ERROR_CODES in shared/errors.ts; no second authority; old E-3xx absent from typed codes`)
      const legacyHits = LEGACY_ERROR_CODES.filter((code) => new RegExp(`['"\`]${code}['"\`]`).test(allRawText))
      const legacyBase = { id: 'C1.errors.legacy', group: 'C1.errors', source: '13 §E / 10 §6.11', phase: 'G3', target: '26 old E-3xx codes → 1.0 typed codes / explicit migration map' }
      if (legacyHits.length === 0) pending.push({ ...legacyBase, reason: 'old E-3xx codes are no longer emitted by the 1.0 command/HTTP layer (0 occurrences in src); no machine-readable old→1.0 error map / migration-guide coverage for the 26 codes yet (13 §E says deleted with a migration doc)' })
      else if (legacyHits.length < LEGACY_ERROR_CODES.length) add('PARITY_MISSING', legacyBase.id, `legacy error map is partial: ${LEGACY_ERROR_CODES.filter((c) => !legacyHits.includes(c)).join(', ')} unmapped`)
      else item(legacyBase, 'implemented', `all 26 old E-3xx codes mapped/retired in source`)
      // ---- 13. 8 locale keys: plugin meta (G4) + UI catalogs + E3 copy ----
      const wantLocales = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
      let metaOk = true
      for (const pkg of ['evolution', 'evolution-all', 'evolution-host']) {
        for (const lang of wantLocales) {
          const p = join(familyRoot, pkg, 'locale', `${lang}.json`)
          const base = { id: `C1.locale.meta.${pkg}.${lang}`, group: 'C1.locale', source: '13 §F15 / 10 §6.8', phase: 'G4', target: 'locale meta title+description (8 languages)' }
          if (!existsSync(p)) { metaOk = false; add('PARITY_LOCALE_KEY', base.id, `locale file packages/${pkg}/locale/${lang}.json is missing`); continue }
          try {
            const j = JSON.parse(readFileSync(p, 'utf8'))
            const missing = ['title', 'description'].filter((k) => typeof j?.meta?.[k] !== 'string' || j.meta[k].trim() === '')
            if (missing.length > 0) { metaOk = false; add('PARITY_LOCALE_KEY', base.id, `meta.${missing.join('/')} missing or empty`); continue }
            const capsOk = ['title', 'description'].every((k) => typeof caps.META?.[pkg]?.[lang]?.[k] === 'string' && caps.META[pkg][lang][k].trim() !== '')
            if (!capsOk) { metaOk = false; add('PARITY_LOCALE_KEY', base.id, 'capabilities.META is missing the matching 8-language title/description'); continue }
            item(base, 'implemented', 'capabilities.META + generated locale file carry title/description')
          } catch (e) { metaOk = false; add('PARITY_LOCALE_INVALID', base.id, e.message) }
        }
      }
      // UI copy catalogs: every message row carries all 8 non-empty languages
      const i18nDir = join(srcRoot, 'client', 'i18n')
      const catalogDir = join(i18nDir, 'catalog')
      const catalogFiles = [
        ...(existsSync(catalogDir) ? readdirSync(catalogDir).filter((f) => f.endsWith('.ts')).map((f) => `catalog/${f}`) : []),
        ...(existsSync(i18nDir) ? readdirSync(i18nDir).filter((f) => /^catalog\..*\.ts$/.test(f)) : []),
      ]
      let uiRows = 0
      let uiOk = true
      let catalogsPresent = 0
      const uiBase = { id: 'C2.locale.ui', group: 'C1.locale', source: '13 §F15 / 14 §5', phase: 'G4-UI', target: '8-language UI copy catalog (all messages × 8 languages)' }
      if (existsSync(i18nDir)) {
        for (const file of catalogFiles) {
          if (!existsSync(join(i18nDir, file))) continue
          catalogsPresent += 1
          const loaded = await loadTs(join(i18nDir, file))
          if (loaded.error || !loaded.mod) { uiOk = false; add('PARITY_LOCALE_INVALID', 'C2.locale.ui', `${file}: cannot load copy catalog: ${loaded.error ?? 'no exports'}`); continue }
          for (const table of Object.values(loaded.mod)) {
            if (!table || typeof table !== 'object' || Array.isArray(table)) continue
            for (const [key, row] of Object.entries(table)) {
              uiRows += 1
              const missing = wantLocales.filter((l) => typeof row?.[l] !== 'string' || row[l].trim() === '')
              if (missing.length > 0) { uiOk = false; add('PARITY_LOCALE_KEY', 'C2.locale.ui', `${file}:${key}: message is missing language(s): ${missing.join(', ')}`) }
            }
          }
        }
      }
      if (catalogsPresent === 0) pending.push({ ...uiBase, reason: 'no client/i18n copy catalogs yet (G4-UI)' })
      else if (uiOk) item(uiBase, 'implemented', `${catalogsPresent} catalog file(s), ${uiRows} messages × 8 languages, none empty`)
      // E3 copy: 44 E3 fields need label/hint copy in 8 languages (C2 §5/§10) — machine evidence:
      // `PARAM_COPY.fields` (client/settings/param-copy.ts) carries every E3 legacy id × 8 languages,
      // or a manifest metadata export (E3_META/PARAM_META) / catalog keys covers them.
      const e3Ids = paramItems.filter((p) => p.tier === 'E3').map((p) => p.id)
      const e3Base = { id: 'C2.locale.e3', group: 'C1.locale', source: '14 §5 / §10 / DCR-C2-1', phase: 'G4-UI', target: '44 E3 field labels/hints × 8 languages' }
      const paramCopyText = texts.get('client/i18n/param-copy.ts') ?? texts.get('client/settings/param-copy.ts') ?? ''
      const hasParamCopy = /export\s+const\s+PARAM_COPY\b/.test(paramCopyText)
      // only the `fields: { ... }` block carries the 44 E3 label/hint rows (value labels also use old ids)
      const fieldsAt = paramCopyText.indexOf('fields: {')
      const valuesAt = paramCopyText.indexOf('values: {', fieldsAt + 1)
      const fieldsBlock = fieldsAt >= 0 ? paramCopyText.slice(fieldsAt, valuesAt > fieldsAt ? valuesAt : undefined) : ''
      const e3MissingCopy = e3Ids.filter((id) => !fieldsBlock.includes(`"${id}":`) && !fieldsBlock.includes(`'${id}':`))
      const e3Langs = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'].filter((l) => fieldsBlock.includes(`"${l}":`))
      if (paramCatalog === null) pending.push({ ...e3Base, reason: 'PARAM_CATALOG not present yet (G3); E3 copy cannot be checked' })
      else if (hasParamCopy) {
        if (e3MissingCopy.length > 0 || e3Langs.length !== 8) add('PARITY_LOCALE_KEY', e3Base.id, `PARAM_COPY is incomplete: ${e3MissingCopy.length} E3 id(s) without label/hint (${e3MissingCopy.slice(0, 5).join(', ')}); ${e3Langs.length}/8 languages`)
        else item(e3Base, 'implemented', `PARAM_COPY.fields covers all ${e3Ids.length} E3 legacy ids with label+hint in 8 languages`)
      } else pending.push({ ...e3Base, reason: 'PARAM_CATALOG declares 44 E3 fields, but no 8-language label/hint metadata (PARAM_COPY / E3_META) covers them yet' })
      // ---- 14. old 8 settings cards → 7 target cards ----
      // Surface A: OLD_CARDS map (8 old namespaces → 7 target rows) + CARDS[7] in the manifest/contract.
      // Surface B (current G4-UI): client/settings/params.ts PARAM_CARDS[7] each carrying its oldNamespaces;
      // 44 E3 fields across the 7 cards; the old 8 card namespaces must each map to the right target row.
      const cardBase = { id: 'C2.cards.old8to7', group: 'C2.cards', source: '14 §3.6 / DCR-C2-1 / DCR-GATE-06', phase: 'G4-UI', target: '8 old cards → 7 target cards' }
      const oldCards = contract?.OLD_CARDS ?? parseObjectLiteral(mapText, 'OLD_CARDS')
      const cardList = caps.CARDS ?? contract?.CARDS
      const paramsText = texts.get('client/models/params.ts') ?? texts.get('client/settings/params.ts') ?? ''
      const cardPairs = [...paramsText.matchAll(/row:\s*'([^']+)',\s*oldNamespaces:\s*\[([^\]]*)\]/g)].map((m) => ({ row: m[1], old: [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]) }))
      const WANT_CARD_OLD = { 'evolution-approval': ['evolution-approval'], merge: ['evolution-merge'], 'skill-authoring': ['tool-skill-manage', 'evolution-skills'], curator: ['evolution-curator'], maintenance: ['evolution-commands'], review: ['evolution-review'], memory: ['memory-files', 'tool-memory'] }
      if (oldCards !== null && oldCards !== undefined) {
        const bad = Object.entries(OLD_CARDS).filter(([old, want]) => oldCards[old] !== want)
        const distinct = new Set(Object.values(oldCards))
        if (bad.length > 0 || Object.keys(oldCards).length !== 8 || distinct.size !== 7) add('PARITY_CARD', cardBase.id, `OLD_CARDS must map the 8 old cards to the 7 target cards ${JSON.stringify(OLD_CARDS)}; got ${JSON.stringify(oldCards)}`)
        else if (!Array.isArray(cardList) || cardList.length !== 7) add('PARITY_CARD', cardBase.id, `CARDS must declare the 7 target cards; got ${Array.isArray(cardList) ? cardList.length : 'missing'}`)
        else item(cardBase, 'implemented', 'OLD_CARDS 8→7 + CARDS[7]')
      } else if (cardPairs.length > 0) {
        const rowToOld = new Map(cardPairs.map((c) => [c.row, [...c.old].sort().join(',')]))
        const e3Count = (paramsText.match(/\n\s*f\('/g) ?? []).length
        const bad = Object.entries(WANT_CARD_OLD).filter(([row, old]) => rowToOld.get(row) !== [...old].sort().join(','))
        if (cardPairs.length !== 7 || bad.length > 0 || e3Count !== 46) add('PARITY_CARD', cardBase.id, `PARAM_CARDS must be 7 row cards mapping the 8 old namespaces → target rows ${JSON.stringify(WANT_CARD_OLD)} with 46 E3 fields; got ${cardPairs.length} cards, e3=${e3Count}, bad=${bad.map(([r]) => `${r}:${String(rowToOld.get(r))}`).join(' ') || 'none'}`)
        else item(cardBase, 'implemented', `PARAM_CARDS: 7 row cards (${cardPairs.map((c) => c.row).join(', ')}) carry the 8 old namespaces → 7 target rows + 46 E3 fields metadata`)
      } else pending.push({ ...cardBase, reason: 'no OLD_CARDS map and no PARAM_CARDS card→oldNamespaces table yet (G4-UI)' })
      // ---- 15. workbench UI functions (C1 §F7-F12) → 1.0 view equivalents ----
      const uiText = [...texts.entries()].filter(([rel]) => (rel.startsWith('client/') || rel.startsWith('rows/')) && !rel.startsWith('client/i18n/')).map(([, t]) => t).join('\n')
      const uiSurface = /registerSurface\s*\(|sidebar\.panellist|WORKBENCH_ID|workbench/.test(uiText)
      const ctxText = texts.get('client/platform/context.ts') ?? texts.get('client/workbench/ui-state.ts') ?? texts.get('client/context.ts') ?? ''
      const viewUnion = /type\s+WorkbenchViewId\s*=([\s\S]*?)(?:\n\n|\nexport)/.exec(ctxText)?.[1] ?? ''
      const viewIds = new Set([...viewUnion.matchAll(/'([a-z][a-z-]*)'/g)].map((m) => m[1]))
      for (const [tab, targets] of WORKBENCH_EQUIV) {
        const base = { id: `C1.ui.workbench.${tab}`, group: 'C1.ui', source: '13 §F7-F12', phase: 'G4-UI', target: `${tab}${targets.length === 1 && targets[0] === tab ? '' : ` → ${targets.join('+')}`} view` }
        if (!uiSurface || viewIds.size === 0) { pending.push({ ...base, reason: 'no client workbench view surface yet (G4-UI)' }); continue }
        const pageDir = join(srcRoot, 'client', 'workbench', 'pages')
        const hasSkills = existsSync(join(pageDir, 'Skills.tsx'))
        const hasDetail = existsSync(join(pageDir, 'SkillDetail.tsx'))
        const hasView = (t) => existsSync(join(srcRoot, 'client', 'views', `${t}.ts`)) || (t === 'skills' ? viewIds.has('skills') && hasSkills : t === 'skill-detail' ? viewIds.has('skills') && hasSkills && hasDetail : viewIds.has(t))
        const missing = targets.filter((t) => !hasView(t))
        if (missing.length > 0) { add('PARITY_MISSING', base.id, `workbench surface exists but the equivalent view(s) ${missing.join(', ')} are missing (available: ${[...viewIds].join(', ')})`); continue }
        item(base, 'equivalent', `C1 old tab "${tab}" → 1.0 view ${targets.map((t) => `${t}${viewIds.has(t) ? '' : '(file)'}`).join('+')} (layout restructure; function coverage to be confirmed by UI/behaviour evidence)`)
      }
      // generated artifact count (G4): gen-registry 24 locale + 2 patches
      const genRegPath = join(scriptsRoot, 'gen-registry.json')
      const genReg = existsSync(genRegPath) ? JSON.parse(readFileSync(genRegPath, 'utf8')) : null
      const genBase = { id: 'C1.generated.set', group: 'C1.rows.target', source: '10 §6.8 / DCR-BUILD-04', phase: 'G4', target: '24 locale + 2 bundle patches registered' }
      if (genReg === null) add('PARITY_GENERATED', genBase.id, 'scripts/gen-registry.json is missing; generated 8-language meta/patches cannot be verified')
      else {
        const entries = Array.isArray(genReg.entries) ? genReg.entries : []
        const loc = entries.filter((e) => e?.kind === 'locale').length
        const pat = entries.filter((e) => e?.kind === 'bundle-patch').length
        if (loc !== 24 || pat !== 2) add('PARITY_GENERATED', genBase.id, `gen-registry must hold 24 locale + 2 bundle-patch entries; got ${loc} + ${pat}`)
        else item(genBase, 'implemented', 'gen-registry: 24 locale + 2 patches')
      }
    }
  }

  // 35/G8-1 completeness: every frozen registry id must be evaluated (covered / pending / violation).
  if (!registryDrift && covered.length + pending.length > 0) {
    const idSet = new Set(frozenRegistry.ids)
    const seen = new Set([...covered.map((c) => c.id), ...pending.map((p) => p.id), ...violations.map((v) => v.id)].filter((id) => idSet.has(id)))
    const missingIds = frozenRegistry.ids.filter((id) => !seen.has(id))
    if (missingIds.length > 0) add('PARITY_REGISTRY_DRIFT', 'registry', `requirement registry incomplete: ${missingIds.length} frozen id(s) never evaluated (${missingIds.slice(0, 8).join(', ')}${missingIds.length > 8 ? ', …' : ''})`)
  }

  // ---- summary + exit ----
  const coveredImplemented = covered.filter((c) => ['implemented', 'equivalent', 'deleted'].includes(c.status))
  const summary = {
    requirements: covered.length + pending.length,
    implemented: coveredImplemented.filter((c) => c.status === 'implemented').length,
    equivalent: coveredImplemented.filter((c) => c.status === 'equivalent').length,
    deleted: coveredImplemented.filter((c) => c.status === 'deleted').length,
    pending: pending.length,
    violations: violations.length,
    byGroup: {},
  }
  for (const c of [...covered, ...pending]) {
    const g = c.group ?? 'other'
    summary.byGroup[g] = summary.byGroup[g] ?? { implemented: 0, deleted: 0, pending: 0 }
    if (c.status === 'implemented' || c.status === 'equivalent') summary.byGroup[g].implemented += 1
    else if (c.status === 'deleted') summary.byGroup[g].deleted += 1
    else summary.byGroup[g].pending += 1
  }
  // PENDING requirements keep the gate at exit 2 (CANNOT-DECIDE) even when no violation exists:
  // parity is never PASS until every C1/C2 requirement is implemented/verified. A violation wins (1).
  const exit = violations.length > 0 ? 1 : (cannotDecide.length > 0 || pending.length > 0) ? 2 : exitCodeFor({ violations, cannotDecide })
  const report = {
    ...baseReport,
    registry: { expected: EXPECTED_REQUIREMENTS, expectedSha256: EXPECTED_IDS_SHA256, actual: frozenRegistry.count, actualSha256: frozenRegistry.sha256, drift: registryDrift },
    summary,
    coverage: covered,
    pendingItems: pending,
    pending: pending.map((p) => `${p.id}: ${p.reason}`),
    cannotDecide,
    violations,
    exit,
  }
  if (values['json-out']) writeJsonOut(values['json-out'], report)
  if (flags.has('json')) { console.log(JSON.stringify(report, null, 2)); return exit }
  console.log(`\nverify-parity root=${root}`)
  console.log(`  requirements=${summary.requirements} implemented=${summary.implemented} deleted=${summary.deleted} pending=${summary.pending} violations=${summary.violations}`)
  for (const [g, s] of Object.entries(summary.byGroup)) console.log(`    ${g.padEnd(18)} implemented=${String(s.implemented).padStart(3)} deleted=${String(s.deleted).padStart(2)} pending=${String(s.pending).padStart(3)}`)
  for (const c of cannotDecide) console.log(`  CANNOT-DECIDE: ${c}`)
  for (const v of violations) console.log(`  - [${v.code}] ${v.id}: ${v.message}`)
  if (pending.length > 0) {
    console.log(`  PENDING (${pending.length}; not implemented/verified yet — never counted as PASS):`)
    for (const p of pending.slice(0, 40)) console.log(`    - ${p.id} [${p.phase ?? '?'}]: ${p.reason}`)
    if (pending.length > 40) console.log(`    ... ${pending.length - 40} more`)
  }
  console.log(`\n${exit === 0 ? 'PASS' : exit === 1 ? 'FAIL' : exit === 2 ? 'INCOMPLETE (PENDING requirements; CANNOT-DECIDE)' : 'CONTRACT ERROR'} (${violations.length} violation(s), ${pending.length} pending, ${cannotDecide.length} cannot-decide)`)
  return exit
}

main().then((code) => { process.exit(code) }).catch((e) => { console.error(`verify-parity: harness error: ${e?.stack ?? e}`); process.exit(3) })
