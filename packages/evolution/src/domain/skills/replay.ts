/**
 * ReplayService — the replay/A-B read model rebuilt from home.db (28 §6.6D; old
 * `evolution-activity/src/replay/index.ts` scoring/compare semantics preserved, no sidecar).
 *
 * The old leaderboard was fed live from `evolution/plan-applied` events and backfilled from
 * `activity.json`. After the migration there is no sidecar and no plan-applied event type, so the
 * read model rebuilds the AVAILABLE SUBSET of `ReplayPlan` rows from what the DB actually records:
 *
 * 1. `legacy.record` events with `legacyType='activity-item'` (G2 import of old activity items):
 *    the full old record is mapped through the old `planFromRecord` rules (policyId = non-empty
 *    policyFingerprint else planId; evidenceQuotes keeps the old E-76 `?? acceptedOps` heuristic;
 *    estimatedInputChars/skippedUnread/executionFailures `?? 0`; stagedOps/executionError absent →
 *    null). Malformed legacy payloads are dropped exactly where the old activity reader dropped
 *    malformed rows; if that leaves NO legacy activity item but at least one malformed one, the
 *    result is qualified (`sourceCorrupt`) like old FLOW6-6.
 * 2. Terminal `proposal` rows (applied/rejected/stale/cancelled): one plan each. For an applied
 *    proposal the applied tx's ops are counted (`memory/*` → memoryApplied, everything else →
 *    skillApplied); `rejectedOps` is 0 because an applied plan applied atomically. For a
 *    rejected/stale/cancelled proposal nothing was applied (counts 0, outcome recorded), the
 *    plan's op count is NOT recoverable (the kernel clears `plan_json` on every terminal
 *    transition), so `rejectedOps` is null — unknown, never invented.
 * 3. Auto-applied content tx with no proposal (identified by `skill.changed` / `memory.changed` /
 *    `curator.action` / `merge.applied` / `merge.undone` events): one plan per A tx with ops;
 *    counts from the tx ops, `rejectedOps` 0, planId = txId.
 * 4. `run.finished` with `status: 'failed'|'interrupted'` referencing a mapped proposalId/txId
 *    attaches the old execution-failure dimension (`executionFailures: 1`, `executionError`).
 * 5. Optional G3 input contract (additive, no new event types): an applied event payload may carry
 *    `activity: { planId?, sessionId?, policyFingerprint?, memoryApplied?, skillApplied?,
 *    rejectedOps?, stagedOps?, skippedUnread?, executionFailures?, executionError?,
 *    evidenceQuotes?, estimatedInputChars?, evidenceClassReports?, at? }`; recorded dimensions win
 *    over derived ones. Without it, evidenceQuotes / estimatedInputChars / evidenceClassReports /
 *    stagedOps / executionError are `null` (unrecorded — never fabricated) and rejectedOps is 0
 *    for an applied plan.
 *
 * Scoring/compare are old semantics: `acceptedOps * accepted − rejectedOps * rejectedPenalty +
 * evidenceQuotes * evidence − estimatedInputChars * cost` (null dimensions contribute 0).
 * `comparePlans([])` → `{winner:null, margin:null, report:'没有可比较的计划。'}`; one plan →
 * `winner = policyId`, `margin = null`, report line + `(single plan recorded — margin is not a
 * comparison)` (old RPL-01; DCR-G1b-17 corrects 28 §6.6D's "<2 plans → winner null" shorthand to
 * the old behavior kept here: only zero plans yields winner null).
 *
 * Switches (service-level; rows/G4 decide registration and the old E-303 mapping):
 * - `review.analyzers.replay.enabled=false` → `enabled=false`; `replay()` returns
 *   `available:false`, empty plans, empty report (no comparison attempted; G4 maps it to E-303).
 * - `review.activity.enabled=false` → `activityEnabled=false`; no history is rebuilt and
 *   `replay()` returns the empty comparison (`activityDisabled:true`) — independent of replay.
 * - `review.analyzers.replay.maxPlans` (default 50; invalid/<1 → 50 + warn) and
 *   `review.analyzers.replay.weights` (accepted 10 / rejectedPenalty 15 / evidence 2 / cost 0.001;
 *   per-field out-of-range/NaN → default for that field + one warn). Clamps follow old
 *   `clampedNumber` (an invalid value falls back to the default, not to the boundary).
 * DB reads are bounded: events ≤ min(1000, max(400, 8×maxPlans)), proposals ≤
 * min(500, max(100, 4×maxPlans)) per terminal status, plans keep the newest maxPlans.
 */
