/**
 * Merge read models for commands/routes/UI: view, rows, body, history.
 *
 * 1.0 has no pair ledger, run journal, unit journal or staging index (10 §6.5/§6.7): the
 * merge queue is derived from pending `kind:'merge'` Proposals; history is derived from
 * committed merge/undo transactions; bodies are read from the live projection, archive rows
 * or the applied tx's before/after content hashes. Read-only; never writes.
 */
import { EvolutionError } from '../../shared/errors.ts'
import type { HomeReader, TxRecord } from '../../kernel/read.ts'
import type { ProposalView, TxPlan } from '../../kernel/plan.ts'
import { isSkillName } from '../skills/skill-identity.ts'
import { pairNames } from '../../diagnosis/merge-scan.ts'
import type { MergeMode } from './decision.ts'
import type { ConfigPort } from '../policy/ports.ts'

export interface MergeRow {
  id: string
  queue: 'verify' | 'pending' | 'fuse' | 'skipped'
  state: 'verify' | 'pending' | 'approved' | 'fuse' | 'skipped'
  stage: 'verify' | 'decide' | 'author' | 'commit' | null
  pairKey: string
  a: string
  b: string
  names: string[]
  target: string
  targetName: string
  mode: 'merge-into-existing' | 'create-umbrella'
  summary: string
  rationale: string
  confidence?: number
  createdAt: number
  expiresAt: number | null
  expired: boolean
  failure: null
  reason: string | null
  runId: string | null
  actions: string[]
}

export interface MergeCounts {
  verify: number
  pending: number
  fuse: number
  skipped: number
}

export interface MergeViewData {
  counts: MergeCounts
  active: MergeRow[]
  expired: MergeRow[]
  readAt: number
  notes: string[]
  degraded?: string[]
}

export interface MergeRowsQuery {
  queue?: 'verify' | 'pending' | 'fuse' | 'skipped'
  expired?: boolean
  cursor?: string
  limit?: number
}

export interface MergeRowsData {
  queue: 'verify' | 'pending' | 'fuse' | 'skipped'
  expiredOnly: boolean
  counts: MergeCounts
  rows: MergeRow[]
  nextCursor: string | null
  readAt: number
}

export interface MergeBodyQuery {
  id: string
  name: string
  side: 'a' | 'b' | 'live' | 'archive'
}

export interface MergeBodyData {
  name: string
  side: 'a' | 'b' | 'live' | 'archive'
  text: string
  truncated: boolean
  totalBytes: number
}

export interface MergeHistoryItem {
  name: string
  kind: 'merged' | 'undone'
  reason: string
  lastVersion: number
  archivedAt: number
  sourceRunId: string | null
}

export interface MergeHistoryData {
  items: MergeHistoryItem[]
}

/** Result of `merge.decision` (approve/reject) or `merge cancel` (route/command friendly, no throws for expected refusals). */
export interface MergeDecisionResult {
  ok: boolean
  message: string
  code?: string
  txId?: string
  runId?: string
}

/** Result of undoing one merge transaction (whole-tx undo through HistoryService's `undo` handler). */
export interface MergeUndoResult {
  ok: boolean
  message: string
  code?: string
  txId?: string
  undoOf?: string
  rev?: number
}

const QUEUES = new Set(['verify', 'pending', 'fuse', 'skipped'])
const ROWS_DEFAULT_LIMIT = 50
const ROWS_MAX_LIMIT = 200

function badQuery(field: string, detail?: string): EvolutionError {
  return new EvolutionError('PLAN_INVALID', { reason: 'merge-bad-query', field, ...(detail === undefined ? {} : { detail }) })
}

interface RowMeta {
  pairKey: string
  target: string
  mode: 'merge-into-existing' | 'create-umbrella'
  summary: string
  rationale: string
  confidence?: number
}

function metaOfPlan(plan: TxPlan | null): RowMeta | null {
  if (plan === null || plan.kind !== 'merge') return null
  const raw = plan.meta?.merge
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const target = typeof record.target === 'string' ? record.target : ''
  const mode = record.mode === 'create-umbrella' ? 'create-umbrella' : 'merge-into-existing'
  const pairKey = typeof record.pairKey === 'string' ? record.pairKey : ''
  return {
    pairKey,
    target,
    mode,
    summary: plan.summary ?? plan.title,
    rationale: plan.rationale,
    ...(typeof record.confidence === 'number' && Number.isFinite(record.confidence) ? { confidence: record.confidence } : {}),
  }
}

function blankRow(id: string, proposal: ProposalView, expired: boolean): MergeRow {
  return {
    id,
    queue: 'pending',
    state: 'pending',
    stage: 'decide',
    pairKey: '',
    a: '',
    b: '',
    names: [],
    target: '',
    targetName: '',
    mode: 'merge-into-existing',
    summary: expired ? 'expired merge plan' : 'merge plan',
    rationale: '',
    createdAt: proposal.createdAt,
    expiresAt: null,
    expired,
    failure: null,
    reason: expired ? (proposal.reason ?? 'ttl_expired') : null,
    runId: proposal.runId,
    actions: [],
  }
}

