/**
 * Derive one version's user-facing source label and internal raw group key from
 * persisted edit-round provenance. Pure leaf: only shared contract types.
 */
import type { EditRoundAppliedVia, EditRoundSource, StoredEditRound, VersionSourceLabel } from '../shared/contract.ts'

const SOURCES: readonly EditRoundSource[] = ['agent-turn', 'subagent', 'review-aux', 'curator', 'merge']
const VIA: readonly EditRoundAppliedVia[] = ['approval', 'restage', 'extract']

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/** Validate persisted provenance; invalid shapes are ignored, never guessed. */
export function storedEditRound(raw: unknown): StoredEditRound | undefined {
  const r = recordOf(raw)
  if (r === null || typeof r.source !== 'string' || !(SOURCES as readonly string[]).includes(r.source)) return undefined
  const source = r.source as EditRoundSource
  if (r.kind === 'turn') {
    if (source !== 'agent-turn' && source !== 'subagent') return undefined
    if (typeof r.sessionId !== 'string' || r.sessionId === '' || typeof r.turn !== 'number' || !Number.isInteger(r.turn) || r.turn < 0) return undefined
    if (r.runId !== undefined) return undefined
    const out: StoredEditRound = { kind: 'turn', source, sessionId: r.sessionId, turn: r.turn }
    if (r.prompt === true) out.prompt = true
    if (r.notice === true) out.notice = true
    if (r.userMessage === true) out.userMessage = true
    if (typeof r.appliedVia === 'string' && (VIA as readonly string[]).includes(r.appliedVia)) out.appliedVia = r.appliedVia as EditRoundAppliedVia
    return out
  }
  if (r.kind === 'run') {
    if (source !== 'review-aux' && source !== 'curator' && source !== 'merge') return undefined
    if (r.sessionId !== undefined || r.turn !== undefined || r.prompt !== undefined || r.notice !== undefined || r.userMessage !== undefined || r.runId !== undefined) return undefined
    const out: StoredEditRound = { kind: 'run', source }
    if (typeof r.appliedVia === 'string' && (VIA as readonly string[]).includes(r.appliedVia)) out.appliedVia = r.appliedVia as EditRoundAppliedVia
    return out
  }
  return undefined
}

export interface ProvenanceInput {
  action: string
  editRound?: unknown
  /** True when the transaction came from an approved proposal (legacy or current). */
  proposal?: boolean
  /** True when an unprovenanced direct write was made by a user/operator actor. */
  manual?: boolean
  runId?: string | null | undefined
}

/** Derive the user-facing source label and raw group key; only a non-proposal turn/run is groupable. */
export function editRoundProvenance(input: ProvenanceInput): { label: VersionSourceLabel; group?: string } {
  const round = storedEditRound(input.editRound)
  if (round !== undefined) {
    if (round.appliedVia !== undefined) {
      return { label: round.appliedVia === 'restage' ? 'restaged' : round.appliedVia === 'extract' ? 'extracted' : 'approved' }
    }
    if (round.kind === 'turn') {
      const label: VersionSourceLabel = round.prompt === true && round.notice === true
        ? 'review-prompt-notice'
        : round.prompt === true
          ? (round.userMessage === true ? 'this-turn-review' : 'review-prompt')
          : round.notice === true
            ? (round.userMessage === true ? 'this-turn-notice' : 'review-notice')
            : round.source === 'subagent' ? 'subagent' : 'this-turn'
      return { label, group: `turn:${round.sessionId}:${round.turn}` }
    }
    const runId = typeof input.runId === 'string' && input.runId !== '' ? input.runId : undefined
    const label: VersionSourceLabel = round.source === 'review-aux' ? 'review-aux' : round.source === 'curator' ? 'curator' : 'merge'
    return { label, ...(runId === undefined ? {} : { group: `run:${runId}` }) }
  }
  if (input.proposal === true) return { label: 'approved' }
  if (input.action === 'external') return { label: 'external' }
  if (input.action === 'migration') return { label: 'migration' }
  if (input.manual === true) return { label: 'manual' }
  return { label: 'unknown' }
}
