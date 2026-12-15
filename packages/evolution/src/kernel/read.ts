import type { DatabaseSync } from 'node:sqlite'
import { EvolutionError } from '../shared/errors.ts'
import { deserializePlan, type Actor, type ProposalStatus, type ProposalView, type RunStatus, type TxPlan } from './plan.ts'
import type { PathKind } from '../shared/paths.ts'

export interface PathRecord {
  path: string
  kind: PathKind
  skillId: string | null
  contentHash: string | null
  materializedHash: string | null
  diskSize: number | null
  diskMtimeMs: number | null
  mode: number
  deleted: boolean
  updatedTx: string | null
  updatedRev: number
}

export interface ContentRecord {
  hash: string
  kind: string
  text: string | null
  bytes: Uint8Array | null
  size: number
  createdAt: number
}

export interface TxRecord {
  txId: string
  class: 'A' | 'B'
  kind: string
  actor: Actor
  at: number
  baseRevision: number
  rev: number
  result: Record<string, unknown> | null
  proposalId: string | null
  runId: string | null
  undoOf: string | null
  migrationRef: string | null
}

export interface TxOpRecord {
  txId: string
  seq: number
  op: 'write' | 'delete'
  path: string
  beforeHash: string | null
  afterHash: string | null
  beforeMode: number | null
  afterMode: number | null
}

export interface EventRecord {
  seq: number
  txId: string
  type: string
  actor: Actor
  at: number
  payload: Record<string, unknown>
}

export interface UsageRecord {
  key: string
  window: string
  count: number
  meta: unknown
  updatedTx: string | null
  updatedRev: number | null
}

export interface ArtifactView {
  id: string
  kind: string
  contentHash: string
  createdAt: number
  meta: unknown
}

export interface RunRecord {
  runId: string
  kind: string
  key: string
  ownerInstance: string
  ownerPid: number
  status: RunStatus
  leaseExpiresAt: number
  stageDir: string | null
  result: Record<string, unknown> | null
  createdAt: number
  updatedAt: number
}

export interface QuickStats {
  revision: number
  skills: number
  paths: number
  deletedPaths: number
  pendingProposals: number
  runningRuns: number
  dirty: number
  events: number
}

export interface ListPathsQuery {
  prefix?: string
  kind?: PathKind
  skillId?: string
  includeDeleted?: boolean
}

export interface ListTxQuery {
  class?: 'A' | 'B'
  kind?: string
  runId?: string
  limit?: number
  /** Exclusive upper bound on rev (for older-page pagination). */
  beforeRev?: number
}

export interface ListEventsQuery {
  types?: string[]
  sinceSeq?: number
  limit?: number
}

export interface ListProposalsQuery {
  status?: ProposalStatus
  kind?: string
  limit?: number
}

export interface ListRunsQuery {
  kind?: string
  key?: string
  status?: RunStatus
  limit?: number
}

export interface ListArtifactsQuery {
  kind?: string
  limit?: number
}

function parseJsonObject(value: unknown, what: string): Record<string, unknown> | null {
  if (value === null || value === undefined) return null
  try {
    const parsed = JSON.parse(String(value))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    throw new EvolutionError('HOME_DB_CORRUPT', { reason: 'json', what })
  }
}

function parseJsonUnknown(value: unknown, what: string): unknown {
  if (value === null || value === undefined) return null
  try {
    return JSON.parse(String(value))
  } catch {
    throw new EvolutionError('HOME_DB_CORRUPT', { reason: 'json', what })
  }
}

function asBytes(value: unknown): Uint8Array | null {
  if (value === null || value === undefined) return null
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return new Uint8Array(Buffer.from(String(value)))
}

export function mapPathRow(r: Record<string, unknown>): PathRecord {
  return {
    path: String(r.path),
    kind: r.kind as PathKind,
    skillId: (r.skill_id as string | null) ?? null,
    contentHash: (r.content_hash as string | null) ?? null,
    materializedHash: (r.materialized_hash as string | null) ?? null,
    diskSize: typeof r.disk_size === 'number' ? r.disk_size : null,
    diskMtimeMs: typeof r.disk_mtime_ms === 'number' ? r.disk_mtime_ms : null,
    mode: typeof r.mode === 'number' ? r.mode : 420,
    deleted: Number(r.deleted) === 1,
    updatedTx: (r.updated_tx as string | null) ?? null,
    updatedRev: Number(r.updated_rev ?? 0),
  }
}