import type { Actor, ProposalView } from '../../kernel/plan.ts'
import type { EventRecord, HomeReader, TxOpRecord, TxRecord } from '../../kernel/read.ts'
import type { DomainHost } from '../policy/ports.ts'

export const DEFAULT_MAX_PLANS = 50
export const DEFAULT_WEIGHTS: ReplayWeights = { accepted: 10, rejectedPenalty: 15, evidence: 2, cost: 0.001 }
export const REPLAY_CONFIG = {
  enabled: 'review.analyzers.replay.enabled',
  activityEnabled: 'review.activity.enabled',
  maxPlans: 'review.analyzers.replay.maxPlans',
  weights: 'review.analyzers.replay.weights',
} as const

export interface ReplayWeights {
  accepted: number
  rejectedPenalty: number
  evidence: number
  cost: number
}

/** Where a rebuilt row came from: a migrated activity item, a terminal proposal, or an auto-applied tx. */
export type ReplaySource = 'legacy' | 'proposal' | 'tx'
/** `recorded` = migrated activity/recorded dimensions; `applied` = content applied; others = terminal proposal status. */
export type ReplayOutcome = 'recorded' | 'applied' | 'rejected' | 'stale' | 'cancelled'

/**
 * One replay plan row. `planId`/`sessionId`/`memoryApplied`/`skillApplied`/`rejectedOps`/`stagedOps`/
 * `skippedUnread`/`executionFailures`/`executionError`/`evidenceQuotes`/`estimatedInputChars`/
 * `evidenceClassReports`/`at` are the 28 §6.6D fields; `policyId`/`acceptedOps` are the old
 * leaderboard fields derived from them. `null` means "not recorded by the source" — never 0.
 */
export interface ReplayPlan {
  planId: string
  sessionId: string | null
  policyId: string
  memoryApplied: number
  skillApplied: number
  acceptedOps: number
  rejectedOps: number | null
  stagedOps: number | null
  skippedUnread: number
  executionFailures: number
  executionError: string | null
  evidenceQuotes: number | null
  estimatedInputChars: number | null
  evidenceClassReports: number | null
  at: number
  outcome: ReplayOutcome
  source: ReplaySource
}

export interface ReplayResult {
  winner: string | null
  margin: number | null
  plans: ReplayPlan[]
  report: string
  /** false when replay is disabled: no comparison attempted; the command layer maps it to old E-303. */
  available: boolean
  /** true when `review.activity.enabled=false`: no history was rebuilt (independent switch). */
  activityDisabled: boolean
  /** true when the activity source could not be read as activity records (unknown, never "empty"). */
  sourceCorrupt: boolean
  /** The read threw (e.g. HOME_DB_CORRUPT/HOME_CLOSED); a failed read is not "nothing was recorded". */
  sourceReadFailure?: string | undefined
}

/** One old activity item (`EvolutionActivityRecord` shape) after the old activity-reader validation. */
export interface LegacyActivityRecord {
  sessionId: string
  planId: string
  policyFingerprint?: string | undefined
  memoryApplied: number
  skillApplied: number
  rejectedOps: number
  stagedOps?: number | undefined
  skippedUnread?: number | undefined
  executionFailures?: number | undefined
  executionError?: string | undefined
  evidenceQuotes?: number | undefined
  estimatedInputChars?: number | undefined
  evidenceClassReports?: number | undefined
  at: number
}

