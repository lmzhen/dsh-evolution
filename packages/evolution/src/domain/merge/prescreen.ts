/**
 * Deterministic merge candidate prescreen + admission/selection (10 §6.5, 17 §3.4.1/§3.4.6).
 *
 * Candidate discovery is explainable: each candidate carries the rule that accepted it and the
 * measured features. Ranking is a pure function of those features (score, then usage, then
 * pairKey) and the pool is capped (default 20) to bound optional AuxModel review. Admission is a
 * separate projection: managed / unprotected / protection-known skills only (fail closed, MG-23).
 */
import {
  buildCorpusIndex,
  buildPairFeatures,
  type CorpusIndex,
  type MergeSkillInput,
  type MergeSkillSignals,
  type PairFeatures,
} from './features.ts'
import type { MergeCandidate } from './types.ts'

export const DEFAULT_MAX_CANDIDATES = 20
export const MAX_CANDIDATES = 20

export type { MergeCandidate } from './types.ts'

export interface PrescreenOptions {
  maxCandidates?: number
}

export interface PrescreenResult {
  candidates: MergeCandidate[]
  evaluatedPairs: number
  maxCandidates: number
}

export type PairClassification =
  | { candidate: false; reasons: string[] }
  | { candidate: true; reasons: string[]; score: number }

/**
 * Classify one pair from its features. Rules (ordered, first match wins):
 *  - sibling-under-umbrella: two children of the same explicitly named umbrella are redundant noise
 *    (unless they are near-duplicates, which are still worth merging);
 *  - duplicate: near-identical description and body (rename/alias);
 *  - explicit-mention+content: one skill names the other and they share a reference or body content;
 *  - shared-ref+content: shared support reference with overlapping body and description;
 *  - shared-name-token+content: shared domain name token with overlapping content;
 *  - high-content-overlap: strong body and description overlap without a name/ref hint.
 */