function rowFromProposal(proposal: ProposalView, expired: boolean): MergeRow {
  const meta = metaOfPlan(proposal.plan)
  if (meta === null) return blankRow(proposal.proposalId, proposal, expired)
  const pair = pairNames(meta.pairKey) ?? { a: '', b: '' }
  return {
    id: proposal.proposalId,
    queue: 'pending',
    state: 'pending',
    stage: 'decide',
    pairKey: meta.pairKey,
    a: pair.a,
    b: pair.b,
    names: pair.a === '' ? [] : [pair.a, pair.b],
    target: meta.target,
    targetName: meta.target,
    mode: meta.mode,
    summary: meta.summary,
    rationale: meta.rationale,
    ...(meta.confidence === undefined ? {} : { confidence: meta.confidence }),
    createdAt: proposal.createdAt,
    expiresAt: null,
    expired,
    failure: null,
    reason: expired ? (proposal.reason ?? 'ttl_expired') : null,
    runId: proposal.runId,
    actions: [],
  }
}

function mergeProposals(reader: Pick<HomeReader, 'listProposals'>): ProposalView[] {
  return reader.listProposals({ limit: 500 }).filter((proposal) => proposal.kind === 'merge')
}

function countsOf(active: readonly MergeRow[]): MergeCounts {
  return { verify: 0, pending: active.length, fuse: 0, skipped: 0 }
}

/** Build the merge view: counts (flat 4 keys), active pending rows, expired (TTL-rejected) rows. */
export function buildMergeView(reader: Pick<HomeReader, 'listProposals'>, _config: ConfigPort | undefined, now: number): MergeViewData {
  const proposals = mergeProposals(reader)
  const active = proposals.filter((proposal) => proposal.status === 'pending').map((proposal) => rowFromProposal(proposal, false))
  const expired = proposals.filter((proposal) => proposal.status === 'rejected' && proposal.reason === 'ttl_expired').map((proposal) => rowFromProposal(proposal, true))
  return { counts: countsOf(active), active, expired, readAt: now, notes: [] }
}

function encodeOffset(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url')
}

function decodeOffset(cursor: string): number {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { offset?: unknown }
    if (typeof parsed.offset !== 'number' || !Number.isInteger(parsed.offset) || parsed.offset < 0) throw new Error('shape')
    return parsed.offset
  } catch {
    throw badQuery('cursor')
  }
}

/**
 * Build one queue page. Only the pending queue can carry rows in 1.0; an explicit cursor/limit
 * is validated so `limit<=0` / bad cursors are typed errors instead of stuck empty pages (MG-19).
 */
export function buildMergeRows(reader: Pick<HomeReader, 'listProposals'>, _config: ConfigPort | undefined, query: MergeRowsQuery, now: number): MergeRowsData {
  const queue = query.queue ?? 'pending'
  if (!QUEUES.has(queue)) throw badQuery('queue')
  const expiredOnly = query.expired === true
  if (expiredOnly && queue !== 'pending') throw badQuery('queue', 'expired rows only exist in the pending queue')
  if (query.expired !== undefined && typeof query.expired !== 'boolean') throw badQuery('expired')
  const limit = query.limit === undefined ? ROWS_DEFAULT_LIMIT : query.limit
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > ROWS_MAX_LIMIT) throw badQuery('limit')
  const offset = query.cursor === undefined ? 0 : decodeOffset(query.cursor)
  const view = buildMergeView(reader, _config, now)
  const source = expiredOnly ? view.expired : queue === 'pending' ? view.active : []
  const page = source.slice(offset, offset + limit)
  const nextOffset = offset + page.length
  return {
    queue,
    expiredOnly,
    counts: view.counts,
    rows: page,
    nextCursor: nextOffset < source.length ? encodeOffset(nextOffset) : null,
    readAt: now,
  }
}

function liveSkillText(reader: Pick<HomeReader, 'getPath' | 'getContent'>, name: string): string | null {
  const row = reader.getPath(`skills/${name}/SKILL.md`)
  if (row === null || row.deleted || row.contentHash === null) return null
  return reader.getContent(row.contentHash)?.text ?? null
}

function archivedSkillText(reader: Pick<HomeReader, 'listPaths' | 'getContent' | 'getPath'>, name: string): string | null {
  const rows = reader.listPaths({ kind: 'archive', skillId: name })
  const groups = new Map<string, number>()
  for (const row of rows) {
    const dir = row.path.split('/')[1] ?? ''
    if (dir !== '') groups.set(dir, Math.max(groups.get(dir) ?? 0, row.updatedRev))
  }
  const newest = [...groups.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))[0]
  if (newest === undefined) return null
  const skillRow = reader.getPath(`archive/${newest[0]}/SKILL.md`)
  if (skillRow === null || skillRow.deleted || skillRow.contentHash === null) return null
  return reader.getContent(skillRow.contentHash)?.text ?? null
}

