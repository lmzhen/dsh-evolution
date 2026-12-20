/**
 * Diagnosis domain types (pure, no Node/platform imports). One signal catalog,
 * one evaluation: Facts are measured from (snapshot, events); findings are pure
 * projections of facts + quality + candidates.
 */
import type { EntryAttrs, EventRecord, Snapshot } from '../shared/model.ts'

export const SIGNAL_IDS = [
  'doc.invalid', 'name.invalid', 'refs.missing', 'support.orphan', 'support.sprawl',
  'body.oversize', 'body.withoutSupport', 'body.stampDensity', 'body.dupHeading', 'body.overlongLine',
  'content.duplicate', 'content.similar', 'cluster.prefix', 'links.external', 'name.narrow',
  'description.length', 'usage.observed', 'usage.stale', 'usage.writeGhost', 'quality.low',
  'feedback.negative', 'demand.low', 'merge.candidate', 'merge.target.conflict', 'memory.overBudget',
  'memory.entryInvalid', 'memory.stale', 'external.invalid', 'catalog.incomplete', 'protected.info',
  'archive.candidate', 'curator.suppressed', 'handoff.available',
] as const
export type SignalId = (typeof SIGNAL_IDS)[number]
export const SIGNAL_CATEGORIES = ['health', 'quality', 'feedback', 'usage', 'merge', 'memory', 'catalog', 'curation'] as const
export type SignalCategory = (typeof SIGNAL_CATEGORIES)[number]
export const SIGNAL_SCOPES = ['library', 'skill', 'memory', 'entry'] as const
export type SignalScope = (typeof SIGNAL_SCOPES)[number]
export type Severity = 'info' | 'warn' | 'error'

export const PROBE_SIGNAL_IDS = [
  'dedup_group', 'prefix_cluster', 'usage_observed', 'stamp_density', 'body_size', 'dup_heading',
  'overlong_line', 'pointer_missing', 'citation_resolution', 'demand', 'narrow_name', 'description_chars', 'quality_low',
] as const
export type ProbeSignalId = (typeof PROBE_SIGNAL_IDS)[number]
export type ProbeVerdict = 'pass' | 'over' | 'unknown'
export type UsageObservedState = 'observed' | 'unobserved' | 'unknown'

export type FindingParams = Readonly<Record<string, string | number | boolean | readonly string[] | null>>
export interface Finding {
  readonly signalId: SignalId; readonly severity: Severity; readonly scope: SignalScope
  readonly path?: string; readonly skillId?: string; readonly memoryTarget?: 'memory' | 'user'
  readonly messageKey: string; readonly params: FindingParams
  readonly data?: Readonly<Record<string, unknown>>; readonly actionable: boolean
}
export interface SignalDefinition {
  readonly id: SignalId; readonly category: SignalCategory; readonly scope: SignalScope; readonly severity: Severity
  /** Human-readable severity rule id (e.g. fixed severity or threshold escalation). */
  readonly severityRule: string; readonly messageKey: string; readonly actionable: boolean
  /** Pure projection over one evaluated Diagnosis context. */
  readonly evaluate: (ctx: SignalContext) => readonly Finding[]
}

export interface QualityFactors {
  /** 0.25 usageFrequency (reads/day), 0.20 stability (1 − patches/reads), 0.20 recency (decay 30→180). */
  readonly usageFrequency: number; readonly stability: number; readonly recency: number
  /** 0.10 references (in-degree/3), 0.20 mutationMaturity (patch cadence), 0.05 richness (dirs × 0.175). */
  readonly references: number; readonly mutationMaturity: number; readonly richness: number
}
export interface SixFactorQuality { readonly score: number; readonly warn: boolean; readonly factors: QualityFactors }
export type FeedbackStatus = 'no-samples' | 'insufficient' | 'ok' | 'warn'
export interface FeedbackScore {
  readonly positive: number; readonly negative: number; readonly total: number; readonly score: number | null
  readonly sufficient: boolean; readonly warn: boolean; readonly status: FeedbackStatus
  readonly minSamples: number; readonly warnThreshold: number; readonly lastNote?: string; readonly lastAt?: number
}
export interface QualitySnapshot {
  readonly at: number
  /** skillId → six-factor quality (independent of feedback). */
  readonly quality: ReadonlyMap<string, SixFactorQuality>
  /** skillId → feedback aggregate score (independent of six-factor quality). */
  readonly feedback: ReadonlyMap<string, FeedbackScore>
}

