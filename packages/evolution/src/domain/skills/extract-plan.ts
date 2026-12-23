/**
 * Pure extract plan: selected closure, re-homing rewrite, external support,
 * target-support CAS baselines (28 §3.3; CS-02/03/04/11 fixes; old `extract-plan.ts`).
 *
 * No IO: source/target bodies and support lists are supplied by the caller.
 * `movedText` is the FINAL rewritten text (LF), and `bytes`/`sha256` are computed
 * from that terminal text (CS-04). External support is scanned only inside the
 * selected parts (CS-02); target support baselines are recorded as
 * `targetSupportAnchors` and checked at apply time (CS-11) — the legacy `anchors`
 * field name is not emitted.
 */
import { sha256Hex } from '../../shared/content.ts'
import { h2Sections } from '../../shared/references.ts'
import { scanExternalRefs } from './reference-index.ts'
import { scanSupportRefs } from '../../diagnosis/reference-citations.ts'
import { applyReferenceRewrite } from './reference-rewrite.ts'
import { planReferenceRewrite, planRehoming, type ReferenceMove } from '../../diagnosis/reference-citations.ts'
import { selectSections, type SectionSelectionRequest } from '../../shared/references.ts'
import { readSkillDoc, renderSkillDoc, withBody } from './skill-doc.ts'
import { utf8ByteLength } from '../text-metrics.ts'

const LF = '\n'

/** Semantic outcome carried by a plan; the agent decides it, this module records it. */
export type ExtractOutcome = 'extract' | 'mixed'

export type ExtractPartRequest = SectionSelectionRequest

export interface ExtractPart {
  heading: string
  anchor: { heading: string; start?: string | undefined; end?: string | undefined }
  sourceText: string
  movedText: string
  bytes: number
  sha256: string
}

export interface SupportClosure {
  exclusive: Array<{ from: string; to: string }>
  shared: Array<{ from: string; to: string; provenance: string }>
  unresolved: string[]
  dangling: string[]
}

/** Plan-time target support baseline for one destination path (CS-11). */
export interface TargetSupportAnchor {
  /** Source-side ref this destination came from (support path or external ref). */
  from: string
  /** Target skill-relative destination path. */
  to: string
  /** Hash of the target file at plan time, or null when the file was absent. */
  expectedHash: string | null
}

/** Plan-time full-document hashes (CAS anchors); a null component was not supplied to the pure plan. */
export interface ExtractDocumentAnchors {
  sourceMdSha256: string | null
  targetMdSha256: string | null
}

/** The stable plan shape a preview/approval serializes. */
export interface ExtractPlanDraft {
  source: string
  target: { name: string; exists: boolean }
  outcome: ExtractOutcome
  parts: ExtractPart[]
  residual: string
  pointer: string
  support: SupportClosure
  warnings: string[]
  targetSupportAnchors: TargetSupportAnchor[]
  documentAnchors: ExtractDocumentAnchors
}

export interface PlanExtractInput {
  /** Source body after the frontmatter block, LF view (raw `SkillDoc.body`: leading blank lines/trailing newline kept). */
  body: string
  sourceName: string
  targetName: string
  targetExists: boolean
  outcome: ExtractOutcome
  requests: readonly ExtractPartRequest[]
  /** Source support files (file-only listing), or null when the listing is unknown (fail-closed). */
  sourceFiles: readonly string[] | null
  /** Target support files (file-only listing), or null when the listing is unknown (fail-closed). */
  targetFiles: readonly string[] | null
  /** Plan-time target support bytes keyed by target-relative path (null = known absent); needed for a non-null baseline. */
  targetSupport?: Readonly<Record<string, string | null>> | undefined
  /** Plan-time full source/target documents, for document anchors. */
  sourceMd?: string | undefined
  targetMd?: string | undefined
}

export type ExtractPlanResult =
  | { ok: true; plan: ExtractPlanDraft }
  | { ok: false; code: string; message: string }

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

interface SupportComputation {
  support: SupportClosure
  warnings: string[]
  anchors: TargetSupportAnchor[]
}

/** Plan-time expected hash for one target destination; an existing listing entry without content is fail-closed. */
function targetBaselineHash(
  to: string,
  targetFiles: readonly string[],
  targetSupport: Readonly<Record<string, string | null>> | undefined,
): { ok: true; hash: string | null } | { ok: false } {
  if (targetSupport !== undefined && Object.prototype.hasOwnProperty.call(targetSupport, to)) {
    const value = targetSupport[to]
    return { ok: true, hash: value === undefined || value === null ? null : sha256Hex(value) }
  }
  if (targetFiles.includes(to)) return { ok: false }
  return { ok: true, hash: null }
}