/** Optional recorded dimensions G3 may attach to an applied event payload as `payload.activity`. */
export interface RecordedActivity {
  planId?: string | undefined
  sessionId?: string | undefined
  policyFingerprint?: string | undefined
  memoryApplied?: number | undefined
  skillApplied?: number | undefined
  rejectedOps?: number | undefined
  stagedOps?: number | undefined
  skippedUnread?: number | undefined
  executionFailures?: number | undefined
  executionError?: string | undefined
  evidenceQuotes?: number | undefined
  estimatedInputChars?: number | undefined
  evidenceClassReports?: number | undefined
  at?: number | undefined
}

export interface ReplayServiceOptions {
  /** Override `review.analyzers.replay.enabled`. */
  enabled?: boolean | undefined
  /** Override `review.activity.enabled`. */
  activityEnabled?: boolean | undefined
  /** Override `review.analyzers.replay.maxPlans`. */
  maxPlans?: number | undefined
  /** Override `review.analyzers.replay.weights`. */
  weights?: Partial<ReplayWeights> | undefined
  /** Clamp-warning sink (default: diagnostics `config-clamped`). */
  warn?: ((message: string) => void) | undefined
}

const WEIGHT_FIELDS: ReadonlyArray<keyof ReplayWeights> = ['accepted', 'rejectedPenalty', 'evidence', 'cost']
const TX_EVENT_TYPES = ['proposal.applied', 'skill.changed', 'memory.changed', 'curator.action', 'merge.applied', 'merge.undone'] as const
const TX_EVENT_SET: ReadonlySet<string> = new Set(TX_EVENT_TYPES)
const SCAN_EVENT_TYPES: string[] = [...TX_EVENT_TYPES, 'legacy.record', 'run.finished']
const TERMINAL_STATUSES = ['applied', 'rejected', 'stale', 'cancelled'] as const

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
/** Old `clampedNumber`: non-number/NaN/infinity/below-min → fallback (the default, not the boundary). */
function clampedNumber(value: unknown, fallback: number, min: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min ? value : fallback
}

/** Clamp weights to their per-field domain: accepted/rejectedPenalty/evidence ≥ 1, cost ≥ 0; invalid → fallback. */
export function clampReplayWeights(weights: Partial<ReplayWeights> | undefined, fallback: ReplayWeights = DEFAULT_WEIGHTS): ReplayWeights {
  const raw = weights ?? {}
  return {
    accepted: clampedNumber(raw.accepted, fallback.accepted, 1),
    rejectedPenalty: clampedNumber(raw.rejectedPenalty, fallback.rejectedPenalty, 1),
    evidence: clampedNumber(raw.evidence, fallback.evidence, 1),
    cost: clampedNumber(raw.cost, fallback.cost, 0),
  }
}

/** Clamp `maxPlans`: a finite number ≥ 1 is kept; anything else (0/negative/NaN/∞/non-number) → 50. */
export function clampMaxPlans(value: unknown, fallback: number = DEFAULT_MAX_PLANS): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? value : fallback
}

/** Score one plan: accepted, rejected penalty, evidence and input cost. Null dimensions contribute 0. */
export function scorePlan(plan: ReplayPlan, weights: ReplayWeights = DEFAULT_WEIGHTS): number {
  return plan.acceptedOps * weights.accepted
    - (plan.rejectedOps ?? 0) * weights.rejectedPenalty
    + (plan.evidenceQuotes ?? 0) * weights.evidence
    - (plan.estimatedInputChars ?? 0) * weights.cost
}

function planLine(plan: ReplayPlan, score: number): string {
  const rejected = plan.rejectedOps === null ? 'rejected unknown' : `${plan.rejectedOps} rejected`
  const parts = [`${plan.acceptedOps} accepted`, rejected]
  if ((plan.stagedOps ?? 0) > 0) parts.push(`${plan.stagedOps} staged`)
  if ((plan.skippedUnread ?? 0) > 0) parts.push(`${plan.skippedUnread} op(s) skipped (skill not read this session)`)
  if ((plan.executionFailures ?? 0) > 0) parts.push(`${plan.executionFailures} failed${plan.executionError !== null ? `: ${plan.executionError}` : ''}`)
  if (plan.outcome !== 'recorded' && plan.outcome !== 'applied') parts.push(`outcome ${plan.outcome}`)
  return `${plan.policyId}: ${score.toFixed(1)} (${parts.join(', ')})`
}