export interface MergeThresholds {
  readonly nearDuplicateDescCosine: number; readonly nearDuplicateBodyCosine: number; readonly mentionBodyCosine: number
  readonly sharedRefBodyCosine: number; readonly sharedRefDescCosine: number; readonly sharedNameBodyCosine: number
  readonly sharedNameDescCosine: number; readonly highContentBodyCosine: number; readonly highContentDescCosine: number
  readonly siblingNoise: boolean
}
export interface DiagnosisConfig {
  readonly memory: { readonly memoryChars: number; readonly userChars: number; readonly addDatePrefix: boolean; readonly staleAfterDays: number }
  readonly write: { readonly skillContentChars: number; readonly maxSkillNameLength: number; readonly maxSkillDescriptionChars: number }
  readonly feedback: { readonly enabled: boolean; readonly minSamples: number; readonly warnThreshold: number }
  readonly curator: {
    readonly staleAfterDays: number; readonly archiveAfterDays: number; readonly qualityWarnStaleAfterDays: number
    readonly manageUnmanaged: boolean; readonly pruneBuiltins: boolean
    readonly excludeSkillNames: readonly string[]; readonly referencedSkillNames: readonly string[]
  }
  readonly protectedSkillNames: readonly string[]
  readonly health: { readonly softBodyChars: number; readonly stampDensityPerKb: number; readonly churnMinPatches: number }
  readonly search: { readonly defaultLimit: number; readonly maxLimit: number }
  readonly merge: { readonly maxCandidates: number; readonly thresholds: MergeThresholds }
  readonly analysis: { readonly duplicateSimilarity: number; readonly maxPairComparisons: number }
  readonly handoff: { readonly ttlMs: number }; readonly events: { readonly maxAgeDays: number; readonly maxCount: number }
}
type MergePatch = Partial<Omit<DiagnosisConfig['merge'], 'thresholds'>> & { readonly thresholds?: Partial<MergeThresholds> }
type PartialConfigSections = {
  readonly [K in 'feedback' | 'curator' | 'health' | 'search' | 'analysis' | 'handoff' | 'events']?: Partial<DiagnosisConfig[K]>
}
export type DiagnosisConfigOverrides = PartialConfigSections & {
  readonly memory?: Partial<DiagnosisConfig['memory']>; readonly write?: Partial<DiagnosisConfig['write']>
  readonly protectedSkillNames?: readonly string[]; readonly merge?: MergePatch
}
/** The effective runtime config shape Diagnosis reads; fields beyond the current PolicyConfig are optional. */
export interface DiagnosisConfigSource {
  readonly memory: Pick<DiagnosisConfig['memory'], 'memoryChars' | 'userChars' | 'addDatePrefix'> & { readonly staleAfterDays?: number }
  readonly write: DiagnosisConfig['write']; readonly protectedSkillNames?: readonly string[]
  readonly events?: DiagnosisConfig['events']; readonly feedback?: Partial<DiagnosisConfig['feedback']>
  readonly curator?: Partial<DiagnosisConfig['curator']>; readonly health?: Partial<DiagnosisConfig['health']>
  readonly search?: Partial<DiagnosisConfig['search']>; readonly merge?: MergePatch
  readonly analysis?: Partial<DiagnosisConfig['analysis']>; readonly handoff?: Partial<DiagnosisConfig['handoff']>
}

