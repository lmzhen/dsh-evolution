import { join } from 'node:path'
import type { EvolutionIoLike } from './io.ts'
import { isPresent, isUnknown, probeList, probeText } from './probe.ts'
import type { ProposalView } from './proposal-view.ts'
import { evolutionHome } from './state-store.ts'
import { isRecord } from './guards.ts'

/** Directory for the one proposal lane; reports are retention-swept with the other run reports. */
export function proposalReportDir(): string {
  return join(evolutionHome(), 'reports')
}

/** Stable report filename for one proposal; the id may carry path separators. */
export function proposalReportName(proposal: ProposalView): string {
  return 'extract-proposal-' + encodeURIComponent(proposal.id) + '.json'
}

/**
 * Persist one proposal as a report. Best-effort: a failed write never blocks the extract.
 * @param io - evolution IO seam.
 * @param proposal - proposal to persist.
 * @param dir - reports directory (tests pass a temp dir).
 * @returns the written path.
 */
export async function writeProposalReport(io: EvolutionIoLike, proposal: ProposalView, dir = proposalReportDir()): Promise<string> {
  const path = join(dir, proposalReportName(proposal))
  await io.writeText(path, JSON.stringify(proposal))
  return path
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isOptionalString = (value: unknown): boolean => value === undefined || isString(value)

function isAnchor(value: unknown): boolean {
  if (!isRecord(value) || !isString(value.heading)) return false
  return isOptionalString(value.start) && isOptionalString(value.end)
}

function isPart(value: unknown): boolean {
  return isRecord(value) && isString(value.heading) && isAnchor(value.anchor) && isString(value.reason)
}

function isOwner(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value.mode !== 'covered' && value.mode !== 'owner-gap') return false
  if (typeof value.triggerCovers !== 'boolean' || typeof value.outcomeCovers !== 'boolean' || !isString(value.reason)) return false
  if (!isOptionalString(value.name) || !isOptionalString(value.neededOwner)) return false
  // Apply needs a concrete target whenever the proposal claims coverage.
  return value.mode !== 'covered' || isString(value.name)
}

const isEdge = (value: unknown, keys: readonly string[]): boolean =>
  isRecord(value) && keys.every((key) => isString(value[key]))

function isSupport(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (!Array.isArray(value.exclusive) || !value.exclusive.every((entry) => isEdge(entry, ['from', 'to']))) return false
  if (!Array.isArray(value.shared) || !value.shared.every((entry) => isEdge(entry, ['from', 'to', 'provenance']))) return false
  if (!Array.isArray(value.external) || !value.external.every((entry) => isEdge(entry, ['from', 'to', 'provenance', 'originalPath']))) return false
  return Array.isArray(value.unresolved) && value.unresolved.every(isString)
    && Array.isArray(value.dangling) && value.dangling.every(isString)
}

function isProvenance(value: unknown): boolean {
  return isRecord(value) && value.promptVersion === 'v1' && isString(value.runId) && typeof value.at === 'number'
    && Number.isFinite(value.at) && isOptionalString(value.promptHash) && isOptionalString(value.model)
}

function isProposal(value: unknown): value is ProposalView {
  if (!isRecord(value)) return false
  if (value.version !== 1 || !isString(value.id) || !isString(value.source)) return false
  if (value.outcome !== 'keep' && value.outcome !== 'extract' && value.outcome !== 'mixed' && value.outcome !== 'owner-gap') return false
  if (!Array.isArray(value.parts) || !value.parts.every(isPart)) return false
  if (!isOwner(value.owner)) return false
  if (value.support !== undefined && !isSupport(value.support)) return false
  if (value.residual !== undefined && !isString(value.residual)) return false
  if (!Array.isArray(value.warnings) || !value.warnings.every(isString)) return false
  if (!isProvenance(value.provenance)) return false
  return value.status === 'proposed' || value.status === 'previewed' || value.status === 'stale' || value.status === 'dismissed'
}

/**
 * Read the newest proposals. Missing/unreadable reports are skipped, never guessed.
 * @param io - evolution IO seam.
 * @param dir - reports directory.
 * @param limit - newest rows to return.
 * @returns valid proposals, newest filename first.
 */
export async function readProposalReport(io: EvolutionIoLike, id: string, dir = proposalReportDir()): Promise<ProposalView | null> {
  const raw = await probeText(io, join(dir, proposalReportName({ id } as ProposalView)))
  if (!isPresent(raw)) return null
  try {
    const parsed: unknown = JSON.parse(raw.value)
    return isProposal(parsed) ? parsed : null
  } catch { return null }
}

export async function readProposalReports(io: EvolutionIoLike, dir = proposalReportDir(), limit = 10): Promise<ProposalView[]> {
  const listed = await probeList(io, dir)
  if (isUnknown(listed) || !isPresent(listed)) return []
  const names = listed.value.filter(name => name.startsWith('extract-proposal-') && name.endsWith('.json'))
  // Read BEFORE slicing: a corrupt report must not occupy one of the `limit`
  // slots, and "newest" is the proposal's own `provenance.at`, not its
  // URI-encoded filename.
  const proposals: ProposalView[] = []
  for (const name of names) {
    const raw = await probeText(io, join(dir, name))
    if (!isPresent(raw)) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.value)
    } catch {
      continue
    }
    if (isProposal(parsed)) proposals.push(parsed)
  }
  proposals.sort((a, b) => b.provenance.at - a.provenance.at)
  return proposals.slice(0, limit)
}
