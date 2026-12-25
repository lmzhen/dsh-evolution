/**
 * Evolution 1.0 shared API contract: the two exact routes, op names, envelopes, DTOs and error codes.
 * Pure types + constants only (no Node, no platform values); client, platform and rows share this file.
 * op names follow 13 §D / workbench reads; DTOs follow 28 §6.7 and the old wire shapes. All times are
 * epoch milliseconds; previews are bounded by API_LIMITS; G3-owned views pass through under stable keys.
 */
import type { ErrorCode } from './errors.ts'
import type { CuratorLlmReport } from './curator-summary.ts'
import type { ModelRoute } from './model-whitelist.ts'

/** Exact route paths registered via the platform `connection.fetch` registry (POST only). */
export const API_ROUTES = { query: '/api/evolution/v1/query', command: '/api/evolution/v1/command' } as const
/** Request/response bounds shared by the route handler (streaming 64 KiB body cap) and the client. */
export const API_LIMITS = { maxBodyBytes: 64 * 1024, defaultListLimit: 50, maxListLimit: 200, maxPreviewFiles: 50, maxTextGraphemes: 20_000, textDiffMaxLines: 40, textDiffMaxChars: 20_000 } as const
/** API-level error codes; domain codes come from `shared/errors.ts` and both travel in `error.code`. */
export const API_ERROR_CODES = ['BAD_REQUEST', 'UNKNOWN_OP', 'UNKNOWN_GROUP', 'NOT_FOUND', 'METHOD_NOT_ALLOWED', 'PAYLOAD_TOO_LARGE', 'SERVICE_UNAVAILABLE', 'NOT_IMPLEMENTED', 'NOT_SUPPORTED', 'SESSION_REQUIRED', 'NO_LIVE_SESSION', 'VALIDATION_FAILED', 'INTERNAL_ERROR'] as const
export type ApiErrorCode = (typeof API_ERROR_CODES)[number]
export type ContractErrorCode = ErrorCode | ApiErrorCode
/** Error envelope: `code` + machine `params` are the contract; `message` is an optional localized hint. */
export interface ApiErrorBody { code: ContractErrorCode; params?: Record<string, unknown>; message?: string }
/** Body of both exact routes: `{op, params}`; unknown ops are answered with `UNKNOWN_OP`. */
export interface ApiRequest { op: string; params?: Record<string, unknown> }
/** Success envelope: `rev` is the home revision at response time (client refresh/cache key). */
export interface ApiSuccess<T> { ok: true; rev: number; data: T }
export interface ApiFailure { ok: false; error: ApiErrorBody }
export type ApiEnvelope<T = unknown> = ApiSuccess<T> | ApiFailure
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/** Read ops accepted by `POST /api/evolution/v1/query`. */
export const QUERY_OPS = ['overview', 'skills.detail', 'memory.view', 'params.view', 'doctor.view', 'diagnostics.view', 'history.skills', 'history.versions', 'history.diff', 'history.body', 'approval.pending', 'approval.preview', 'merge.view', 'merge.rows', 'merge.body', 'merge.history', 'review.view', 'curator.view', 'maintenance.view', 'skillHealth.rows'] as const
export type QueryOp = (typeof QUERY_OPS)[number]
/** Write ops accepted by `POST /api/evolution/v1/command`; failures use the error envelope. */
export const COMMAND_OPS = ['approval.approve', 'approval.reject', 'approval.cancel', 'approval.restage', 'history.undo', 'skills.pin', 'skills.unpin', 'skills.archive', 'skills.restore', 'merge.decision', 'curator.run', 'curator.pause', 'curator.suppress', 'curator.unsuppress', 'maintenance.run', 'maintenance.cancel', 'maintenance.handoff'] as const
export type CommandOp = (typeof COMMAND_OPS)[number]

/** Unified preview diff (`files: FileDiff[]` is the one preview shape for approval/UI). */
export interface FileDiff { path: string; kind: 'added' | 'modified' | 'deleted' | 'renamed' | 'unchanged'; beforeHash?: string; afterHash?: string; beforeText?: string; afterText?: string; binary?: boolean; summary?: string }