/**
 * Old `comparePlans`: score and sort descending; report lines in score order; `<2` plans never
 * claim a margin. Zero plans → `{winner:null, margin:null, report:'没有可比较的计划。'}`; a single
 * plan keeps `winner=policyId` with `margin:null` and the explicit no-comparison note.
 */
export function comparePlans(plans: ReplayPlan[], weights: ReplayWeights = DEFAULT_WEIGHTS): ReplayResult {
  const base = { available: true, activityDisabled: false, sourceCorrupt: false }
  if (plans.length === 0) return { ...base, winner: null, margin: null, plans, report: '没有可比较的计划。' }
  const scored = plans.map((plan) => ({ plan, score: scorePlan(plan, weights) })).sort((a, b) => b.score - a.score)
  const winner = scored[0]
  if (winner === undefined) return { ...base, winner: null, margin: null, plans, report: '没有可比较的计划。' }
  const runnerUp = scored[1]
  const margin = runnerUp ? winner.score - runnerUp.score : null
  const singleNote = runnerUp ? '' : '\n(single plan recorded — margin is not a comparison)'
  return {
    ...base,
    winner: winner.plan.policyId,
    margin,
    plans,
    report: scored.map(({ plan, score }) => planLine(plan, score)).join('\n') + singleNote,
  }
}

/**
 * Validate one legacy activity record exactly where the old activity reader validated rows
 * (`activityRecordsOf`): required planId/sessionId strings, finite non-negative counters, finite
 * `at`; optional counters/strings keep their domain. A malformed payload returns null (skipped).
 */
export function normalizeLegacyActivity(payload: unknown): LegacyActivityRecord | null {
  if (!isPlainObject(payload)) return null
  const raw = payload
  if (typeof raw.planId !== 'string' || typeof raw.sessionId !== 'string') return null
  if (!isCount(raw.memoryApplied) || !isCount(raw.skillApplied) || !isCount(raw.rejectedOps)) return null
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at)) return null
  const optionalCount = (value: unknown): value is number | undefined => value === undefined || isCount(value)
  const optionalString = (value: unknown): value is string | undefined => value === undefined || typeof value === 'string'
  if (!optionalCount(raw.stagedOps) || !optionalCount(raw.skippedUnread) || !optionalCount(raw.executionFailures) || !optionalCount(raw.evidenceQuotes) || !optionalCount(raw.estimatedInputChars) || !optionalCount(raw.evidenceClassReports)) return null
  if (!optionalString(raw.policyFingerprint) || !optionalString(raw.executionError)) return null
  const count = (value: number | undefined): number | undefined => (value === undefined ? undefined : value)
  return {
    sessionId: raw.sessionId,
    planId: raw.planId,
    ...(raw.policyFingerprint === undefined ? {} : { policyFingerprint: raw.policyFingerprint }),
    memoryApplied: raw.memoryApplied,
    skillApplied: raw.skillApplied,
    rejectedOps: raw.rejectedOps,
    ...(count(raw.stagedOps) === undefined ? {} : { stagedOps: raw.stagedOps }),
    ...(count(raw.skippedUnread) === undefined ? {} : { skippedUnread: raw.skippedUnread }),
    ...(count(raw.executionFailures) === undefined ? {} : { executionFailures: raw.executionFailures }),
    ...(raw.executionError === undefined ? {} : { executionError: raw.executionError }),
    ...(count(raw.evidenceQuotes) === undefined ? {} : { evidenceQuotes: raw.evidenceQuotes }),
    ...(count(raw.estimatedInputChars) === undefined ? {} : { estimatedInputChars: raw.estimatedInputChars }),
    ...(count(raw.evidenceClassReports) === undefined ? {} : { evidenceClassReports: raw.evidenceClassReports }),
    at: raw.at,
  }
}