export function mapContentRow(r: Record<string, unknown>): ContentRecord {
  return {
    hash: String(r.hash),
    kind: String(r.kind),
    text: typeof r.text === 'string' ? r.text : null,
    bytes: asBytes(r.bytes),
    size: Number(r.size ?? 0),
    createdAt: Number(r.created_at ?? 0),
  }
}

export function mapTxRow(r: Record<string, unknown>): TxRecord {
  return {
    txId: String(r.tx_id),
    class: r.class as 'A' | 'B',
    kind: String(r.kind),
    actor: { type: r.actor_type as Actor['type'], ...(typeof r.actor_id === 'string' ? { id: r.actor_id } : {}) },
    at: Number(r.at ?? 0),
    baseRevision: Number(r.base_rev ?? 0),
    rev: Number(r.rev ?? 0),
    result: parseJsonObject(r.result_json, 'tx.result_json'),
    proposalId: (r.proposal_id as string | null) ?? null,
    runId: (r.run_id as string | null) ?? null,
    undoOf: (r.undo_of as string | null) ?? null,
    migrationRef: (r.migration_ref as string | null) ?? null,
  }
}

export function mapTxOpRow(r: Record<string, unknown>): TxOpRecord {
  return {
    txId: String(r.tx_id),
    seq: Number(r.seq),
    op: r.op as 'write' | 'delete',
    path: String(r.path),
    beforeHash: (r.before_hash as string | null) ?? null,
    afterHash: (r.after_hash as string | null) ?? null,
    beforeMode: typeof r.before_mode === 'number' ? r.before_mode : null,
    afterMode: typeof r.after_mode === 'number' ? r.after_mode : null,
  }
}

export function mapEventRow(r: Record<string, unknown>): EventRecord {
  return {
    seq: Number(r.seq),
    txId: String(r.tx_id),
    type: String(r.type),
    actor: { type: r.actor_type as Actor['type'], ...(typeof r.actor_id === 'string' ? { id: r.actor_id } : {}) },
    at: Number(r.at ?? 0),
    payload: parseJsonObject(r.payload_json, 'event.payload_json') ?? {},
  }
}

export function mapProposalRow(r: Record<string, unknown>): ProposalView {
  let plan: TxPlan | null = null
  if (typeof r.plan_json === 'string' && r.plan_json.length > 0) {
    plan = deserializePlan(r.plan_json)
  }
  const applicable = Number(r.applicable) === 1
  return {
    proposalId: String(r.proposal_id),
    kind: String(r.kind),
    status: r.status as ProposalStatus,
    applicable,
    plan,
    baseRevision: Number(r.base_rev ?? 0),
    reportArtifactId: (r.report_artifact_id as string | null) ?? null,
    runId: (r.run_id as string | null) ?? null,
    createdBy: { type: r.created_by_type as Actor['type'], ...(typeof r.created_by_id === 'string' ? { id: r.created_by_id } : {}) },
    createdAt: Number(r.created_at ?? 0),
    decidedBy:
      r.decided_by_type !== null && r.decided_by_type !== undefined
        ? { type: r.decided_by_type as Actor['type'], ...(typeof r.decided_by_id === 'string' ? { id: r.decided_by_id } : {}) }
        : null,
    decidedAt: typeof r.decided_at === 'number' ? r.decided_at : null,
    appliedTx: (r.applied_tx as string | null) ?? null,
    reason: (r.reason as string | null) ?? null,
  }
}

export function mapRunRow(r: Record<string, unknown>): RunRecord {
  return {
    runId: String(r.run_id),
    kind: String(r.kind),
    key: String(r.key),
    ownerInstance: String(r.owner_instance),
    ownerPid: Number(r.owner_pid ?? 0),
    status: r.status as RunStatus,
    leaseExpiresAt: Number(r.lease_expires_at ?? 0),
    stageDir: (r.stage_dir as string | null) ?? null,
    result: parseJsonObject(r.result_json, 'run.result_json'),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  }
}