/** Rewrite one part's selected text: re-home edits first, then external refs; returns the final text. */
function rewritePart(
  sourceText: string,
  sourceFiles: readonly string[],
  moves: readonly ReferenceMove[],
  targetFilesWithMoves: readonly string[],
  warnings: string[],
): string {
  const partRefs = scanSupportRefs(sourceText)
  const partMoves = moves.filter((move) => partRefs.includes(move.from))
  const rewrite = planReferenceRewrite({ content: sourceText, files: sourceFiles, moves: partMoves, targetFiles: targetFilesWithMoves })
  warnings.push(...rewrite.unresolved.map((ref) => 'support-unresolved: ' + ref))
  warnings.push(...rewrite.residualDangling.map((ref) => 'support-dangling: ' + ref))
  let text = applyReferenceRewrite(sourceText, rewrite.edits)
  return text
}

interface ExtractPartsBuild {
  parts: ExtractPart[]
  residual: string
  pointer: string
}

/** Select parts, build the parent residual with its pointer line, and enforce the parent checks. */
function buildExtractParts(
  body: string,
  input: PlanExtractInput,
): { ok: true; built: ExtractPartsBuild } | { ok: false; code: string; message: string } {
  const selection = selectSections(body, input.requests)
  if (!selection.ok) return { ok: false, code: selection.code, message: selection.message }
  if (selection.sections.length === 0) return { ok: false, code: 'part-empty', message: 'at least one part is required' }
  const pointer = 'This capability now lives in ' + input.targetName + '; project-specific facts stay here.'
  const parts: ExtractPart[] = selection.sections.map((section) => ({
    heading: section.heading,
    anchor: {
      heading: section.heading,
      ...(section.anchorStart === undefined ? {} : { start: section.anchorStart }),
      ...(section.anchorEnd === undefined ? {} : { end: section.anchorEnd }),
    },
    sourceText: section.text,
    movedText: section.text,
    bytes: 0,
    sha256: '',
  }))
  const ordered = [...selection.sections].sort((a, b) => a.start - b.start)
  const first = ordered[0]
  if (first === undefined) return { ok: false, code: 'part-empty', message: 'at least one part is required' }
  const byStart = new Map(ordered.map((section) => [section.start, section]))
  const lines = body.split(LF)
  const rebuilt: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const section = byStart.get(index)
    if (section !== undefined) {
      if (index === first.start) rebuilt.push(pointer)
      index = section.end - 1
    } else {
      rebuilt.push(lines[index] ?? '')
    }
  }
  const residual = rebuilt.join(LF)
  if (residual.trim().length === 0) return { ok: false, code: 'parent-empty', message: 'parent residual is empty' }
  const substantive = residual.split(LF).filter((line) => line.trim() !== '' && line !== pointer && !line.trimStart().startsWith('#'))
  if (substantive.length === 0) return { ok: false, code: 'parent-hollow-heading', message: 'parent residual has no substantive content' }
  return { ok: true, built: { parts, residual, pointer } }
}

/**
 * Compute the support closure, rewrite every selected part to its final terminal
 * text, and record target-support baselines. Returns a stable refusal code on any
 * unresolved/dangling/unsafe/collision condition.
 */