/**
 * Old `planFromRecord`: project one validated activity record onto the leaderboard plan shape
 * (policyId = non-empty fingerprint else planId; evidenceQuotes keeps the E-76 `?? acceptedOps`
 * heuristic; estimatedInputChars/skippedUnread/executionFailures `?? 0`; optional absent → null).
 */
export function planFromLegacyActivity(record: LegacyActivityRecord): ReplayPlan {
  const memoryApplied = record.memoryApplied
  const skillApplied = record.skillApplied
  const acceptedOps = memoryApplied + skillApplied
  const policyId = record.policyFingerprint !== undefined && record.policyFingerprint.length > 0 ? record.policyFingerprint : record.planId
  return {
    planId: record.planId,
    sessionId: record.sessionId,
    policyId,
    memoryApplied,
    skillApplied,
    acceptedOps,
    rejectedOps: record.rejectedOps,
    stagedOps: record.stagedOps ?? null,
    skippedUnread: record.skippedUnread ?? 0,
    executionFailures: record.executionFailures ?? 0,
    executionError: record.executionError ?? null,
    evidenceQuotes: record.evidenceQuotes ?? acceptedOps,
    estimatedInputChars: record.estimatedInputChars ?? 0,
    evidenceClassReports: record.evidenceClassReports ?? null,
    at: record.at,
    outcome: 'recorded',
    source: 'legacy',
  }
}

/** Read the optional recorded-activity object from one event payload (`payload.activity`); null when absent/invalid. */
export function readRecordedActivity(payload: Record<string, unknown>): RecordedActivity | null {
  const raw = payload.activity
  if (!isPlainObject(raw)) return null
  const out: RecordedActivity = {}
  const str = (key: 'planId' | 'sessionId' | 'policyFingerprint' | 'executionError'): void => {
    if (typeof raw[key] === 'string') out[key] = raw[key] as string
  }
  const num = (key: 'memoryApplied' | 'skillApplied' | 'rejectedOps' | 'stagedOps' | 'skippedUnread' | 'executionFailures' | 'evidenceQuotes' | 'estimatedInputChars' | 'evidenceClassReports'): void => {
    if (isCount(raw[key])) out[key] = raw[key] as number
  }
  str('planId')
  str('sessionId')
  str('policyFingerprint')
  str('executionError')
  num('memoryApplied')
  num('skillApplied')
  num('rejectedOps')
  num('stagedOps')
  num('skippedUnread')
  num('executionFailures')
  num('evidenceQuotes')
  num('estimatedInputChars')
  num('evidenceClassReports')
  if (typeof raw.at === 'number' && Number.isFinite(raw.at)) out.at = raw.at
  return Object.keys(out).length === 0 ? null : out
}

function sessionOfActor(actor: Actor | null | undefined): string | null {
  return actor !== null && actor !== undefined && actor.type === 'session' && typeof actor.id === 'string' ? actor.id : null
}

/** `memory/*` ops are memory ops; every other applied op is a skill op (skill/support/marker/archive). */
function countAppliedOps(ops: readonly TxOpRecord[]): { memoryApplied: number; skillApplied: number } {
  let memoryApplied = 0
  let skillApplied = 0
  for (const op of ops) {
    if (op.path.startsWith('memory/')) memoryApplied += 1
    else skillApplied += 1
  }
  return { memoryApplied, skillApplied }
}

function failureFields(recorded: RecordedActivity | null, failure: string | undefined): { executionFailures: number; executionError: string | null } {
  if (recorded !== null && (recorded.executionFailures !== undefined || recorded.executionError !== undefined)) {
    return { executionFailures: recorded.executionFailures ?? 0, executionError: recorded.executionError ?? null }
  }
  if (failure !== undefined) return { executionFailures: 1, executionError: failure }
  return { executionFailures: 0, executionError: null }
}