function bodyDigest(reader: Pick<HomeReader, 'getContent'>, hash: string | null): string | null {
  return hash === null ? null : (reader.getContent(hash)?.text ?? null)
}

function pairSideText(reader: HomeReader, id: string | undefined, name: string): string | null {
  const proposal = typeof id === 'string' && id !== '' ? reader.getProposal(id) : null
  const txId = proposal?.appliedTx ?? (typeof id === 'string' && id !== '' && reader.getTx(id) !== null ? id : null)
  const tx = txId === null ? null : reader.getTx(txId)
  if (tx !== null && tx.kind === 'merge') {
    for (const op of reader.listTxOps(tx.txId)) {
      if (op.path !== `skills/${name}/SKILL.md`) continue
      if (op.beforeHash !== null) {
        const text = bodyDigest(reader, op.beforeHash)
        if (text !== null) return text
      }
    }
  }
  if (tx !== null && tx.kind === 'undo') {
    for (const op of reader.listTxOps(tx.txId)) {
      if (op.path !== `skills/${name}/SKILL.md` || op.afterHash === null) continue
      const text = bodyDigest(reader, op.afterHash)
      if (text !== null) return text
    }
  }
  const live = liveSkillText(reader, name)
  if (live !== null) return live
  return archivedSkillText(reader, name)
}

/**
 * Read one side of a merge row's body comparison: `live` (current target/skill), `archive`
 * (newest archive group for the skill), `a`/`b` (pre-merge content from the applied tx, else
 * live/archive fallback). Missing/unreadable text is `SKILL_NOT_FOUND`.
 */
export function readMergeBody(reader: HomeReader, query: MergeBodyQuery): MergeBodyData {
  const side = query.side
  if (side !== 'a' && side !== 'b' && side !== 'live' && side !== 'archive') throw badQuery('side')
  const name = query.name
  if (typeof name !== 'string' || !isSkillName(name)) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: String(name), side })
  let text: string | null
  if (side === 'live') text = liveSkillText(reader, name)
  else if (side === 'archive') text = archivedSkillText(reader, name)
  else text = pairSideText(reader, query.id, name)
  if (text === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: name, side })
  return { name, side, text, truncated: false, totalBytes: Buffer.byteLength(text, 'utf8') }
}

function mergeTargetOfTx(reader: Pick<HomeReader, 'listTxOps' | 'getContent' | 'getPath'>, tx: TxRecord): string {
  const ops = reader.listTxOps(tx.txId)
  for (const op of ops) {
    if (op.op !== 'write' || op.afterHash === null) continue
    if (!op.path.startsWith('skills/') || !op.path.endsWith('/SKILL.md') || op.path.split('/').length !== 3) continue
    return op.path.split('/')[1] as string
  }
  for (const op of ops) {
    if (!op.path.startsWith('archive/') || !op.path.endsWith('/.archive-reason') || op.afterHash === null) continue
    const text = reader.getContent(op.afterHash)?.text ?? ''
    const match = /Merged into ([a-z0-9][a-z0-9-]*)\s*$/.exec(text.trim())
    if (match !== null) return match[1] as string
  }
  return 'unknown'
}

function txSummary(tx: TxRecord): string {
  const summary = tx.result?.summary
  if (typeof summary === 'string' && summary !== '') return summary
  const title = tx.result?.title
  return typeof title === 'string' ? title : tx.kind
}

/**
 * Merge history from committed A transactions: one `merged` item per merge tx (name = target)
 * and one `undone` item per undo tx whose `undoOf` points at a merge tx. Newest first.
 */
export function buildMergeHistory(reader: Pick<HomeReader, 'listTx' | 'listTxOps' | 'getContent' | 'getPath' | 'getTx'>): MergeHistoryData {
  const txs = reader.listTx({ class: 'A', limit: 100_000 })
  const mergeTxs = new Map<string, TxRecord>()
  for (const tx of txs) if (tx.kind === 'merge') mergeTxs.set(tx.txId, tx)
  const items: MergeHistoryItem[] = []
  for (const tx of mergeTxs.values()) {
    items.push({ name: mergeTargetOfTx(reader, tx), kind: 'merged', reason: txSummary(tx), lastVersion: tx.rev, archivedAt: tx.at, sourceRunId: tx.runId })
  }
  for (const tx of txs) {
    if (tx.kind !== 'undo' || tx.undoOf === null) continue
    const original = mergeTxs.get(tx.undoOf)
    if (original === undefined) continue
    items.push({ name: mergeTargetOfTx(reader, original), kind: 'undone', reason: txSummary(tx), lastVersion: tx.rev, archivedAt: tx.at, sourceRunId: tx.runId })
  }
  items.sort((a, b) => b.archivedAt - a.archivedAt || b.lastVersion - a.lastVersion)
  return { items }
}

export type { MergeMode }