function computeSupport(
  parts: ExtractPart[],
  residual: string,
  input: PlanExtractInput,
  sourceFiles: readonly string[],
  targetFiles: readonly string[],
): { ok: true; result: SupportComputation } | { ok: false; code: string; message: string } {
  const selectedText = parts.map((part) => part.sourceText).join(LF + LF)
  const selectedRefs = unique(scanSupportRefs(selectedText))
  const residualRefs = new Set(scanSupportRefs(residual))
  const unresolved = selectedRefs.filter((ref) => !sourceFiles.includes(ref))
  if (unresolved.length > 0) return { ok: false, code: 'support-unresolved', message: 'support-unresolved: ' + unresolved.join(', ') }
  const candidates = selectedRefs.filter((ref) => sourceFiles.includes(ref))
  const rehome = planRehoming(candidates, targetFiles, input.sourceName)
  if (rehome.unsafe.length > 0) return { ok: false, code: 'rehome-target-unsafe', message: 'rehome-target-unsafe: ' + rehome.unsafe.join(', ') }
  const moves = rehome.moves
  const byFrom = new Map(moves.map((move) => [move.from, move.to]))
  const exclusive: Array<{ from: string; to: string }> = []
  const shared: Array<{ from: string; to: string; provenance: string }> = []
  for (const from of candidates) {
    const to = byFrom.get(from)
    if (to === undefined) continue
    if (residualRefs.has(from)) shared.push({ from, to, provenance: input.sourceName + ':' + from })
    else exclusive.push({ from, to })
  }
  const targetFilesWithMoves = unique([...targetFiles, ...moves.map((move) => move.to)])
  const external = unique(scanExternalRefs(selectedText))
  const warnings: string[] = []
  if (external.length > 0) warnings.push('external-support-not-copied: ' + external.join(', '))
  for (const part of parts) {
    part.movedText = rewritePart(part.sourceText, sourceFiles, moves, targetFilesWithMoves, warnings)
    part.bytes = utf8ByteLength(part.movedText)
    part.sha256 = sha256Hex(part.movedText)
  }
  const exclusiveSet = new Set(exclusive.map((entry) => entry.from))
  const parentExclusive = scanSupportRefs(residual).filter((ref) => exclusiveSet.has(ref))
  if (parentExclusive.length > 0) return { ok: false, code: 'support-exclusive-referenced-by-parent', message: 'support-exclusive-referenced-by-parent: ' + parentExclusive.join(', ') }
  const dangling = unique(warnings.filter((item) => item.startsWith('support-dangling: ')).map((item) => item.slice('support-dangling: '.length)))
  const anchors: TargetSupportAnchor[] = []
  for (const entry of [...exclusive, ...shared]) {
    const baseline = targetBaselineHash(entry.to, targetFiles, input.targetSupport)
    if (!baseline.ok) return { ok: false, code: 'support-anchor-unknown', message: 'support-anchor-unknown: ' + entry.to }
    anchors.push({ from: entry.from, to: entry.to, expectedHash: baseline.hash })
  }
  return {
    ok: true,
    result: {
      support: {
        exclusive,
        shared,
        unresolved: warnings.filter((item) => item.startsWith('support-unresolved: ')),
        dangling,
      },
      warnings,
      anchors,
    },
  }
}

/**
 * Build a pure extract plan. No IO, no writes: selection, residual, support
 * closure, rewrite and baselines are computed from the supplied bodies/file lists.
 * @param input - source body, target identity, support lists and plan-time baselines.
 * @returns a plan, or a refusal with a stable code.
 */
export function planExtract(input: PlanExtractInput): ExtractPlanResult {
  if (!input.targetExists) return { ok: false, code: 'target-missing', message: 'covered owner target does not exist' }
  const body = input.body.replace(/\r\n/g, LF)
  const built = buildExtractParts(body, input)
  if (!built.ok) return { ok: false, code: built.code, message: built.message }
  const { parts, residual, pointer } = built.built
  const documentAnchors: ExtractDocumentAnchors = {
    sourceMdSha256: input.sourceMd === undefined ? null : sha256Hex(input.sourceMd),
    targetMdSha256: input.targetMd === undefined ? null : sha256Hex(input.targetMd),
  }
  const draft = (support: SupportClosure, warnings: string[], anchors: TargetSupportAnchor[]): ExtractPlanDraft => ({
    source: input.sourceName,
    target: { name: input.targetName, exists: input.targetExists },
    outcome: input.outcome,
    parts,
    residual,
    pointer,
    support,
    warnings,
    targetSupportAnchors: anchors,
    documentAnchors,
  })
  if (input.sourceFiles === null || input.targetFiles === null) {
    return { ok: false, code: 'support-unknown', message: 'support-file listing is unknown; refusing to plan on an uncertain closure' }
  }
  const computed = computeSupport(parts, residual, input, input.sourceFiles, input.targetFiles)
  if (!computed.ok) return { ok: false, code: computed.code, message: computed.message }
  if (computed.result.support.dangling.length > 0) {
    return { ok: false, code: 'support-dangling', message: 'support-dangling: ' + computed.result.support.dangling.join(', ') }
  }
  return { ok: true, plan: draft(computed.result.support, unique(computed.result.warnings), computed.result.anchors) }
}

export interface ExtractProjection {
  sourceAfter: string
  targetAfter: string
}