export interface DocIssue { readonly code: string; readonly reason: string; readonly params?: Readonly<Record<string, unknown>> }
export interface CitationIssue { readonly file: string; readonly target: string; readonly line: number }
export interface SkillStructureFacts {
  readonly textChars: number | null; readonly bodyChars: number | null; readonly descriptionChars: number | null; readonly descriptionMissing: boolean
  readonly stampDensityPerKb: number | null; readonly stampHits: number | null
  readonly dupHeadings: readonly { readonly heading: string; readonly count: number }[]
  readonly overlongLines: readonly { readonly lineNo: number; readonly chars: number }[]
  readonly cited: number; readonly dangling: readonly CitationIssue[]; readonly unverified: readonly CitationIssue[]
  readonly foreign: number; readonly citationTruncated: boolean; readonly citationIncomplete: boolean
  readonly orphanSupport: readonly string[]; readonly supportPartial: boolean; readonly coldSupport: readonly string[]
  readonly narrowNameShapes: readonly string[]; readonly docIssues: readonly DocIssue[]; readonly nameIssues: readonly DocIssue[]
}
export interface SkillFacts {
  readonly id: string; readonly path: string; readonly readable: boolean; readonly description?: string
  readonly supportFiles: readonly string[]; readonly supportDirs: number; readonly supportUnreadable: boolean
  readonly reads: number; readonly writes: number; readonly supportReads: Readonly<Record<string, number>>
  readonly feedbackPositive: number; readonly feedbackNegative: number
  readonly firstActivityAt: number | null; readonly lastActivityAt: number | null
  readonly lastReadAt: number | null; readonly lastWriteAt: number | null; readonly lastFeedbackAt: number | null; readonly lastNote?: string
  readonly createdAt: number; readonly ageDays: number; readonly idleDays: number; readonly structure: SkillStructureFacts
  readonly pinned: boolean; readonly bundled: boolean; readonly hubInstalled: boolean
  readonly protectedName: boolean; readonly managed: boolean; readonly protectionUnknown: boolean
}
export interface MemoryFacts {
  readonly target: 'memory' | 'user'; readonly path: string; readonly present: boolean; readonly readable: boolean
  readonly chars: number; readonly limit: number; readonly overBudget: boolean; readonly entries: number
  readonly invalidReasons: readonly string[]
  readonly staleEntries: readonly { readonly index: number; readonly date: string; readonly ageDays: number }[]
}
export interface ProbeSignalFact {
  readonly verdict: ProbeVerdict; readonly value: string; readonly threshold?: string
  readonly detail?: string; readonly data?: Readonly<Record<string, unknown>>
}
const SKILL_PROBE_IDS = [
  'stamp_density', 'body_size', 'dup_heading', 'overlong_line', 'pointer_missing',
  'citation_resolution', 'demand', 'narrow_name', 'description_chars', 'quality_low',
] as const
export type SkillProbeFacts = Readonly<Record<(typeof SKILL_PROBE_IDS)[number], ProbeSignalFact>>
export interface ProbeFacts {
  readonly dedup_group: ProbeSignalFact; readonly prefix_cluster: ProbeSignalFact
  readonly usage_observed: ProbeSignalFact; readonly skills: Readonly<Record<string, SkillProbeFacts>>
}
export interface DuplicatePair { readonly a: string; readonly b: string; readonly affinity: number }
export interface PrefixCluster { readonly key: string; readonly members: readonly string[] }
export interface ContentFacts {
  readonly duplicateGroups: readonly (readonly string[])[]; readonly similarPairs: readonly DuplicatePair[]
  readonly prefixClusters: readonly PrefixCluster[]
  /** Union of exact-duplicate and similarity edges (old dedup_group semantics). */
  readonly dedupGroups: readonly (readonly string[])[]; readonly dedupTruncated: boolean; readonly unreadableSkills: readonly string[]
}
export interface ExternalInvalidFact { readonly at: number; readonly path?: string; readonly reason?: string }
export interface CatalogIssue { readonly source: 'snapshot' | 'event'; readonly reason: string; readonly path?: string; readonly at?: number }
export interface ProtectedEntryFact { readonly skillId: string; readonly reasons: readonly string[] }
export type HandoffState = 'none' | 'active' | 'expired' | 'cleared'
export interface HandoffFact { readonly state: HandoffState; readonly text?: string; readonly reportId?: string; readonly createdAt?: number; readonly expiresAt?: number }
export interface FactsUsage {
  readonly observed: UsageObservedState; readonly reads: number; readonly writes: number
  readonly supportReads: number; readonly skillsWithReads: number
}
export interface FactsFeedback { readonly positive: number; readonly negative: number; readonly total: number }
export interface FactsCounts {
  readonly headSeq: number; readonly eventSeq: number; readonly entries: number; readonly skills: number
  readonly archivedSkills: number; readonly supportFiles: number; readonly memoryFiles: number; readonly events: number
  readonly reads: number; readonly writes: number; readonly feedback: number; readonly proposals: number; readonly runs: number
  readonly firstEventAt: number | null; readonly lastEventAt: number | null; readonly eventCountsByKind: Readonly<Record<string, number>>
}
export interface Facts {
  readonly seq: number; readonly at: number; readonly counts: FactsCounts; readonly usage: FactsUsage
  readonly feedback: FactsFeedback; readonly skills: readonly SkillFacts[]; readonly memory: readonly MemoryFacts[]
  readonly archivedSkillIds: readonly string[]; readonly content: ContentFacts; readonly probes: ProbeFacts
  readonly handoff: HandoffFact; readonly suppressions: readonly string[]
  readonly catalog: { readonly complete: boolean; readonly issues: readonly CatalogIssue[] }
  readonly external: readonly ExternalInvalidFact[]; readonly protectedEntries: readonly ProtectedEntryFact[]
}

