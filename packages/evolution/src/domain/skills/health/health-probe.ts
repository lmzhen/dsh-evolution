/**
 * `maintenance_probe` detail computation (28 §6.6B; old `maintenance/src/probe.ts`).
 *
 * Pure functions over the same snapshots the facts block uses, calling the SAME
 * calculators (`duplicateHeadings` / `overlongLines` / `pointerFacts` /
 * `citationHealth` / `retirementReport` / `narrowNameMatches`), so a probe answer
 * can never disagree with the facts block. No IO, no writes, no fabricated
 * verdict: an unreadable skill, an unknown support listing, a partial scan or an
 * unknown signal yields an explicit unknown/not-scanned detail.
 */
import { graphemeCount, measureUnit, truncateGraphemes } from '../../text-metrics.ts'
import {
  DESCRIPTION_PREVIEW_GRAPHEMES,
  PROBE_SIGNALS,
  type DriftSkillSnapshot,
  type ProbeResult,
} from './health-model.ts'
import {
  citationHealth,
  duplicateHeadings,
  narrowNameMatches,
  overlongLines,
  pointerFacts,
  retirementReport,
} from './health-signals.ts'
import { computeDedupGroups, computePrefixClusters } from './health-similarity.ts'
import { HEALTH_STAMP_RE, MIN_STAMP_BODY_CHARS } from '../../../diagnosis/skill-measure.ts'

/** Optional budget override so truncation handling is testable without a 700-skill library. */
export interface ProbeOptions {
  maxPairComparisons?: number | undefined
  softBodyTokens?: number | undefined
}

function result(signal: string, detail: string[], target?: string): ProbeResult {
  return target ? { signal, target, detail } : { signal, detail }
}

const UNREADABLE = 'SKILL.md could not be read'

function probeDedup(snapshots: readonly DriftSkillSnapshot[], opts: ProbeOptions): string[] {
  const readable = snapshots.filter((snapshot): snapshot is DriftSkillSnapshot & { body: string } => snapshot.body !== null)
  const dedup = computeDedupGroups({
    contents: new Map(readable.map((snapshot) => [snapshot.name, snapshot.body])),
    ...(opts.maxPairComparisons === undefined ? {} : { maxPairComparisons: opts.maxPairComparisons }),
  })
  const details = dedup.groups.map((group) => group.join(' ~ '))
  // PLAN-R2 P2-8: surface budget truncation so a capped sweep is never read as a complete one.
  if (dedup.truncated) details.push('note: dedup scan truncated at the pair-comparison budget; groups may be incomplete')
  const unreadable = snapshots.length - readable.length
  if (unreadable > 0) details.push(`note: ${unreadable} unreadable skill(s) not compared; groups may be incomplete`)
  // An empty list must never render as an empty tool result (indistinguishable from a failure).
  if (details.length === 0) details.push('no duplicate groups in library')
  return details
}

function probePrefix(snapshots: readonly DriftSkillSnapshot[]): string[] {
  return computePrefixClusters(snapshots.map((snapshot) => snapshot.name)).map((cluster) => `${cluster.key}: ${cluster.members.join(', ')}`)
}

function probeUsage(snapshots: readonly DriftSkillSnapshot[]): string[] {
  // Same source as the facts block: all snapshots carrying a definite value decide
  // observed/unobserved; a missing value (no usage evidence) is unknown (E-36).
  const allProvided = snapshots.length > 0 && snapshots.every((snapshot) => snapshot.usageObserved !== null && snapshot.usageObserved !== undefined)
  if (!allProvided) return ['usage_observed=unknown']
  const observed = snapshots.every((snapshot) => snapshot.usageObserved === true)
  return [`usage_observed=${observed ? 'observed' : 'unobserved'}`]
}