function planFromProposal(
  proposal: ProposalView,
  tx: TxRecord | null,
  ops: readonly TxOpRecord[],
  recorded: RecordedActivity | null,
  failure: string | undefined,
): ReplayPlan {
  const applied = proposal.status === 'applied'
  const derived = applied ? countAppliedOps(ops) : { memoryApplied: 0, skillApplied: 0 }
  const memoryApplied = recorded?.memoryApplied ?? derived.memoryApplied
  const skillApplied = recorded?.skillApplied ?? derived.skillApplied
  const planId = recorded?.planId ?? proposal.proposalId
  const fingerprint = recorded?.policyFingerprint
  const fail = failureFields(recorded, failure)
  const outcome: ReplayOutcome = applied ? 'applied' : proposal.status === 'rejected' ? 'rejected' : proposal.status === 'stale' ? 'stale' : 'cancelled'
  const at = recorded?.at ?? tx?.at ?? proposal.decidedAt ?? proposal.createdAt
  return {
    planId,
    sessionId: recorded?.sessionId ?? sessionOfActor(proposal.createdBy) ?? sessionOfActor(tx?.actor) ?? null,
    policyId: fingerprint !== undefined && fingerprint.length > 0 ? fingerprint : planId,
    memoryApplied,
    skillApplied,
    acceptedOps: memoryApplied + skillApplied,
    rejectedOps: recorded?.rejectedOps ?? (applied ? 0 : null),
    stagedOps: recorded?.stagedOps ?? null,
    skippedUnread: recorded?.skippedUnread ?? 0,
    executionFailures: fail.executionFailures,
    executionError: fail.executionError,
    evidenceQuotes: recorded?.evidenceQuotes ?? null,
    estimatedInputChars: recorded?.estimatedInputChars ?? null,
    evidenceClassReports: recorded?.evidenceClassReports ?? null,
    at,
    outcome,
    source: 'proposal',
  }
}

function planFromTx(tx: TxRecord, ops: readonly TxOpRecord[], recorded: RecordedActivity | null, failure: string | undefined): ReplayPlan {
  const derived = countAppliedOps(ops)
  const memoryApplied = recorded?.memoryApplied ?? derived.memoryApplied
  const skillApplied = recorded?.skillApplied ?? derived.skillApplied
  const planId = recorded?.planId ?? tx.txId
  const fingerprint = recorded?.policyFingerprint
  const fail = failureFields(recorded, failure)
  return {
    planId,
    sessionId: recorded?.sessionId ?? sessionOfActor(tx.actor),
    policyId: fingerprint !== undefined && fingerprint.length > 0 ? fingerprint : planId,
    memoryApplied,
    skillApplied,
    acceptedOps: memoryApplied + skillApplied,
    rejectedOps: recorded?.rejectedOps ?? 0,
    stagedOps: recorded?.stagedOps ?? null,
    skippedUnread: recorded?.skippedUnread ?? 0,
    executionFailures: fail.executionFailures,
    executionError: fail.executionError,
    evidenceQuotes: recorded?.evidenceQuotes ?? null,
    estimatedInputChars: recorded?.estimatedInputChars ?? null,
    evidenceClassReports: recorded?.evidenceClassReports ?? null,
    at: recorded?.at ?? tx.at,
    outcome: 'applied',
    source: 'tx',
  }
}

interface Scanned {
  legacy: Array<{ record: LegacyActivityRecord; seq: number }>
  malformedLegacy: number
  txEvents: Map<string, EventRecord[]>
  failedProposals: Map<string, string>
  failedTx: Map<string, string>
}
interface PlanEntry {
  at: number
  order: number
  plan: ReplayPlan
}
interface Collected {
  plans: ReplayPlan[]
  malformedLegacy: number
  legacyCount: number
}