/** Synchronous typed read facade over one DatabaseSync connection. Never writes. */
export class HomeReader {
  readonly #db: DatabaseSync
  readonly #stmts = new Map<string, ReturnType<DatabaseSync['prepare']>>()

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  #stmt(sql: string): ReturnType<DatabaseSync['prepare']> {
    let s = this.#stmts.get(sql)
    if (!s) {
      s = this.#db.prepare(sql)
      this.#stmts.set(sql, s)
    }
    return s
  }

  revision(): number {
    const row = this.#db.prepare("SELECT value FROM meta WHERE key='revision'").get() as { value?: string } | undefined
    if (row?.value !== undefined) {
      const n = Number(row.value)
      if (Number.isFinite(n)) return n
    }
    const max = this.#db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM tx').get() as { rev?: number } | undefined
    return Number(max?.rev ?? 0)
  }

  /** Latest content A tx rev (used by provider/search caches; B state writes do not bump it). */
  contentRevision(): number {
    const row = this.#stmt('SELECT COALESCE(MAX(rev), 0) AS rev FROM tx WHERE "class"=\'A\'').get() as { rev?: number } | undefined
    return Number(row?.rev ?? 0)
  }

  getPath(path: string): PathRecord | null {
    const row = this.#stmt('SELECT * FROM path WHERE path = ?').get(path) as Record<string, unknown> | undefined
    return row ? mapPathRow(row) : null
  }

  listPaths(q: ListPathsQuery = {}): PathRecord[] {
    const where: string[] = []
    const params: Array<string | number> = []
    if (q.prefix !== undefined) {
      where.push('substr(path, 1, ?) = ?')
      params.push(q.prefix.length, q.prefix)
      // SQLite substr length is in characters; logical paths are validated ASCII-ish; use range alternative instead.
    }
    // The above is replaced below by a LIKE-free prefix range using >= prefix AND < prefix + '\uffff'.
    if (q.prefix !== undefined) {
      where.pop()
      params.pop()
      where.push('path >= ? AND path < ?')
      params.push(q.prefix, `${q.prefix}\uffff`)
    }
    if (q.kind !== undefined) {
      where.push('kind = ?')
      params.push(q.kind)
    }
    if (q.skillId !== undefined) {
      where.push('skill_id = ?')
      params.push(q.skillId)
    }
    if (!q.includeDeleted) where.push('deleted = 0')
    const sql = `SELECT * FROM path ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY path`
    return (this.#db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map(mapPathRow)
  }

  getContent(hash: string): ContentRecord | null {
    const row = this.#stmt('SELECT * FROM content WHERE hash = ?').get(hash) as Record<string, unknown> | undefined
    return row ? mapContentRow(row) : null
  }

  getTx(txId: string): TxRecord | null {
    const row = this.#stmt('SELECT * FROM tx WHERE tx_id = ?').get(txId) as Record<string, unknown> | undefined
    return row ? mapTxRow(row) : null
  }

  listTx(q: ListTxQuery = {}): TxRecord[] {
    const where: string[] = []
    const params: Array<string | number> = []
    if (q.class !== undefined) {
      where.push('"class" = ?')
      params.push(q.class)
    }
    if (q.kind !== undefined) {
      where.push('kind = ?')
      params.push(q.kind)
    }
    if (q.runId !== undefined) {
      where.push('run_id = ?')
      params.push(q.runId)
    }
    if (q.beforeRev !== undefined) {
      where.push('rev < ?')
      params.push(q.beforeRev)
    }
    const limit = Math.max(1, Math.min(500, q.limit ?? 100))
    const sql = `SELECT * FROM tx ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY rev DESC LIMIT ?`
    return (this.#db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>).map(mapTxRow)
  }

  listTxOps(txId: string): TxOpRecord[] {
    return (this.#stmt('SELECT * FROM tx_op WHERE tx_id = ? ORDER BY seq').all(txId) as Array<Record<string, unknown>>).map(mapTxOpRow)
  }

  listEvents(q: ListEventsQuery = {}): EventRecord[] {
    const where: string[] = []
    const params: Array<string | number> = []
    if (q.types && q.types.length > 0) {
      where.push(`type IN (${q.types.map(() => '?').join(',')})`)
      params.push(...q.types)
    }
    if (q.sinceSeq !== undefined) {
      where.push('seq > ?')
      params.push(q.sinceSeq)
    }
    const limit = Math.max(1, Math.min(1000, q.limit ?? 200))
    const sql = `SELECT * FROM event ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq DESC LIMIT ?`
    return (this.#db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>).map(mapEventRow).reverse()
  }

  getProposal(proposalId: string): ProposalView | null {
    const row = this.#stmt('SELECT * FROM proposal WHERE proposal_id = ?').get(proposalId) as Record<string, unknown> | undefined
    return row ? mapProposalRow(row) : null
  }

  listProposals(q: ListProposalsQuery = {}): ProposalView[] {
    const where: string[] = []
    const params: Array<string | number> = []
    if (q.status !== undefined) {
      where.push('status = ?')
      params.push(q.status)
    }
    if (q.kind !== undefined) {
      where.push('kind = ?')
      params.push(q.kind)
    }
    const limit = Math.max(1, Math.min(500, q.limit ?? 100))
    const sql = `SELECT * FROM proposal ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, proposal_id DESC LIMIT ?`
    return (this.#db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>).map(mapProposalRow)
  }

  getRun(runId: string): RunRecord | null {
    const row = this.#stmt('SELECT * FROM run WHERE run_id = ?').get(runId) as Record<string, unknown> | undefined
    return row ? mapRunRow(row) : null
  }

  listRuns(q: ListRunsQuery = {}): RunRecord[] {
    const where: string[] = []
    const params: Array<string | number> = []
    if (q.kind !== undefined) {
      where.push('kind = ?')
      params.push(q.kind)
    }
    if (q.key !== undefined) {
      where.push('key = ?')
      params.push(q.key)
    }
    if (q.status !== undefined) {
      where.push('status = ?')
      params.push(q.status)
    }
    const limit = Math.max(1, Math.min(500, q.limit ?? 100))
    const sql = `SELECT * FROM run ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC, run_id DESC LIMIT ?`
    return (this.#db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>).map(mapRunRow)
  }

  getUsage(q: { prefix?: string } = {}): UsageRecord[] {
    const rows = q.prefix
      ? (this.#db.prepare('SELECT * FROM usage WHERE key >= ? AND key < ? ORDER BY key, window').all(q.prefix, `${q.prefix}\uffff`) as Array<Record<string, unknown>>)
      : (this.#db.prepare('SELECT * FROM usage ORDER BY key, window').all() as Array<Record<string, unknown>>)
    return rows.map((r) => ({
      key: String(r.key),
      window: String(r.window),
      count: Number(r.count ?? 0),
      meta: parseJsonUnknown(r.meta_json, 'usage.meta_json'),
      updatedTx: (r.updated_tx as string | null) ?? null,
      updatedRev: typeof r.updated_rev === 'number' ? r.updated_rev : null,
    }))
  }

  getArtifact(id: string): ArtifactView | null {
    const r = this.#stmt('SELECT * FROM artifact WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return r ? mapArtifactRow(r) : null
  }

  listArtifacts(q: ListArtifactsQuery = {}): ArtifactView[] {
    const limit = Math.max(1, Math.min(500, q.limit ?? 100))
    const rows = q.kind
      ? (this.#db.prepare('SELECT * FROM artifact WHERE kind = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(q.kind, limit) as Array<Record<string, unknown>>)
      : (this.#db.prepare('SELECT * FROM artifact ORDER BY created_at DESC, id DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>)
    return rows.map(mapArtifactRow)
  }

  getMeta(key: string): string | null {
    const row = this.#db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value?: string } | undefined
    return row?.value ?? null
  }

  listMeta(prefix?: string): Record<string, string> {
    const rows = prefix
      ? (this.#db.prepare('SELECT key, value FROM meta WHERE key >= ? AND key < ? ORDER BY key').all(prefix, `${prefix}\uffff`) as Array<{ key: string; value: string }>)
      : (this.#db.prepare('SELECT key, value FROM meta ORDER BY key').all() as Array<{ key: string; value: string }>)
    const out: Record<string, string> = {}
    for (const r of rows) out[r.key] = r.value
    return out
  }

  quickStats(): QuickStats {
    const one = (sql: string): number => {
      const r = this.#db.prepare(sql).get() as Record<string, unknown> | undefined
      return Number(r ? Object.values(r)[0] ?? 0 : 0)
    }
    return {
      revision: this.revision(),
      skills: one("SELECT COUNT(*) AS n FROM path WHERE kind='skill' AND deleted=0"),
      paths: one('SELECT COUNT(*) AS n FROM path WHERE deleted=0'),
      deletedPaths: one('SELECT COUNT(*) AS n FROM path WHERE deleted=1'),
      pendingProposals: one("SELECT COUNT(*) AS n FROM proposal WHERE status='pending'"),
      runningRuns: one("SELECT COUNT(*) AS n FROM run WHERE status='running'"),
      dirty: one('SELECT COUNT(*) AS n FROM dirty'),
      events: one('SELECT COUNT(*) AS n FROM event'),
    }
  }
}

function mapArtifactRow(r: Record<string, unknown>): ArtifactView {
  return {
    id: String(r.id),
    kind: String(r.kind),
    contentHash: String(r.content_hash),
    createdAt: Number(r.created_at ?? 0),
    meta: parseJsonUnknown(r.meta_json, 'artifact.meta_json'),
  }
}