function probeStamp(snapshot: DriftSkillSnapshot): string[] {
  const body = snapshot.body
  if (body === null) return [`stamp_density=unknown (${UNREADABLE})`]
  // Same gate and unit as the facts block (MIN_STAMP_BODY_CHARS, code points; old
  // probe/facts disagreed on astral bodies) — a short body with a few dates/shas
  // is ordinary documentation, not log-like content (E-36/E-36a).
  const codePoints = measureUnit(body, 'codePoints')
  if (codePoints < MIN_STAMP_BODY_CHARS) {
    return ['stamp_density=below-min-body', `body=${codePoints} chars below MIN_STAMP_BODY_CHARS=${MIN_STAMP_BODY_CHARS}`]
  }
  const kb = Math.max(1, codePoints / 1024)
  const stamps = body.match(HEALTH_STAMP_RE) ?? []
  const density = stamps.length / kb
  return [
    `stamp_density=${density.toFixed(2)}/KB (${stamps.length} stamps / ${Math.round(kb)}KB)`,
    ...stamps.slice(0, 10).map((stamp) => `stamp: ${stamp}`),
  ]
}

function probePointer(snapshot: DriftSkillSnapshot): string[] {
  if (snapshot.body === null) return [`pointer_missing=unknown (${UNREADABLE})`]
  const supportFiles = snapshot.supportFiles ?? null
  if (supportFiles === null) return ['pointer_missing=unknown (support files not enumerated)']
  const facts = pointerFacts(snapshot, supportFiles)
  const lines = facts.missing.map((path) => `no body reference: ${path}`)
  if (facts.partial) {
    if (facts.missing.length === 0) return ['pointer_missing=unknown (support scan incomplete; no missing pointers found so far)', 'support scan incomplete — completeness not proven']
    return [
      `pointer_missing=unknown (support scan incomplete; unpointed=${facts.missing.length} so far)`,
      ...lines,
      'support contents partially unreadable — a missing pointer is not proven',
    ]
  }
  return lines
}

function probeCitation(snapshot: DriftSkillSnapshot): string[] {
  if (snapshot.body === null) return ['not-scanned (SKILL.md unreadable)']
  const health = citationHealth(snapshot)
  if (!health.scanned) return ['not-scanned (support files not enumerated)']
  if (health.truncated) return [`scan truncated at ${health.cited} refs`]
  if (health.incomplete) return [`partial support scan (dangling=${health.dangling.length} so far)`]
  if (health.dangling.length > 0) return health.dangling.map((entry) => `dangling ${entry.file}:${entry.target}:${entry.line}`)
  return [`dangling=0 of ${health.cited} (foreign=${health.foreign}${health.unverified.length === 0 ? '' : `, unverified=${health.unverified.length}: ${health.unverified.slice(0, 3).map((entry) => `${entry.file}:${entry.target}`).join(', ')}`})`]
}

function probeDemand(snapshot: DriftSkillSnapshot): string[] {
  const supportFiles = snapshot.supportFiles ?? null
  // A known-empty listing has no demand to enumerate; an unknown listing cannot be read as empty (CS-06/10).
  if (supportFiles === null) return ['not-enumerated (support files unknown)']
  if (supportFiles.length === 0) return ['support-files=empty (enumerated)']
  if (snapshot.usageObserved !== true) return ['window-closed (no observed reads yet)']
  const demand = snapshot.demand ?? {}
  const cold = supportFiles.filter((path) => (demand[path] ?? 0) === 0)
  const retire = retirementReport(snapshot, supportFiles)
  const coldLines = cold.length === 0 ? [`cold=0 of ${supportFiles.length}`] : cold.map((path) => `never read: ${path}`)
  const retireLines = retire.candidates.length === 0
    ? [`retire: ${retire.status}`]
    : retire.candidates.map((candidate) => `retire candidate: ${candidate.path} (idle ${candidate.idleDays}d)`)
  return [...coldLines, ...retireLines]
}