export const APPROVAL_ACTIONS = ['approve', 'reject', 'cancel'] as const
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number]
/** One pending proposal row (the 1.0 pending queue is the kernel `proposal` table; no executing claim). */
export interface ApprovalRow { id: string; kind: string; title: string; summary: string; status: 'pending' | 'stale'; createdAt: number; expiresAt?: number; expired?: boolean; applicable: boolean; operationCount: number; actions: ApprovalAction[] }
export interface ApprovalPendingData { rows: ApprovalRow[] }
export type ApprovalPreviewData = { available: true; id: string; kind: string; files: FileDiff[]; truncated: boolean; totalFiles: number } | { available: false; id: string; reason: string; code?: ContractErrorCode }

export type VersionActionKind = 'baseline' | 'create' | 'patch' | 'update' | 'restore' | 'delete' | 'archive' | 'consolidate' | 'restructure' | 'extract' | 'merge' | 'support-write' | 'support-remove' | 'undo' | 'other'
/** Origin label for one Skill version (execution-round provenance; never a logical-intent claim). */
export type VersionSourceLabel = 'this-turn' | 'this-turn-review' | 'this-turn-notice' | 'review-prompt' | 'review-notice' | 'review-prompt-notice' | 'subagent' | 'review-aux' | 'curator' | 'merge' | 'manual' | 'external' | 'migration' | 'approved' | 'restaged' | 'extracted' | 'unknown'
export interface VersionProvenance { label: VersionSourceLabel; groupKey?: string }
export type EditRoundSource = 'agent-turn' | 'subagent' | 'review-aux' | 'curator' | 'merge'
export type EditRoundAppliedVia = 'approval' | 'restage' | 'extract'
/** Transport shape in plans/proposals and the ambient aux context; `runId` is projected to top-level `tx.runId`. */
export interface EditRoundContext {
  kind: 'turn' | 'run'
  source: EditRoundSource
  sessionId?: string
  turn?: number
  prompt?: boolean
  notice?: boolean
  userMessage?: boolean
  runId?: string
  appliedVia?: EditRoundAppliedVia
}
/** Persisted provenance (no transport runId; run identity lives in `tx.runId`). */
export type StoredEditRound = Omit<EditRoundContext, 'runId'>
/** One content/support version row (28 §4.5); `v` is the version number, `at` epoch ms. */
export interface VersionRow { v: number; txId: string; unit: string; at: number; action: string; actionKind: VersionActionKind; path: string; chars: number; undoable: boolean; charsDelta?: number; runId?: string; summary?: string; reason?: string; current?: boolean; provenance?: VersionProvenance }
export interface HistorySkillRow { name: string; versions: number; description: string; managed: boolean; protectedBy: string | null; protectionUnknown: boolean; lastAt: number | null; pinned?: boolean; bodyChars?: number; supportFiles?: number | null; unreadable?: boolean; archived?: boolean; state?: string; archivedAt?: number | null }
export interface HistorySkillsData { skills: HistorySkillRow[] }
export interface HistoryVersionsData { name: string; content: VersionRow[]; support: VersionRow[] }
/** One changed region between two bodies: common head/tail trimmed; not a minimal edit script (old D9). */
export interface TextDiffHunk { path: string; oldText: string; newText: string }
export type ChangeKind = 'added' | 'removed' | 'modified'
export interface ChangeFocus { old: string; new: string; clipped: boolean }
export interface HistoryMetaChange { field: 'name' | 'description' | 'whenToUse'; old: string; new: string; hidden?: true }
interface ChangeBase { kind: ChangeKind; oldSection?: string; newSection?: string; oldStart?: true; newStart?: true; heading?: true; focus?: ChangeFocus; whitespaceOnly?: true }
export type HistoryChange = ChangeBase & ({ mode: 'markdown'; oldText?: string; newText?: string; html?: true } | { mode: 'plain'; reason: 'refs'; oldText?: string; newText?: string } | { mode: 'omitted'; reason: 'large'; excerpt?: string })
export type HistoryChangesData = { status: 'ready'; changes: HistoryChange[]; totalChanges: number; metaChanges: HistoryMetaChange[]; metaOtherChanged: boolean; metaTruncated: boolean; metaDiffHidden: boolean; metaUnavailable: boolean; reordered: boolean; bodyChanged: boolean; truncated: boolean } | { status: 'fallback'; reason: 'too-large' | 'parse-failed' | 'missing' | 'error' }
export interface HistoryDiffData { v: number; against: number | null; linesAdded: number; linesRemoved: number; hunks: TextDiffHunk[]; truncated: boolean; changes?: HistoryChangesData }
/** Bounded body preview (old D10): `shown`/`total` are graphemes, `chars` is JS string length. */
export interface BodyView { display: string; chars: number; shown: number; total: number; truncated: boolean }
export interface HistoryBodyData extends BodyView { v: number }
export interface SkillDetailData { name: string; description: string; whenToUse?: string; managed: boolean; pinned: boolean; protectedBy: string | null; protectionUnknown: boolean; body: BodyView; support: Array<{ path: string; chars?: number; readable?: boolean }>; versions: VersionRow[]; state?: string; archivedAt?: number | null }
export interface MemoryEntryView { index: number; text: string; chars: number }
export interface MemoryViewData { kind: 'memory' | 'user'; file: string; path: string; entries: MemoryEntryView[]; chars: number; tokens: number; limit: number; tokenLimit?: number; state: 'empty' | 'canonical' | 'external' | 'over-limit' | 'oversized' }