function scanEvents(events: readonly EventRecord[]): Scanned {
  const out: Scanned = { legacy: [], malformedLegacy: 0, txEvents: new Map(), failedProposals: new Map(), failedTx: new Map() }
  for (const event of events) {
    if (event.type === 'legacy.record') {
      // Migration records the category as `activity.item`; older hand-made fixtures used
      // `legacyType: 'activity-item'`. Accept both source tags, otherwise migrated activity
      // history never enters replay (S4-02 / DCR-12 redo).
      const legacyTag = event.payload.legacyType ?? event.payload.category
      if (legacyTag !== 'activity-item' && legacyTag !== 'activity.item') continue
      const record = normalizeLegacyActivity(event.payload)
      if (record === null) {
        out.malformedLegacy += 1
        continue
      }
      out.legacy.push({ record, seq: event.seq })
      continue
    }
    if (event.type === 'run.finished') {
      const status = event.payload.status
      if (status !== 'failed' && status !== 'interrupted') continue
      const reason = typeof event.payload.error === 'string' && event.payload.error.length > 0 ? event.payload.error : `run ${status}`
      if (typeof event.payload.proposalId === 'string') out.failedProposals.set(event.payload.proposalId, reason)
      if (typeof event.payload.txId === 'string') out.failedTx.set(event.payload.txId, reason)
      continue
    }
    if (!TX_EVENT_SET.has(event.type)) continue
    const list = out.txEvents.get(event.txId) ?? []
    list.push(event)
    out.txEvents.set(event.txId, list)
  }
  return out
}

function firstRecordedActivity(events: readonly EventRecord[] | undefined): RecordedActivity | null {
  for (const event of events ?? []) {
    const recorded = readRecordedActivity(event.payload)
    if (recorded !== null) return recorded
  }
  return null
}

function terminalProposals(reader: HomeReader, limit: number): ProposalView[] {
  const out: ProposalView[] = []
  for (const status of TERMINAL_STATUSES) out.push(...reader.listProposals({ status, limit }))
  return out
}

/** Bounded rebuild: newest `maxPlans` plan outcomes, oldest first (the old leaderboard window order). */
function collectReplay(reader: HomeReader, maxPlans: number): Collected {
  const eventLimit = Math.min(1000, Math.max(400, Math.floor(maxPlans) * 8))
  const events = reader.listEvents({ types: SCAN_EVENT_TYPES, limit: eventLimit })
  const scan = scanEvents(events)
  const entries: PlanEntry[] = []
  for (const item of scan.legacy) entries.push({ at: item.record.at, order: item.seq, plan: planFromLegacyActivity(item.record) })
  const proposalLimit = Math.min(500, Math.max(100, Math.ceil(maxPlans) * 4))
  for (const proposal of terminalProposals(reader, proposalLimit)) {
    const tx = proposal.appliedTx === null ? null : reader.getTx(proposal.appliedTx)
    const ops = tx === null ? [] : reader.listTxOps(tx.txId)
    const recorded = tx === null ? null : firstRecordedActivity(scan.txEvents.get(tx.txId))
    const failure = scan.failedProposals.get(proposal.proposalId) ?? (tx === null ? undefined : scan.failedTx.get(tx.txId))
    const plan = planFromProposal(proposal, tx, ops, recorded, failure)
    entries.push({ at: plan.at, order: tx?.rev ?? 0, plan })
  }
  for (const [txId, txEventList] of scan.txEvents) {
    const tx = reader.getTx(txId)
    if (tx === null || tx.proposalId !== null || tx.class !== 'A') continue
    const ops = reader.listTxOps(txId)
    if (ops.length === 0) continue
    // An ordinary direct/user edit is not a plan. Only an A tx that explicitly carries
    // `payload.activity` is a recorded plan without a proposal (DCR-12 replay redo).
    const recorded = firstRecordedActivity(txEventList)
    if (recorded === null) continue
    const plan = planFromTx(tx, ops, recorded, scan.failedTx.get(txId))
    entries.push({ at: plan.at, order: tx.rev, plan })
  }
  entries.sort((a, b) => a.at - b.at || a.order - b.order || (a.plan.planId < b.plan.planId ? -1 : a.plan.planId > b.plan.planId ? 1 : 0))
  const cap = Math.max(1, Math.floor(maxPlans))
  return {
    plans: entries.slice(-cap).map((entry) => entry.plan),
    malformedLegacy: scan.malformedLegacy,
    legacyCount: scan.legacy.length,
  }
}

function configBool(host: DomainHost, key: string, fallback: boolean): boolean {
  const value = host.config.get<unknown>(key)
  return typeof value === 'boolean' ? value : fallback
}

export class ReplayService {
  readonly #host: DomainHost
  readonly enabled: boolean
  readonly activityEnabled: boolean
  readonly maxPlans: number
  readonly weights: ReplayWeights