export function classifyPair(f: PairFeatures): PairClassification {
  const nearDuplicate = f.descCosine >= 0.75 && f.bodyCosine >= 0.6
  if (f.siblingUnderUmbrella && !nearDuplicate) return { candidate: false, reasons: ['sibling-under-umbrella'] }
  if (nearDuplicate) {
    return { candidate: true, reasons: ['duplicate'], score: 0.9 + 0.5 * f.bodyCosine + 0.3 * f.descCosine }
  }
  const mentions = f.mentionsAB || f.mentionsBA
  if (mentions && (f.sharedRefs.length > 0 || f.bodyCosine >= 0.25)) {
    const both = f.mentionsAB && f.mentionsBA ? 0.05 : 0
    return { candidate: true, reasons: ['explicit-mention+content'], score: 0.75 + 0.35 * f.bodyCosine + 0.1 * Math.min(2, f.sharedRefs.length) + both }
  }
  if (f.sharedRefs.length > 0 && f.bodyCosine >= 0.18 && f.descCosine >= 0.08) {
    return { candidate: true, reasons: ['shared-ref+content'], score: 0.6 + 0.35 * f.bodyCosine + 0.15 * f.descCosine + 0.05 * Math.min(2, f.sharedRefs.length) }
  }
  if (f.nameOverlap.length > 0 && f.bodyCosine >= 0.2 && f.descCosine >= 0.15) {
    return { candidate: true, reasons: ['shared-name-token+content'], score: 0.45 + 0.4 * f.bodyCosine + 0.2 * f.descCosine + 0.05 * Math.min(2, f.nameOverlap.length) }
  }
  if (f.bodyCosine >= 0.42 && f.descCosine >= 0.22) {
    return { candidate: true, reasons: ['high-content-overlap'], score: 0.35 + 0.4 * f.bodyCosine + 0.2 * f.descCosine }
  }
  return { candidate: false, reasons: ['below-threshold'] }
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function toCandidate(f: PairFeatures, classified: { reasons: string[]; score: number }): MergeCandidate {
  const mentions = f.mentionsAB && f.mentionsBA ? 'both' : f.mentionsAB ? 'ab' : f.mentionsBA ? 'ba' : 'none'
  return {
    a: f.a,
    b: f.b,
    pairKey: f.pairKey,
    rowId: f.rowId,
    score: round4(classified.score),
    reasons: classified.reasons,
    features: {
      sharedRefs: f.sharedRefs,
      nameOverlap: f.nameOverlap,
      descCosine: f.descCosine,
      bodyCosine: f.bodyCosine,
      descJaccard: f.descJaccard,
      bodyJaccard: f.bodyJaccard,
      mentions,
      commonUmbrellas: f.commonUmbrellas,
      usage: f.usage,
    },
    source: 'prescreen',
  }
}

function byRank(x: MergeCandidate, y: MergeCandidate): number {
  if (y.score !== x.score) return y.score - x.score
  const ux = x.features.usage.a + x.features.usage.b
  const uy = y.features.usage.a + y.features.usage.b
  if (uy !== ux) return uy - ux
  return x.pairKey < y.pairKey ? -1 : x.pairKey > y.pairKey ? 1 : 0
}

function pairAll(index: CorpusIndex): PairFeatures[] {
  return buildPairFeatures(index)
}

function clampLimit(value: number | undefined): number {
  const raw = value === undefined || !Number.isFinite(value) ? DEFAULT_MAX_CANDIDATES : Math.floor(value)
  return Math.max(0, Math.min(MAX_CANDIDATES, raw))
}

/**
 * Discover merge candidates over a set of live skills. Archived skills do not participate; all
 * other skills do (admission happens separately in `selectCandidates`), so the golden evaluation
 * measures recall/precision of discovery itself.
 * @param skills - live skill snapshots.
 * @param opts - candidate cap (<= 20).
 * @returns ranked candidates (score desc, usage desc, pairKey asc) and the evaluated pair count.
 */
export function prescreenSkills(skills: readonly MergeSkillInput[], opts: PrescreenOptions = {}): PrescreenResult {
  const maxCandidates = clampLimit(opts.maxCandidates)
  const present = skills.filter((skill) => skill.signals?.archived !== true)
  const index = buildCorpusIndex(present)
  const pairs = pairAll(index)
  const candidates: MergeCandidate[] = []
  for (const pair of pairs) {
    const classified = classifyPair(pair)
    if (classified.candidate) candidates.push(toCandidate(pair, classified))
  }
  candidates.sort(byRank)
  return { candidates: candidates.slice(0, maxCandidates), evaluatedPairs: pairs.length, maxCandidates }
}

/* ------------------------------------------------------------------ */
/* Admission / selection (17 §3.4.6; MG-23)                           */
/* ------------------------------------------------------------------ */

export interface MergeAdmission {
  managed: boolean
  protectedBy: 'bundled' | 'hub-installed' | 'pinned' | null
  protectionUnknown: boolean
  archived?: boolean
}

export type AdmissionReason = 'not-managed' | 'protected' | 'protection-unknown' | 'archived' | 'unknown-skill'

export interface AdmissionDecision {
  eligible: boolean
  reason?: AdmissionReason
}

/** The one protection/admission projection used by scan admission, pair and selection. */
export function admissionDecision(admission: MergeAdmission | undefined): AdmissionDecision {
  if (admission === undefined) return { eligible: false, reason: 'unknown-skill' }
  if (admission.protectionUnknown) return { eligible: false, reason: 'protection-unknown' }
  if (admission.protectedBy !== null) return { eligible: false, reason: 'protected' }
  if (admission.archived === true) return { eligible: false, reason: 'archived' }
  if (!admission.managed) return { eligible: false, reason: 'not-managed' }
  return { eligible: true }
}

export function admissionOfSignals(signals: MergeSkillSignals | undefined): MergeAdmission {
  return {
    managed: signals?.managed !== false,
    protectedBy: signals?.protectedBy ?? null,
    protectionUnknown: signals?.protectionUnknown === true,
    archived: signals?.archived === true,
  }
}

/** Eligibility map over skill inputs (same protection projection for every entry). */
export function eligibilityOf(skills: readonly MergeSkillInput[]): Map<string, AdmissionDecision> {
  const out = new Map<string, AdmissionDecision>()
  for (const skill of skills) out.set(skill.name, admissionDecision(admissionOfSignals(skill.signals)))
  return out
}

export interface SelectionPair {
  pairKey: string
  a: string
  b: string
  reason?: string
}

/** The batch selection shape: candidates/skipped are filtered, reportOnly is untouched. */
export interface SelectionInput {
  candidates: readonly MergeCandidate[]
  skipped: readonly SelectionPair[]
  reportOnly: readonly unknown[]
}

/**
 * Filter candidates and skipped pairs through one eligibility predicate (old `filterSelection`
 * semantics + protectionUnknown fail-closed); reportOnly rows are never rewritten.
 */
export function filterSelection<T extends SelectionInput>(selection: T, isEligible: (name: string) => boolean): T {
  const keep = (item: { a: string; b: string }): boolean => isEligible(item.a) && isEligible(item.b)
  return { ...selection, candidates: selection.candidates.filter(keep), skipped: selection.skipped.filter(keep) }
}

export interface CandidateSelection {
  selected: MergeCandidate[]
  excluded: Array<{ pairKey: string; a: string; b: string; reason: AdmissionReason }>
}

/** Split discovered candidates into scan-admitted rows and typed exclusions (reason attached). */
export function selectCandidates(
  candidates: readonly MergeCandidate[],
  decisionFor: (name: string) => AdmissionDecision,
): CandidateSelection {
  const selected: MergeCandidate[] = []
  const excluded: CandidateSelection['excluded'] = []
  for (const candidate of candidates) {
    const da = decisionFor(candidate.a)
    const db = decisionFor(candidate.b)
    if (da.eligible && db.eligible) {
      selected.push(candidate)
      continue
    }
    const reason = !da.eligible ? (da.reason ?? 'not-managed') : (db.reason ?? 'not-managed')
    excluded.push({ pairKey: candidate.pairKey, a: candidate.a, b: candidate.b, reason })
  }
  return { selected, excluded }
}