/** One `/evolution params` row: `id` is the 1.0 dotted config key, `alias` the legacy registry id, `owner` its row. */
export interface ParamRow { id: string; group: string; tier: ParamTier | 'unknown'; applies: ParamApplies | 'unknown'; owner: string; source: string; value?: unknown; alias?: string }
export interface ParamsViewData { params: ParamRow[]; groups: string[] }

export type DiagnosticStatus = 'ok' | 'warn' | 'unknown' | 'disabled' | 'error'
export interface DiagnosticFact { key: string; status: DiagnosticStatus; detail?: string; remedy?: string }
/** Diagnostics card payload (schemaVersion 2; facts/runtime keys are fixed by the 1.0 runtime). */
export interface DiagnosticsView { schemaVersion: 2; generatedAt: number; facts: DiagnosticFact[]; runtime: DiagnosticFact[] }
/** `/evolution doctor [--json]` report (1.0 shape; schema upgrade recorded as DCR-G4-CONTRACT-2). */
export interface DoctorReport { generatedAt: number; view: DiagnosticsView; home: { homeDir: string; skillsRoot: string; memoryRoot: string; revision: number; contentRevision: number; skills: number; pendingProposals: number; runningRuns: number; dirty: number; events: number }; services: Record<string, 'available' | 'unavailable' | 'absent'>; diagnostics: Array<{ area: string; code: string; detail?: string; at: number; count: number }> }
export interface OverviewData { skills: number; memoryEntries: number | null; pendingApprovals: number; mergePending: number | null; healthWarn: number | null; reviewFindings: number | null }
export interface FeedbackView { target: string; positive: number; negative: number; score: number | null; warn: boolean; note?: string }