  constructor(host: DomainHost, opts: ReplayServiceOptions = {}) {
    this.#host = host
    this.enabled = typeof opts.enabled === 'boolean' ? opts.enabled : configBool(host, REPLAY_CONFIG.enabled, true)
    this.activityEnabled = typeof opts.activityEnabled === 'boolean' ? opts.activityEnabled : configBool(host, REPLAY_CONFIG.activityEnabled, true)
    const warn = opts.warn ?? ((message: string): void => { host.diagnostics.record('replay', { code: 'config-clamped', detail: message }) })
    const rawMax = opts.maxPlans ?? host.config.get<unknown>(REPLAY_CONFIG.maxPlans)
    const maxPlans = clampMaxPlans(rawMax, DEFAULT_MAX_PLANS)
    if (rawMax !== undefined && maxPlans !== rawMax) {
      warn(`evolution-replay: maxPlans=${String(rawMax)} is invalid; falling back to the default ${DEFAULT_MAX_PLANS}`)
    }
    this.maxPlans = maxPlans
    const rawWeights = opts.weights ?? host.config.get<unknown>(REPLAY_CONFIG.weights)
    const weightRecord = isPlainObject(rawWeights) ? (rawWeights as Partial<ReplayWeights>) : undefined
    this.weights = clampReplayWeights(weightRecord, DEFAULT_WEIGHTS)
    if (rawWeights !== undefined) {
      if (weightRecord === undefined) {
        warn('evolution-replay: weights provided an invalid value; falling back to the default')
      } else {
        const clampedFields = WEIGHT_FIELDS.filter((field) => field in weightRecord && this.weights[field] !== weightRecord[field])
        if (clampedFields.length > 0) {
          warn(`evolution-replay: weights ${clampedFields.join(', ')} provided an invalid value; falling back to the default`)
        }
      }
    }
  }

  /** Rebuild the plans only (bounded, newest `maxPlans`, oldest first). Empty when disabled/activity off. Throws on read failure. */
  rebuild(): ReplayPlan[] {
    if (!this.enabled || !this.activityEnabled) return []
    return this.#host.home.read((reader) => collectReplay(reader, this.maxPlans).plans)
  }

  /**
   * `/evolution replay` read model: rebuild + compare. Returns an explicit empty/qualified result
   * instead of fabricating a leaderboard when disabled, when activity recording is off, or when
   * the source cannot be read. Caller-supplied weights are clamped against this service's weights
   * (old `compare(weights)` C-11).
   */
  replay(weights?: Partial<ReplayWeights>): ReplayResult {
    if (!this.enabled) {
      return { winner: null, margin: null, plans: [], report: '', available: false, activityDisabled: !this.activityEnabled, sourceCorrupt: false }
    }
    if (!this.activityEnabled) {
      return { winner: null, margin: null, plans: [], report: '没有可比较的计划。', available: true, activityDisabled: true, sourceCorrupt: false }
    }
    let collected: Collected
    try {
      collected = this.#host.home.read((reader) => collectReplay(reader, this.maxPlans))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return {
        winner: null,
        margin: null,
        plans: [],
        report: `The activity source read FAILED (${reason}) — this leaderboard carries no history, and a failed read is NOT "nothing was recorded".\n没有可比较的计划。`,
        available: true,
        activityDisabled: false,
        sourceCorrupt: false,
        sourceReadFailure: reason,
      }
    }
    const compared = comparePlans(collected.plans, clampReplayWeights(weights ?? this.weights, this.weights))
    const sourceCorrupt = collected.legacyCount === 0 && collected.malformedLegacy > 0
    if (!sourceCorrupt) return { ...compared, available: true, activityDisabled: false, sourceCorrupt: false }
    const prefix = 'The activity source could not be read as activity records (malformed legacy activity-item payloads) — this leaderboard is NOT the recorded history, and an empty list does not mean nothing happened.\n'
    return { ...compared, available: true, activityDisabled: false, sourceCorrupt: true, report: prefix + compared.report }
  }
}