function probeDescription(snapshot: DriftSkillSnapshot): string[] {
  if (snapshot.body === null) return [`description=unknown (${UNREADABLE})`]
  const description = snapshot.description
  if (description === undefined) return ['description=missing']
  // The description text is the only way to exercise triage on an unreadable skill;
  // truncate at 160 graphemes with an explicit marker.
  const length = graphemeCount(description)
  const text = length > DESCRIPTION_PREVIEW_GRAPHEMES
    ? `${truncateGraphemes(description, DESCRIPTION_PREVIEW_GRAPHEMES, '')}…(truncated: ${length} total)`
    : description
  return [`description=${length} chars`, `desc-text: ${text}`]
}

function probeQuality(snapshot: DriftSkillSnapshot): string[] {
  const quality = snapshot.quality
  return [quality === null || quality === undefined ? 'quality=unknown' : `quality=${quality.toFixed(2)}`]
}

function probeSkillSignal(signal: string, snapshot: DriftSkillSnapshot, opts: ProbeOptions = {}): string[] {
  const body = snapshot.body
  switch (signal) {
    case 'stamp_density': return probeStamp(snapshot)
    case 'body_size': return body === null ? [`body=unknown (${UNREADABLE})`] : [`body=${body.length} chars`, ...(opts.softBodyTokens === undefined ? [] : [`soft_tokens_limit=${opts.softBodyTokens} tokens`])]
    case 'dup_heading': {
      if (body === null) return [`dup_heading=unknown (${UNREADABLE})`]
      const dupes = duplicateHeadings(body); return dupes.length === 0 ? ['dup_heading=none'] : dupes.map((dupe) => `${dupe.heading} x${dupe.count}`)
    }
    case 'overlong_line': {
      if (body === null) return [`overlong_line=unknown (${UNREADABLE})`]
      const lines = overlongLines(body); return lines.length === 0 ? ['overlong_line=none'] : lines.map((line) => `line ${line.lineNo}: ${line.chars} chars`)
    }
    case 'pointer_missing': return probePointer(snapshot)
    case 'citation_resolution': return probeCitation(snapshot)
    case 'demand': return probeDemand(snapshot)
    case 'narrow_name': {
      const shapes = narrowNameMatches(snapshot.name); return shapes.length === 0 ? ['narrow_name=none'] : shapes.map((shape) => `narrow shape: ${shape}`)
    }
    case 'description_chars': return probeDescription(snapshot)
    case 'quality_low': return probeQuality(snapshot)
    default: return [`unsupported skill-level signal "${signal}"`]
  }
}

/**
 * Compute probe details for one query. Skill-level signals require `target`;
 * library-level signals ignore it. Unknown signals yield an explicit
 * `unknown-signal` detail (never a fabricated verdict); a target not present in
 * the snapshot yields `skill '<x>' not found in snapshot`; an unreadable target
 * yields an explicit unknown/not-scanned detail for body-dependent signals.
 * @param signal - one of the 13 PROBE_SIGNALS (any other string is reported as unknown).
 * @param target - skill name for skill-level signals; ignored by library-level ones.
 * @param snapshots - the service snapshot (or snapshots built by a pure caller).
 * @param opts - optional dedup budget override.
 * @returns `{signal, target?, detail}` with the old detail structure.
 */
export function computeProbe(
  signal: string,
  target: string | undefined,
  snapshots: readonly DriftSkillSnapshot[],
  opts: ProbeOptions = {},
): ProbeResult {
  if (!(PROBE_SIGNALS as readonly string[]).includes(signal)) {
    return result(signal, [`unknown-signal '${signal}' (allowed: ${PROBE_SIGNALS.join(', ')})`], target)
  }
  if (signal === 'dedup_group') return result(signal, probeDedup(snapshots, opts))
  if (signal === 'prefix_cluster') return result(signal, probePrefix(snapshots))
  if (signal === 'usage_observed') return result(signal, probeUsage(snapshots))
  if (!target) return result(signal, ['skill-level signal requires a target skill name'])
  const snapshot = snapshots.find((candidate) => candidate.name === target)
  if (snapshot === undefined) return result(signal, [`skill '${target}' not found in snapshot`], target)
  return result(signal, probeSkillSignal(signal, snapshot, opts), target)
}