/** G3-owned view payloads: stable wrapper keys, nested payloads passthrough until G3 freezes them. */
export interface ReviewFindingData { area: 'threat' | 'feedback' | 'quality' | 'citations' | 'health' | 'graph' | 'replay'; level: 'error' | 'warn' | 'info'; code: string; skillId?: string; detail?: string }
export interface ReviewQualityScoreData { skillId: string; score: number; warn: boolean }
export interface ReviewSettingsData { reviewEnabled: boolean; reviewMode: 'aux' | 'inject'; reviewMemoryInterval: number; reviewSkillInterval: number; reviewTimeoutMs: number; reviewMaxRounds: number; reviewMaxToolCalls: number; skillReviewTrigger: 'cadence' | 'completion' | 'both'; skillReviewCompletionMinToolCalls: number; reviewWakeInject: boolean; reviewNotice: 'errors' | 'all' | 'off'; substantiveMinToolCalls: number; substantiveMinUserChars: number; substantiveMinAgentChars: number }
export interface ReviewSessionStateData { turnsSinceMemory: number; turnsSinceSkill: number; lastTurn: number; pendingDebt?: { memory: boolean; skill: boolean }; completionToolCalls?: number; completionFired?: boolean }
export interface WhitelistEnable { readonly ok: boolean; readonly reason?: 'read-error' | 'invalid' | 'empty' }
/** Whitelist view snapshot (wire; models is the ordered valid subset, never the raw config). */
export interface WhitelistView {
  readonly state: 'off' | 'on' | 'on-empty' | 'on-invalid'
  readonly count: number
  readonly invalidCount: number
  readonly models: readonly ModelRoute[]
  readonly reviewMode: 'aux' | 'inject' | null
  readonly readError: boolean
  readonly enable: WhitelistEnable
  readonly modeOn: boolean | null
  readonly degraded?: true
  /** Optional model catalog for the settings multi-select (host-provided when llm is mounted). */
  readonly catalog?: readonly ModelRoute[]
}
export interface ReviewViewPayload { enabled: boolean; mode: 'aux' | 'inject'; settings: ReviewSettingsData; state: { sessions: Array<{ key: string } & ReviewSessionStateData>; count: number; persisted: boolean }; lastRun: Record<string, unknown> | null; findings: ReviewFindingData[]; quality: ReviewQualityScoreData[]; warnings: string[]; generatedAt: number; whitelist?: WhitelistView; lastRunDegraded?: true; degraded?: boolean }
export interface ReviewViewData { feedback: FeedbackView[]; feedbackDegraded?: true; view: ReviewViewPayload }
export interface CuratorStateData { schemaVersion: 1; lastRunAt: number | null; runCount: number; lastSummary: string | null; paused: boolean; reportRunId?: string; reportArtifactId?: string }
export interface CuratorRunData { runId: string; status: string; at: number; result: Record<string, unknown> | null }
export interface CuratorPlanData { name: string; kind: 'stale' | 'archive' | 'reactivate' }
export interface CuratorLifecycleData { name: string; state: 'stale' | 'archived' }
export interface CuratorStatusData extends CuratorStateData { runs: CuratorRunData[]; plan?: CuratorPlanData[]; lifecycle?: CuratorLifecycleData[] }
export interface CuratorSuppressedData { names: string[]; version: number | null; future: boolean }
export interface CuratorViewData { status: CuratorStatusData; suppressed: CuratorSuppressedData; llm?: CuratorLlmReport; reportDegraded?: true }
export interface MaintainFindingData { signal: string; verdict: string; value: string; skillId?: string; threshold?: string; detail?: string }
export interface MaintenanceCountsData { skills: number; warned: number; unreadable: number; supportUnknown: number; supportIncomplete: number; findings: number }
export interface ReachabilityReadingData { domain: 'history.content' | 'reports.artifacts' | 'archive.packages'; unit: 'blobs' | 'files' | 'packages'; total: number; reachable: number; unreachable: number; unmeasured?: string; detail: Record<string, unknown> }
export interface ReachabilityReportData { generatedAt: number; rev: number; readings: ReachabilityReadingData[]; allMeasured: boolean }
export interface HealthDriftSignalData { id: string; verdict: 'pass' | 'over' | 'unknown'; value: string; threshold?: string; detail?: string }
export type MaintenanceSignalData = HealthDriftSignalData
export interface HealthFindingData { rule: string; count: number; line: string | null; countIsMeaningful: boolean; severity?: 'warn' | 'error'; message?: string }
export interface HealthDimsData { bodyChars: number | null; bodyTokens: number | null; supportGroups: number; supportFiles: number | null; churnPatches: number | null; churnReads: number | null; stampDensityPerKb: number | null }
export interface HealthRowData { name: string; verdict: 'healthy' | 'warn' | 'error' | 'unreadable' | 'needs-restructure'; findings: HealthFindingData[]; dims?: HealthDimsData | null; protection?: string | null; hardCapHits?: number | null }
export interface HealthScanInfoData { status: 'complete' | 'partial'; unreadable: readonly string[]; supportUnknown: readonly string[]; supportIncomplete: readonly string[]; truncated: boolean; reasons: readonly string[] }
export interface HealthScan { status: 'complete' | 'partial' | 'unavailable'; unreadable: readonly string[]; supportUnknown: readonly string[]; supportIncomplete: readonly string[]; truncated: boolean; reasons: readonly string[] }
export interface MaintenanceHealthData { rows: readonly HealthRowData[]; scan: HealthScanInfoData; library: readonly MaintenanceSignalData[]; warned: readonly string[] }
export interface MaintainFactsData { generatedAt: number; rev: number | null; health: MaintenanceHealthData; reachability: ReachabilityReportData; counts: MaintenanceCountsData }
export interface MaintainReportData { schemaVersion: 1; runId: string; startedAt: number; finishedAt: number; mode: 'run'; reportId: string; resultRef: string; rev: number; facts: MaintainFactsData; findings: MaintainFindingData[]; failed: Array<{ name: string; reason: string }>; noIssues: boolean; noIssuesReason?: string; handoff: { enabled: boolean; prompt?: string } }
export interface MaintainReportEnvelopeData { runId: string; artifactId: string; resultRef: string; report: MaintainReportData }
export interface MaintainStatusData { runId: string; status: string; active: boolean; result: Record<string, unknown> | null; reportId: string | null; resultRef: string | null; runs: Array<{ runId: string; status: string; at: number; result: Record<string, unknown> | null }> }
export interface MaintenanceViewData { status: MaintainStatusData | null; report: MaintainReportEnvelopeData | null; facts: MaintainFactsData; reachability: ReachabilityReportData }
export interface HealthRowsData { rows: HealthRowData[]; truncated: boolean; readAt: number; scan: HealthScan }
export interface MergeCounts { verify: number; pending: number; fuse: number; skipped: number }
export interface MergeRow { id: string; queue: 'verify' | 'pending' | 'fuse' | 'skipped'; state: 'verify' | 'pending' | 'approved' | 'fuse' | 'skipped'; stage: 'verify' | 'decide' | 'author' | 'commit' | null; pairKey: string; a: string; b: string; names: string[]; target: string; targetName: string; mode: 'merge-into-existing' | 'create-umbrella'; summary: string; rationale: string; confidence?: number; createdAt: number; expiresAt: number | null; expired: boolean; failure: null; reason: string | null; runId: string | null; actions: string[] }
export interface MergeViewData { counts: MergeCounts; active: MergeRow[]; expired: MergeRow[]; readAt: number; notes: string[]; degraded?: string[] }
export interface MergeRowsData { queue: 'verify' | 'pending' | 'fuse' | 'skipped'; expiredOnly: boolean; counts: MergeCounts; rows: MergeRow[]; nextCursor: string | null; readAt: number }
export interface MergeBodyData { name: string; side: 'a' | 'b' | 'live' | 'archive'; text: string; truncated: boolean; totalBytes: number }
export interface MergeHistoryItem { name: string; kind: 'merged' | 'undone'; reason: string; lastVersion: number; archivedAt: number; sourceRunId: string | null }
export interface MergeHistoryData { items: MergeHistoryItem[] }
export interface MergeDecisionResult { ok: boolean; message: string; code?: string; txId?: string; runId?: string }