export type ExtractProjectionResult =
  | { ok: true; projection: ExtractProjection }
  | { ok: false; code: 'source-frontmatter' | 'target-frontmatter' | 'target-heading'; message: string }

/**
 * Project one plan onto the current source/target SKILL.md bytes through the
 * codec (CS-01: BOM repaired, source `nl` kept; target `nl` kept). Preview and the
 * write adapter both call it so they cannot advertise different bytes.
 * @param plan - plan from `planExtract`.
 * @param sourceMd - current source SKILL.md.
 * @param targetMd - current target SKILL.md.
 * @returns both next documents, or the refusal that makes projection impossible.
 */
export function projectExtractBodies(plan: ExtractPlanDraft, sourceMd: string, targetMd: string): ExtractProjectionResult {
  const sourceDoc = readSkillDoc(sourceMd)
  if (sourceDoc === null) return { ok: false, code: 'source-frontmatter', message: 'source has no valid frontmatter' }
  const targetDoc = readSkillDoc(targetMd)
  if (targetDoc === null) return { ok: false, code: 'target-frontmatter', message: 'target has no valid frontmatter' }
  const targetTitles = new Set(h2Sections(targetDoc.body).map((section) => section.title))
  for (const part of plan.parts) {
    if (targetTitles.has(part.heading)) return { ok: false, code: 'target-heading', message: `target already has a "## ${part.heading}" section` }
  }
  const additions = plan.parts.map((part) => part.movedText).join(LF + LF)
  const targetBody = targetDoc.body.trimEnd() + LF + LF + additions + LF
  return {
    ok: true,
    projection: {
      sourceAfter: renderSkillDoc(withBody(sourceDoc, plan.residual)),
      targetAfter: renderSkillDoc(withBody(targetDoc, targetBody)),
    },
  }
}

export interface ExtractApplyInput {
  plan: ExtractPlanDraft
  sourceMd: string
  targetMd: string
  /** Current target support text/hash keyed by target-relative path; missing/null = absent. */
  targetSupportNow: Readonly<Record<string, string | null>>
}

export type ExtractApplyResult =
  | { ok: true; sourceAfter: string; targetAfter: string }
  | { ok: false; code: 'STALE' | 'SUPPORT_CHANGED' | 'source-frontmatter' | 'target-frontmatter' | 'target-heading'; reason: string; message: string; params: Record<string, unknown> }

/**
 * Pure plan-apply gate: re-check document anchors and target-support baselines
 * against the CURRENT observed state, then project (28 §3.3 CS-11). A destination
 * that appeared or changed after plan time refuses with `SUPPORT_CHANGED`
 * (`reason: 'support-changed'`) and NOTHING is projected — the write service maps
 * this to a `STALE{reason:'support-changed'}` so the intruder is never overwritten
 * and the target body is never appended to.
 * @param input - plan, current docs and current target-support state.
 * @returns the projected documents or the typed refusal.
 */
export function applyExtractPlan(input: ExtractApplyInput): ExtractApplyResult {
  const { plan } = input
  if (plan.documentAnchors.sourceMdSha256 !== null && sha256Hex(input.sourceMd) !== plan.documentAnchors.sourceMdSha256) {
    return { ok: false, code: 'STALE', reason: 'source-changed', message: 'source SKILL.md changed after the plan was computed', params: { anchor: 'sourceMdSha256' } }
  }
  if (plan.documentAnchors.targetMdSha256 !== null && sha256Hex(input.targetMd) !== plan.documentAnchors.targetMdSha256) {
    return { ok: false, code: 'STALE', reason: 'target-changed', message: 'target SKILL.md changed after the plan was computed', params: { anchor: 'targetMdSha256' } }
  }
  for (const anchor of plan.targetSupportAnchors) {
    const observed = input.targetSupportNow[anchor.to]
    const actual = observed === undefined || observed === null ? null : sha256Hex(observed)
    if (actual !== anchor.expectedHash) {
      return {
        ok: false,
        code: 'SUPPORT_CHANGED',
        reason: 'support-changed',
        message: `target support changed after the plan was computed: ${anchor.to}`,
        params: { path: anchor.to, from: anchor.from, expected: anchor.expectedHash, actual },
      }
    }
  }
  const projected = projectExtractBodies(plan, input.sourceMd, input.targetMd)
  if (!projected.ok) return { ok: false, code: projected.code, reason: projected.code, message: projected.message, params: {} }
  return { ok: true, sourceAfter: projected.projection.sourceAfter, targetAfter: projected.projection.targetAfter }
}