export interface MergeUsage { readonly useCount?: number; readonly viewCount?: number; readonly patchCount?: number }
export interface MergeFeedbackInput { readonly positive?: number; readonly negative?: number }
export interface MergeScanSkill {
  readonly name: string; readonly content: string; readonly supportFiles?: readonly string[]; readonly attrs?: EntryAttrs
  readonly archived?: boolean; readonly protectionUnknown?: boolean
  readonly usage?: MergeUsage; readonly feedback?: MergeFeedbackInput
}
export type MergeMentionRelation = 'none' | 'ab' | 'ba' | 'both'
export interface MergeCandidateFeatures {
  readonly sharedRefs: readonly string[]; readonly nameOverlap: readonly string[]
  readonly descCosine: number; readonly bodyCosine: number; readonly descJaccard: number; readonly bodyJaccard: number
  readonly mentions: MergeMentionRelation; readonly commonUmbrellas: readonly string[]
  /** Combined use+view+patch counts (ranking tie-break only). */
  readonly usage: { readonly a: number; readonly b: number }
  /** Feedback positive ratio per side (explanation only; never changes score/rank). */
  readonly feedback: { readonly a: number | null; readonly b: number | null }
}
export interface MergeCandidate {
  readonly a: string; readonly b: string; readonly pairKey: string; readonly rowId: string
  readonly score: number; readonly reasons: readonly string[]; readonly features: MergeCandidateFeatures; readonly source: 'prescreen'
}
export type MergeExclusionReason = 'protected' | 'protection-unknown' | 'not-managed' | 'archived' | 'unknown-skill'
export interface MergeExclusion {
  readonly pairKey: string; readonly a: string; readonly b: string; readonly reason: MergeExclusionReason
  readonly side: 'a' | 'b' | 'both'; readonly protection?: readonly string[]
}
export interface MergeRejectedCounts { readonly belowThreshold: number; readonly siblingNoise: number; readonly archivedSkills: number }
export interface MergeScanResult {
  /** Discovered candidates ranked and capped, including pairs later excluded at admission. */
  readonly candidates: readonly MergeCandidate[]; readonly admitted: readonly MergeCandidate[]
  readonly excluded: readonly MergeExclusion[]; readonly evaluatedPairs: number
  readonly totalPairs: number; readonly truncated: boolean
  readonly maxCandidates: number; readonly maxPairComparisons: number; readonly rejected: MergeRejectedCounts
}
export interface MergeScanOptions {
  readonly maxCandidates?: number; readonly thresholds?: Partial<MergeThresholds>; readonly protectedSkillNames?: readonly string[]
  /** Maximum unordered pairs to evaluate; omitted/non-finite = default budget (250k). */
  readonly maxPairComparisons?: number
}

export type { CuratorCandidate, CuratorSkipReason, CuratorSkipped, CuratorScopeConfig, CuratorSkillInput, CuratorPlanInput, CuratorPlan } from './curator-types.ts'
import type { CuratorPlan } from './curator-types.ts'

export interface SearchSkill { readonly id: string; readonly name: string; readonly description: string; readonly whenToUse?: string; readonly body: string }
export interface SkillSummary { readonly id: string; readonly name: string; readonly description: string; readonly whenToUse?: string }
export type SearchHintKey = 'search.degraded.queryTooLong' | 'search.degraded.indexUnavailable' | 'search.degraded.missingBody'
export interface SearchHint { readonly key: SearchHintKey; readonly params?: Readonly<Record<string, string | number>> }
export interface SearchHit {
  readonly id: string; readonly name: string; readonly description: string; readonly whenToUse?: string
  readonly matchedBy: 'name' | 'description' | 'body'; readonly score: number
}
export interface SearchResult {
  readonly query: string
  /** Visible skill summaries (all active valid skills), sorted by id. */
  readonly summary: readonly SkillSummary[]
  readonly hits: readonly SearchHit[]; readonly truncated: boolean; readonly total: number; readonly limit: number
  readonly emptyQuery: boolean; readonly degraded: boolean; readonly fallback?: boolean; readonly hint?: SearchHint
}

export interface SignalContext {
  readonly facts: Facts; readonly quality: QualitySnapshot; readonly config: DiagnosisConfig
  readonly merge: MergeScanResult; readonly curator: CuratorPlan; readonly now: number; readonly suppressions: readonly string[]
}
export interface DiagnosisInput {
  readonly snapshot: Snapshot; readonly readBlob: (blob: string) => Uint8Array | null; readonly events: readonly EventRecord[]
  readonly config: DiagnosisConfig; readonly now: number
  /** Explicit suppression list (merged with curator.suppress/unsuppress events). */
  readonly suppressions?: readonly string[]
  /** False when the event window is incomplete/closed; usage.observed becomes unknown. Default true. */
  readonly eventsComplete?: boolean
  /** Optional search request evaluated against the visible catalog. */
  readonly search?: { readonly query: string; readonly limit?: number }
}
export interface Diagnosis {
  readonly seq: number; readonly eventSeq: number; readonly at: number; readonly facts: Facts
  readonly findings: readonly Finding[]; readonly quality: QualitySnapshot
  readonly mergeCandidates: readonly MergeCandidate[]; readonly mergeExcluded: readonly MergeExclusion[]
  readonly mergeScan: MergeScanResult; readonly curatorPlan: CuratorPlan; readonly search?: SearchResult
}