/** Command acknowledgements: success carries these in `data`; failures use the error envelope. */
export interface ApprovalDecisionData { id: string; status: 'applied' | 'rejected' | 'cancelled'; message: string; txId?: string; proposalId?: string }
export interface UndoData { name: string; action: 'undo' | 'restore'; targetVersion?: number; pending: boolean; proposalId?: string; txId?: string; rev?: number; message: string }
export interface WriteAck { message: string; pending?: boolean; proposalId?: string; proposal_id?: string; txId?: string; rev?: number }
export interface MutationAck { message?: string; [key: string]: unknown }

export type ParamTier = 'E1' | 'E2' | 'E3' | 'E4'
export type ParamApplies = 'live' | 'restart' | 'none'
/** One C2 registry row: [legacy param id, 1.0 target config key ('' = removed/installer), group, tier, applies]. */
export type ParamCatalogEntry = readonly [legacy: string, target: string, group: string, tier: ParamTier, applies: ParamApplies]
/** The 99 PARAM_EXPOSURE rows mapped to 1.0 (14 §4 machine table); metadata source for /evolution params. */
export const PARAM_CATALOG: readonly ParamCatalogEntry[] = [
['reviewSkillInterval','review.reviewSkillInterval','review','E3','live'], ['reviewMemoryInterval','review.reviewMemoryInterval','review','E3','live'], ['skillReviewTrigger','review.skillReviewTrigger','review','E3','live'],
['skillReviewCompletionMinToolCalls','review.skillReviewCompletionMinToolCalls','review','E3','live'], ['reviewEnabled','review.reviewEnabled','review','E3','live'], ['reviewMode','review.reviewMode','review','E3','live'],
['reviewWakeInject','review.reviewWakeInject','review','E3','live'], ['reviewNotice','review.reviewNotice','review','E3','live'], ['reviewTimeoutMs','review.reviewTimeoutMs','review','E2','none'],
['maxItems','','review','E2','none'], ['sessionScoped','review.sessionScoped','review','E2','none'],
['skillContentChars','skill-authoring.skillContentChars','write-caps','E3','live'], ['maxSkillFileBytes','skill-authoring.maxSkillFileBytes','write-caps','E3','live'],
['maxSkillNameLength','skill-authoring.maxSkillNameLength','write-caps','E3','live'], ['maxDescriptionLength','skill-authoring.maxDescriptionLength','write-caps','E3','live'],
['descriptionStrict','skill-authoring.descriptionStrict','write-caps','E3','live'], ['strictCrossSource','skill-authoring.strictCrossSource','write-caps','E3','none'], ['citationPolicy','skill-authoring.citationPolicy','write-caps','E3','live'],
['referenceRewrite','skill-authoring.referenceRewrite','write-caps','E2','none'], ['archiveRetention','skill-authoring.archiveRetention','write-caps','E2','none'], ['skillVersionKeep','skill-authoring.skillVersionKeep','write-caps','E2','none'],
['supportFileCharPolicy','skill-authoring.supportFileCharPolicy','write-caps','E3','live'], ['skillWriteConfirm','skill-authoring.skillWriteConfirm','write-caps','E3','live'],
['skillWriteConfirmTimeoutSeconds','skill-authoring.skillWriteConfirmTimeoutSeconds','write-caps','E3','live'], ['memoryChars','memory.memoryChars','memory','E3','live'], ['userChars','memory.userChars','memory','E3','live'],
['memoryTokens','memory.memoryTokens','memory','E3','live'], ['userTokens','memory.userTokens','memory','E3','live'], ['memoryEnabled','memory.modelTool','memory','E2','none'], ['entryPreviewChars','memory.entryPreviewChars','memory','E3','live'],
['addDatePrefix','memory.addDatePrefix','memory','E3','live'], ['maxConsolidationFailures','memory.maxConsolidationFailures','memory','E3','none'], ['curatorIntervalHours','curator.curatorIntervalHours','curator','E3','live'],
['staleAfterDays','curator.staleAfterDays','curator','E3','live'], ['archiveAfterDays','curator.archiveAfterDays','curator','E3','live'], ['qualityWarnStaleAfterDays','curator.qualityWarnStaleAfterDays','curator','E2','none'],
['minIdleHours','curator.minIdleHours','curator','E3','live'], ['minIdleFailOpen','curator.minIdleFailOpen','curator','E3','live'], ['llmReview','curator.llmReview','curator','E3','live'],
['curatorReviewMaxTokens','curator.curatorReviewMaxTokens','curator','E3','live'], ['curatorReviewTimeoutMs','curator.curatorReviewTimeoutMs','curator','E3','live'], ['healthSoftBodyTokens','curator.healthSoftBodyTokens','curator','E3','live'],
['healthSoftBodyChars','curator.healthSoftBodyChars','curator','E3','live'], ['healthStampDensityPerKb','curator.healthStampDensityPerKb','curator','E3','live'], ['healthChurnMinPatches','curator.healthChurnMinPatches','curator','E3','live'],
['evolution-curator.enabled','curator.enabled','curator','E2','none'], ['autoStart','curator.autoStart','curator','E2','none'], ['bootGraceSeconds','curator.bootGraceSeconds','curator','E2','none'],
['curatorProvider','curator.curatorProvider','curator','E2','none'], ['curatorModel','curator.curatorModel','curator','E2','none'], ['protectedSkillNames','skills.protectedSkillNames','library','E2','none'],
['manageUnmanaged','curator.manageUnmanaged','library','E2','none'], ['pruneBuiltins','curator.pruneBuiltins','library','E2','none'], ['referencedSkillNames','curator.referencedSkillNames','library','E2','none'],
['includeSkillNames','skills.includeSkillNames','library','E2','none'], ['skill-catalog.excludeSkillNames','skills.excludeSkillNames','library','E2','none'], ['modelInvocable','skills.modelInvocable','library','E2','none'],
['userInvocable','skills.userInvocable','library','E2','none'],
['skill-usage.sessionScoped','skills.usage.sessionScoped','library','E2','none'], ['evolution-review.root','skills.root','deployment','E1','none'], ['evolution-review.skillsRoot','','deployment','E1','none'],
['evolution-curator.root','skills.root','deployment','E1','none'], ['evolution-commands.root','skills.root','deployment','E1','none'], ['evolution-commands.skillsRoot','','deployment','E1','none'],
['evolution-maintenance.root','skills.root','deployment','E1','none'], ['evolution-maintenance.skillsRoot','','deployment','E1','none'], ['evolution-skill-catalog.root','skills.root','deployment','E1','none'],
['evolution-learning-graph.root','skills.root','deployment','E1','none'], ['skill-usage.root','skills.root','deployment','E1','none'], ['skill-usage.eventsHome','','deployment','E1','none'],
['memory-files.root','memory.root','deployment','E1','none'], ['evolution-feedback.path','','review','E1','none'], ['evolution-state.provider','','deployment','E2','none'],
['memory.provider','memory.provider','deployment','E2','none'], ['memory-files.providerName','memory.providerName','deployment','E2','none'], ['substantiveMinToolCalls','review.substantiveMinToolCalls','deployment','E2','none'],
['substantiveMinUserChars','review.substantiveMinUserChars','deployment','E2','none'], ['substantiveMinAgentChars','review.substantiveMinAgentChars','deployment','E2','none'],
['threatExemptLabels','review.threat.threatExemptLabels','deployment','E1','none'], ['evolution-threat.enabled','review.threat.enabled','deployment','E2','none'],
['evolution-threat.maxScanChars','review.threat.maxScanChars','deployment','E2','none'], ['evolution-approval.enabled','evolution-approval.enabled','deployment','E3','live'],
['evolution-approval.stageForeground','evolution-approval.stageForeground','deployment','E2','none'], ['evolution-approval.pendingTtlMs','evolution-approval.pendingTtlMs','deployment','E3','live'],
['approvalConfirm','evolution-approval.approvalConfirm','write-caps','E3','live'], ['qualityWarnThreshold','review.analyzers.feedback.qualityWarnThreshold','deployment','E2','none'],
['replay.maxPlans','review.analyzers.replay.maxPlans','deployment','E2','none'], ['replay.weights','review.analyzers.replay.weights','deployment','E2','none'],
['evolution-commands.maintainCooldownMs','maintenance.maintainCooldownMs','deployment','E2','none'], ['evolution-commands.maintainHandoffOnSettle','maintenance.maintainHandoffOnSettle','deployment','E3','live'],
['evolution-commands.maintainTimeoutMs','maintenance.maintainTimeoutMs','deployment','E2','none'], ['evolution-maintenance.probeTimeoutMs','','deployment','E2','none'],
['skill-usage.supportReadToolNames','','deployment','E2','none'], ['install.mode','','deployment','E4','restart'], ['install.home','','deployment','E4','restart'],
['mergeApproval','merge.mergeApproval','merge','E3','live'], ['mergeSkippedTtlDays','merge.mergeSkippedTtlDays','merge','E3','none'], ['mergeRunTimeoutMinutes','merge.mergeRunTimeoutMinutes','merge','E3','none'],
['mergePairTimeoutMinutes','merge.mergePairTimeoutMinutes','merge','E2','none'],
]

/* ------------------------------------------------------------------ */
/* C2/G3 metadata: extras, retirements, legacy error migration map     */
/* ------------------------------------------------------------------ */

/** Retired config keys (DCR-C2-5): removed with the old engine, recorded for migration/doctor. */
export const RETIRED_CONFIG = [
  { legacyKey: 'evolution-merge.mergeModelsRoot', status: 'retired', reason: 'vendor merge engine removed (10 §6.5/DCR-C2-5); deterministic prefilter + golden replace it; migration report keeps legacy dirs under legacy-0.69' },
] as const
/** Old 20 /api/dsh-evolution/* routes → v1 op (C1 §D; 
ull = no v1 op: D13 probe-only, dropped per 13 未决). */
export const LEGACY_ROUTE_MAP = [
  ['GET', '/api/dsh-evolution/approval/pending', 'approval.pending'], ['GET', '/api/dsh-evolution/approval/preview', 'approval.preview'],
  ['POST', '/api/dsh-evolution/approval/approve', 'approval.approve'], ['POST', '/api/dsh-evolution/approval/reject', 'approval.reject'],
  ['POST', '/api/dsh-evolution/approval/restage', 'approval.restage'],
  ['GET', '/api/dsh-evolution/skill-history/skills', 'history.skills'], ['GET', '/api/dsh-evolution/skill-history/versions', 'history.versions'],
  ['GET', '/api/dsh-evolution/skill-history/versions/diff', 'history.diff'], ['GET', '/api/dsh-evolution/skill-history/versions/body', 'history.body'],
  ['POST', '/api/dsh-evolution/skill-history/undo', 'history.undo'], ['GET', '/api/dsh-evolution/skill-history/stats', 'overview'],
  ['GET', '/api/dsh-evolution/skill-history/health', null], ['GET', '/api/dsh-evolution/skill-health/rows', 'skillHealth.rows'],
  ['GET', '/api/dsh-evolution/merge/view', 'merge.view'], ['GET', '/api/dsh-evolution/merge/rows', 'merge.rows'],
  ['GET', '/api/dsh-evolution/merge/body', 'merge.body'], ['GET', '/api/dsh-evolution/merge/history', 'merge.history'],
  ['POST', '/api/dsh-evolution/merge/decision', 'merge.decision'], ['GET', '/api/dsh-evolution/diagnostics', 'diagnostics.view'],
] as const

/**
 * 36 C2 "extra" row Config fields (14 §6.2) mapped to their 1.0 target config keys (DCR-C2-8).
 * The 99 registry params live in PARAM_CATALOG; these are the fields without PARAM_EXPOSURE rows.
 * `null` targets (retired) are recorded in RETIRED_CONFIG / C2 §6.2 migration notes instead.
 */
export const EXTRA_CONFIG_META = [
  'review.threat.threatExemptLabels', 'skill-search.searchEnabled', 'skills.root',
  'skill-authoring.skillWriteSummaryChars', 'review.reviewMaxRounds',
  'review.reviewMaxToolCalls', 'curator.excludeSkillNames',
] as const

/**
 * 26 old E-3xx command/HTTP error codes (13 §E): mapped to 1.0 typed codes or explicitly retired.
 * The 1.0 command/HTTP layer never emits E-3xx; old UI/command branches migrate via this table.
 */
export const LEGACY_ERROR_MAP: ReadonlyArray<readonly [string, string, string]> = [
  ['E-301', 'SERVICE_UNAVAILABLE', 'approval service/row unavailable'],
  ['E-302', 'SERVICE_UNAVAILABLE', 'curator service/row unavailable'],
  ['E-303', 'SERVICE_UNAVAILABLE', 'replay/analyzers unavailable'],
  ['E-304', 'REMOVED', 'old approval release/restage lease retired (use proposal decide/restage)'],
  ['E-305', 'SESSION_REQUIRED', 'no live session/agent (also NO_LIVE_SESSION for model jobs)'],
  ['E-306', 'REMOVED', 'old restage replay retired; proposal decide/restage replaces it'],
  ['E-307', 'SERVICE_UNAVAILABLE', 'settings/configForms unavailable'],
  ['E-308', 'UNKNOWN_GROUP', 'unknown /evolution params group'],
  ['E-309', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-310', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-311', 'REMOVED', 'old settings write path replaced by configForms (13 §E)'],
  ['E-312', 'REMOVED', 'old settings write path replaced by configForms (13 §E)'],
  ['E-313', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-314', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-315', 'REMOVED', 'old param write error; configForms owns writes (13 §E)'],
  ['E-316', 'REMOVED', 'old param write error; configForms owns writes (13 §E)'],
  ['E-317', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-318', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-319', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-320', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-321', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-322', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
  ['E-323', 'SERVICE_UNAVAILABLE', 'host data-plane/channel probe unavailable (typed SERVICE_UNAVAILABLE)'],
  ['E-324', 'SERVICE_UNAVAILABLE', 'restricted preset unavailable'],
  ['E-325', 'SERVICE_UNAVAILABLE', 'host data-plane carrier absent'],
  ['E-326', 'REMOVED', 'old command-surface error; no 1.0 equivalent (13 §E)'],
] as const
