import { EvolutionError } from '../shared/error.ts'
import { canonicalJson, decodeManifest, encodeManifest } from '../shared/codec.ts'
import type {
  Actor, Change, CommitRecord, EventRecord, Manifest, Origin, ProposalRecord, ProposalState, ReadEvidence, RunRecord,
} from '../shared/model.ts'
import type { SqliteDatabase, VaultIo } from '../platform/io.ts'
import { APPLICATION_ID, REQUIRED_TABLES, SCHEMA_SQL, SCHEMA_VERSION, STATE_PROJECTION_SQL } from './schema.ts'
import { allocateRevision, assertRevisionRows, readRevision, REVISION_COUNTER_KEY, upgradeV4ToV5 } from './revision.ts'

export interface CommitOptions {
  readonly actor: Actor
  readonly origin: Origin
  readonly requestId?: string
  readonly createdAt?: number
  /** Extra typed events written atomically with the commit (G4a façade seam). */
  readonly events?: readonly CommitEvent[]
}

/** One domain event committed atomically with its commit row. */
export interface CommitEvent {
  readonly kind: string
  readonly actor?: Actor
  readonly payload?: Record<string, unknown>
  readonly at?: number
}

export interface EventQuery {
  readonly kinds?: readonly string[]
  readonly sinceSeq?: number
  readonly untilSeq?: number
  /** Newest `limit` matching events, returned in ascending seq order. */
  readonly limit?: number
}

export interface CommitResult {
  readonly commit: CommitRecord
  readonly headSeq: number
  readonly materializedSeq: number
  readonly externalCommit: CommitRecord | null
  readonly replayed: boolean
  readonly projection?: 'done' | 'pending'
  readonly projectionError?: string
}

/** Compact commit read for history/tx views: never decodes manifests. */
export interface CommitHeader {
  readonly seq: number
  readonly rev: number
  readonly id: string
  readonly parentSeq: number | null
  /** Parent commit's global rev (0 for a root commit), joined in the batch read. */
  readonly baseRevision: number
  readonly intent: string
  readonly summary: string
  readonly reason?: string
  readonly createdAt: number
  readonly actor: Actor
  /** Parsed `tx_meta.meta` for this commit (runId/undoOf/migrationRef), joined in the batch read. */
  readonly legacyMeta: Record<string, unknown> | null
}

export interface StageOptions {
  readonly actor: Actor
  readonly origin: Origin
  readonly policy?: Record<string, unknown>
  readonly ttlMs?: number | null
  readonly now?: number
  readonly requestId?: string
}

function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (text === null || text === undefined) return fallback
  return JSON.parse(text) as T
}

function jsonMeta(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value)
}

/**
 * Apply one state event to its materialized current-state table. MUST run in
 * the same SQLite transaction as the event insert (or schema upgrade backfill).
 * Unknown/plain audit events are intentionally ignored.
 */
function projectStateEvent(db: SqliteDatabase, event: { seq: number; at: number; kind: string; payload: Record<string, unknown>; commitId?: string }): void {
  const p = event.payload
  switch (event.kind) {
    case 'meta.recorded':
      if (typeof p.key !== 'string') return
      if (typeof p.value === 'string') db.prepare('INSERT INTO meta_state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(p.key, p.value)
      else if (p.value === null) db.prepare('DELETE FROM meta_state WHERE key = ?').run(p.key)
      return
    case 'usage.recorded':
      if (typeof p.key !== 'string' || typeof p.window !== 'string') return
      db.prepare('INSERT INTO usage_state(key, window, count, meta, updated_tx, updated_rev) VALUES(?, ?, ?, ?, ?, ?) ON CONFLICT(key, window) DO UPDATE SET count = excluded.count, meta = excluded.meta, updated_tx = excluded.updated_tx, updated_rev = excluded.updated_rev').run(
        p.key, p.window, typeof p.count === 'number' ? p.count : 0, jsonMeta(p.meta), typeof p.updatedTx === 'string' ? p.updatedTx : null, typeof p.updatedRev === 'number' ? p.updatedRev : null,
      )
      return
    case 'artifact.recorded':
      if (typeof p.artifactId !== 'string' || typeof p.artifactKind !== 'string' || typeof p.contentHash !== 'string') return
      db.prepare('INSERT INTO artifact_state(id, kind, content_hash, created_at, meta) VALUES(?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, content_hash = excluded.content_hash, created_at = excluded.created_at, meta = excluded.meta').run(
        p.artifactId, p.artifactKind, p.contentHash, typeof p.createdAt === 'number' ? p.createdAt : event.at, jsonMeta(p.meta),
      )
      return
    case 'legacy.state.tx':
      if (typeof p.txId !== 'string' || typeof p.kind !== 'string') return
      db.prepare('INSERT INTO state_tx(seq, tx_id, kind, actor, at, rev, run_id, result, base_revision) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        event.seq, p.txId, p.kind, JSON.stringify(p.actor ?? {}), typeof p.at === 'number' ? p.at : event.at,
        typeof p.rev === 'number' ? p.rev : 0, typeof p.runId === 'string' ? p.runId : null, JSON.stringify(p.result ?? {}), typeof p.baseRevision === 'number' ? p.baseRevision : 0,
      )
      return
    case 'legacy.tx.meta':
      if (event.commitId === undefined || event.commitId === '') return
      db.prepare('INSERT INTO tx_meta(commit_id, meta) VALUES(?, ?) ON CONFLICT(commit_id) DO UPDATE SET meta = excluded.meta').run(event.commitId, JSON.stringify(p))
      return
    default:
      return
  }
}

/** One-time schema v2 -> v3 backfill: current-state tables are derived once from the existing event log. */
function upgradeV2ToV3(db: SqliteDatabase): void {
  db.exec(STATE_PROJECTION_SQL)
  const requestColumns = (db.prepare('PRAGMA table_info(requests)').all() as Array<{ name: string }>).map((column) => column.name)
  if (!requestColumns.includes('payload_hash')) db.exec('ALTER TABLE requests ADD COLUMN payload_hash TEXT')
  const events = db.prepare("SELECT seq, at, kind, payload, commit_id FROM events WHERE kind IN ('meta.recorded','usage.recorded','artifact.recorded','legacy.state.tx','legacy.tx.meta') ORDER BY seq ASC").all() as Array<Record<string, unknown>>
  for (const row of events) {
    const payload = parseJson<Record<string, unknown>>(row.payload as string, {})
    projectStateEvent(db, { seq: Number(row.seq), at: Number(row.at), kind: String(row.kind), payload, ...(row.commit_id == null ? {} : { commitId: String(row.commit_id) }) })
  }
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('schema_version', '3')
  db.exec('PRAGMA user_version = 3')
}

function upgradeV3ToV4(db: SqliteDatabase): void {
  db.exec(`CREATE TABLE read_evidence_v4(
    actor TEXT NOT NULL,
    resource TEXT NOT NULL,
    blob TEXT NOT NULL,
    via TEXT NOT NULL,
    at INTEGER NOT NULL,
    last_seq INTEGER NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY(actor, resource, blob)
  )`)
  db.exec("INSERT INTO read_evidence_v4(actor, resource, blob, via, at, last_seq, count) SELECT actor, '', blob, via, at, last_seq, count FROM read_evidence")
  db.exec('DROP TABLE read_evidence')
  db.exec('ALTER TABLE read_evidence_v4 RENAME TO read_evidence')
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('schema_version', '4')
  db.exec('PRAGMA user_version = 4')
}

function rowToCommit(row: Record<string, unknown>): CommitRecord {
  return {
    seq: Number(row.seq),
    id: String(row.id),
    parentId: row.parent_id == null ? null : String(row.parent_id),
    parentSeq: row.parent_seq == null ? null : Number(row.parent_seq),
    manifest: decodeManifest(String(row.manifest)),
    changes: parseJson<Change[]>(row.changes as string, []),
    actor: parseJson<Actor>(row.actor as string, { kind: 'system' }),
    origin: String(row.origin) as Origin,
    intent: String(row.intent),
    summary: String(row.summary),
    ...(row.reason == null ? {} : { reason: String(row.reason) }),
    createdAt: Number(row.created_at),
    ...(row.request_id == null ? {} : { requestId: String(row.request_id) }),
  }
}

function rowToRun(row: Record<string, unknown>): RunRecord {
  return {
    id: String(row.id), kind: String(row.kind), status: String(row.status),
    actor: parseJson<Actor>(row.actor as string, { kind: 'system' }),
    ...(row.origin == null ? {} : { origin: String(row.origin) }),
    ...(row.session_id == null ? {} : { sessionId: String(row.session_id) }),
    ...(row.timeout_at == null ? {} : { timeoutAt: Number(row.timeout_at) }),
    ...(row.trigger == null ? {} : { trigger: String(row.trigger) }),
    ...(row.input == null ? {} : { input: parseJson<unknown>(row.input as string, null) }),
    ...(row.result == null ? {} : { result: parseJson<unknown>(row.result as string, null) }),
    ...(row.proposal_ids == null ? {} : { proposalIds: parseJson<readonly string[]>(row.proposal_ids as string, []) }),
    ...(row.child_session_id == null ? {} : { childSessionId: String(row.child_session_id) }),
    createdAt: Number(row.created_at),
    ...(row.finished_at == null ? {} : { finishedAt: Number(row.finished_at) }),
    ...(row.error == null ? {} : { error: parseJson<unknown>(row.error as string, null) }),
  }
}

function rowToProposal(row: Record<string, unknown>): ProposalRecord {
  return {
    id: String(row.id),
    base: Number(row.base),
    changes: parseJson<Change[]>(row.changes as string, []),
    intent: String(row.intent),
    summary: String(row.summary),
    ...(row.reason == null ? {} : { reason: String(row.reason) }),
    actor: parseJson<Actor>(row.actor as string, { kind: 'system' }),
    origin: String(row.origin) as Origin,
    policy: parseJson<Record<string, unknown>>(row.policy as string, {}),
    state: String(row.state) as ProposalState,
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    createdAt: Number(row.created_at),
    ...(row.decided_at == null ? {} : { decidedAt: Number(row.decided_at) }),
    ...(row.decided_by == null ? {} : { decidedBy: parseJson<Actor>(row.decided_by as string, { kind: 'human' }) }),
    ...(row.commit_id == null ? {} : { commitId: String(row.commit_id) }),
    ...(row.decided_reason == null ? {} : { decidedReason: String(row.decided_reason) }),
  }
}

/** Single-connection SQLite store for the commit vault. All methods are synchronous; callers hold the home lock. */
export class VaultDb {
  readonly io: VaultIo
  readonly db: SqliteDatabase

  private constructor(io: VaultIo, db: SqliteDatabase) {
    this.io = io
    this.db = db
  }

  static open(io: VaultIo, file: string, now: number, readOnly = false): VaultDb {
    const db = readOnly ? io.sqliteOpenReadOnly!(file) : io.sqliteOpen(file)
    try {
      let tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((row) => row.name)
      if (tables.length === 0) {
        if (readOnly) throw new EvolutionError('VAULT_CORRUPT', { reason: 'schema-missing', file })
        db.exec('BEGIN IMMEDIATE')
        try {
          db.exec(SCHEMA_SQL)
          db.exec(`PRAGMA application_id = ${APPLICATION_ID}`)
          db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
          const insert = db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)')
          insert.run('schema_version', String(SCHEMA_VERSION))
          insert.run('head_seq', '0')
          insert.run('materialized_seq', '0')
          insert.run('held_paths', '[]')
          insert.run('workspace_id', io.randomId())
          insert.run('created_at', String(now))
          insert.run(REVISION_COUNTER_KEY, '0')
          db.exec('COMMIT')
        } catch (error) {
          try { db.exec('ROLLBACK') } catch { /* ignore rollback failure */ }
          throw error
        }
      } else {
        const appId = Number((db.prepare('PRAGMA application_id').get() as Record<string, unknown> | undefined)?.application_id ?? 0)
        const userVersion = Number((db.prepare('PRAGMA user_version').get() as Record<string, unknown> | undefined)?.user_version ?? 0)
        if (appId !== APPLICATION_ID) throw new EvolutionError('VAULT_FOREIGN', { file, applicationId: appId })
        if (userVersion > SCHEMA_VERSION) throw new EvolutionError('VAULT_SCHEMA_NEWER', { schema: userVersion, supported: SCHEMA_VERSION })
        let version = userVersion
        if (version >= 2 && version < SCHEMA_VERSION && !readOnly) {
          db.exec('BEGIN IMMEDIATE')
          try {
            if (version === 2) { upgradeV2ToV3(db); version = 3 }
            if (version === 3) { upgradeV3ToV4(db); version = 4 }
            if (version === 4) { upgradeV4ToV5(db); version = 5 }
            db.exec('COMMIT')
          } catch (error) {
            try { db.exec('ROLLBACK') } catch { /* ignore rollback failure */ }
            throw error
          }
          tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((row) => row.name)
        }
        if (version !== SCHEMA_VERSION) throw new EvolutionError('VAULT_CORRUPT', { reason: 'schema-version', schema: userVersion })
        for (const name of REQUIRED_TABLES) if (!tables.includes(name)) throw new EvolutionError('VAULT_CORRUPT', { reason: 'missing-table', table: name })
      }
      assertRevisionRows(db)
      return new VaultDb(io, db)
    } catch (error) {
      try { db.close() } catch { /* ignore close failure */ }
      throw error
    }
  }

  close(): void { this.db.close() }

  runTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try { this.db.exec('ROLLBACK') } catch { /* ignore rollback failure */ }
      throw error
    }
  }

  /** Run a synchronous read with BEGIN/COMMIT so every query sees one SQLite snapshot. */
  readTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try { this.db.exec('ROLLBACK') } catch { /* ignore rollback failure */ }
      throw error
    }
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value?: string } | undefined
    return row?.value === undefined ? null : String(row.value)
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  headSeq(): number { return Number(this.getMeta('head_seq') ?? '0') }
  materializedSeq(): number { return Number(this.getMeta('materialized_seq') ?? '0') }
  setHeadSeq(seq: number): void { this.setMeta('head_seq', String(seq)) }
  setMaterializedSeq(seq: number): void { this.setMeta('materialized_seq', String(seq)) }
  /** Current global revision (persistent counter; shared by A commits and B state transactions). */
  revision(): number { return readRevision(this.db) }
  /** Allocate the next global revision inside the caller's IMMEDIATE transaction. */
  nextRevision(): number { return allocateRevision(this.db) }

  heldPaths(): string[] { return parseJson<string[]>(this.getMeta('held_paths'), []) }
  setHeldPaths(paths: readonly string[]): void { this.setMeta('held_paths', canonicalJson([...new Set(paths)].sort())) }

  hasObject(blob: string): boolean {
    return this.db.prepare('SELECT 1 AS hit FROM objects WHERE blob = ?').get(blob) !== undefined
  }

  putObject(blob: string, bytes: Uint8Array, kind: string, createdAt: number): void {
    this.db.prepare('INSERT OR IGNORE INTO objects(blob, bytes, size, kind, created_at) VALUES(?, ?, ?, ?, ?)').run(blob, bytes, bytes.byteLength, kind, createdAt)
  }

  getObject(blob: string): Uint8Array | null {
    const row = this.db.prepare('SELECT bytes FROM objects WHERE blob = ?').get(blob) as { bytes?: Uint8Array | Buffer } | undefined
    if (row?.bytes === undefined) return null
    return new Uint8Array(row.bytes)
  }

  getCommit(seq: number): CommitRecord | null {
    if (seq === 0) return null
    const row = this.db.prepare('SELECT * FROM commits WHERE seq = ?').get(seq) as Record<string, unknown> | undefined
    return row ? rowToCommit(row) : null
  }

  getCommitById(id: string): CommitRecord | null {
    const row = this.db.prepare('SELECT * FROM commits WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? rowToCommit(row) : null
  }

  getHeadCommit(): CommitRecord | null {
    return this.getCommit(this.headSeq())
  }

  manifestAt(seq: number): Manifest {
    return this.getCommit(seq)?.manifest ?? { entries: [] }
  }

  getCommitGlobalRev(seq: number): number {
    if (seq === 0) return 0
    const row = this.db.prepare('SELECT global_rev FROM commits WHERE seq = ?').get(seq) as { global_rev?: unknown } | undefined
    const rev = Number(row?.global_rev)
    if (row?.global_rev == null || !Number.isSafeInteger(rev) || rev < 1) throw new EvolutionError('VAULT_CORRUPT', { reason: 'commit-global-rev', seq })
    return rev
  }

  insertCommit(record: CommitRecord, globalRev: number): void {
    this.db.prepare(
      'INSERT INTO commits(seq, id, parent_id, parent_seq, manifest, changes, actor, origin, intent, summary, reason, created_at, request_id, global_rev) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      record.seq, record.id, record.parentId, record.parentSeq, encodeManifest(record.manifest), JSON.stringify(record.changes),
      JSON.stringify(record.actor), record.origin, record.intent, record.summary, record.reason ?? null, record.createdAt, record.requestId ?? null, globalRev,
    )
  }

  listCommits(limit = 100): CommitRecord[] {
    const rows = this.db.prepare('SELECT * FROM commits ORDER BY seq DESC LIMIT ?').all(limit) as Record<string, unknown>[]
    return rows.map(rowToCommit)
  }

  listCommitHeaders(limit = 100, filter?: { readonly intent?: string; readonly beforeRev?: number }): CommitHeader[] {
    const where: string[] = []
    const args: Array<string | number> = []
    if (filter?.intent !== undefined) { where.push('c.intent = ?'); args.push(filter.intent) }
    if (filter?.beforeRev !== undefined) { where.push('c.global_rev < ?'); args.push(filter.beforeRev) }
    const rows = this.db.prepare(
      'SELECT c.seq, c.global_rev, c.id, c.parent_seq, c.intent, c.summary, c.reason, c.created_at, c.actor, p.global_rev AS parent_rev, m.meta AS tx_meta ' +
      'FROM commits c LEFT JOIN commits p ON p.seq = c.parent_seq LEFT JOIN tx_meta m ON m.commit_id = c.id' +
      (where.length === 0 ? '' : ' WHERE ' + where.join(' AND ')) + ' ORDER BY c.seq DESC LIMIT ?',
    ).all(...args, limit) as Array<Record<string, unknown>>
    return rows.map((row) => {
      const parentSeq = row.parent_seq == null ? null : Number(row.parent_seq)
      const baseRevision = parentSeq === null ? 0 : Number(row.parent_rev)
      if (parentSeq !== null && (row.parent_rev == null || !Number.isSafeInteger(baseRevision) || baseRevision < 1)) {
        throw new EvolutionError('VAULT_CORRUPT', { reason: 'commit-global-rev', seq: parentSeq })
      }
      return {
        seq: Number(row.seq), rev: Number(row.global_rev), id: String(row.id), parentSeq, baseRevision, intent: String(row.intent), summary: String(row.summary),
        ...(row.reason == null ? {} : { reason: String(row.reason) }), createdAt: Number(row.created_at), actor: parseJson<Actor>(row.actor as string, { kind: 'system' }),
        legacyMeta: row.tx_meta == null ? null : parseJson<Record<string, unknown>>(row.tx_meta as string, {}),
      }
    })
  }

  listCommitChanges(limit = 100_000): Array<{ seq: number; rev: number; id: string; changes: Change[] }> {
    const rows = this.db.prepare('SELECT seq, global_rev, id, changes FROM commits ORDER BY seq DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>
    return rows.map((row) => ({ seq: Number(row.seq), rev: Number(row.global_rev), id: String(row.id), changes: parseJson<Change[]>(row.changes as string, []) }))
  }

  /**
   * Append one event. A `legacy.state.tx` event is a B state transaction and allocates a global
   * revision in the caller's transaction (the owner may pass the already allocated rev in `payload.rev`).
   */
  appendEvent(kind: string, actor: Actor, payload: Record<string, unknown> = {}, commitId?: string, at?: number, preallocatedRev?: number): number {
    const eventAt = at ?? this.io.now()
    let stored = payload
    if (kind === 'legacy.state.tx') {
      const rev = preallocatedRev ?? this.nextRevision()
      if (!Number.isSafeInteger(rev) || rev < 1) throw new EvolutionError('VAULT_CORRUPT', { reason: 'revision-invalid', rev })
      stored = { ...payload, rev }
    }
    const result = this.db.prepare('INSERT INTO events(at, kind, actor, commit_id, payload) VALUES(?, ?, ?, ?, ?)').run(
      eventAt, kind, JSON.stringify(actor), commitId ?? null, JSON.stringify(stored),
    )
    const seq = Number(result.lastInsertRowid)
    projectStateEvent(this.db, { seq, at: eventAt, kind, payload: stored, ...(commitId === undefined ? {} : { commitId }) })
    return seq
  }

  /** Current-state projections (schema v3): reads never replay events. */
  getProjectedMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta_state WHERE key = ?').get(key) as { value?: string } | undefined
    return row?.value === undefined ? null : String(row.value)
  }

  listProjectedMeta(prefix?: string): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM meta_state ORDER BY key ASC').all() as Array<{ key: string; value: string }>
    const out: Record<string, string> = {}
    for (const row of rows) if (prefix === undefined || row.key.startsWith(prefix)) out[row.key] = String(row.value)
    return out
  }

  listUsageState(prefix?: string): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT key, window, count, meta, updated_tx, updated_rev FROM usage_state').all() as Array<Record<string, unknown>>
    return rows
      .filter((row) => prefix === undefined || String(row.key).startsWith(prefix))
      .map((row) => ({
        key: String(row.key), window: String(row.window), count: Number(row.count), meta: parseJson<unknown>(row.meta as string | null, null),
        updatedTx: row.updated_tx == null ? null : String(row.updated_tx), updatedRev: row.updated_rev == null ? null : Number(row.updated_rev),
      }))
      .sort((a, b) => `${String(a.key)}\u0000${String(a.window)}`.localeCompare(`${String(b.key)}\u0000${String(b.window)}`))
  }

  getArtifactState(id: string): Record<string, unknown> | null {
    const row = this.db.prepare('SELECT id, kind, content_hash, created_at, meta FROM artifact_state WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row === undefined ? null : { id: String(row.id), kind: String(row.kind), contentHash: String(row.content_hash), createdAt: Number(row.created_at), meta: parseJson<unknown>(row.meta as string | null, null) }
  }

  listArtifactStates(kind?: string): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT id, kind, content_hash, created_at, meta FROM artifact_state').all() as Array<Record<string, unknown>>
    return rows
      .filter((row) => kind === undefined || String(row.kind) === kind)
      .map((row) => ({ id: String(row.id), kind: String(row.kind), contentHash: String(row.content_hash), createdAt: Number(row.created_at), meta: parseJson<unknown>(row.meta as string | null, null) }))
  }

  listStateTxRecords(): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT tx_id, kind, actor, at, rev, run_id, result, base_revision FROM state_tx ORDER BY seq ASC').all() as Array<Record<string, unknown>>
    return rows.map((p) => ({
      txId: String(p.tx_id), class: 'B', kind: String(p.kind), actor: parseJson<unknown>(p.actor as string, {}), at: Number(p.at), baseRevision: Number(p.base_revision), rev: Number(p.rev),
      result: parseJson<unknown>(p.result as string, {}), proposalId: null, runId: p.run_id == null ? null : String(p.run_id), undoOf: null, migrationRef: null,
    }))
  }

  getTxMeta(commitId: string): Record<string, unknown> | null {
    const row = this.db.prepare('SELECT meta FROM tx_meta WHERE commit_id = ?').get(commitId) as { meta?: string } | undefined
    return row?.meta === undefined ? null : parseJson<Record<string, unknown>>(row.meta, {})
  }

  listEvents(limit = 100): EventRecord[] {
    const rows = this.db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      seq: Number(row.seq), at: Number(row.at), kind: String(row.kind), actor: parseJson<Actor>(row.actor as string, { kind: 'system' }),
      ...(row.commit_id == null ? {} : { commitId: String(row.commit_id) }),
      payload: parseJson<Record<string, unknown>>(row.payload as string, {}),
    })).reverse()
  }

  queryEvents(query: EventQuery = {}): EventRecord[] {
    const where: string[] = []
    const params: Array<string | number> = []
    if (query.kinds !== undefined && query.kinds.length > 0) {
      where.push(`kind IN (${query.kinds.map(() => '?').join(',')})`)
      params.push(...query.kinds)
    }
    if (query.sinceSeq !== undefined) {
      where.push('seq > ?')
      params.push(query.sinceSeq)
    }
    if (query.untilSeq !== undefined) {
      where.push('seq < ?')
      params.push(query.untilSeq)
    }
    const limit = Math.max(1, Math.min(5000, query.limit ?? 200))
    const sql = `SELECT * FROM events ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq DESC LIMIT ?`
    const rows = this.db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      seq: Number(row.seq), at: Number(row.at), kind: String(row.kind), actor: parseJson<Actor>(row.actor as string, { kind: 'system' }),
      ...(row.commit_id == null ? {} : { commitId: String(row.commit_id) }),
      payload: parseJson<Record<string, unknown>>(row.payload as string, {}),
    })).reverse()
  }

  eventSeq(): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM events').get() as { seq?: number } | undefined
    return Number(row?.seq ?? 0)
  }

  countEvents(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count?: number } | undefined
    return Number(row?.count ?? 0)
  }

  insertProposal(record: ProposalRecord): void {
    this.db.prepare(
      'INSERT INTO proposals(id, base, changes, intent, summary, reason, actor, origin, policy, state, expires_at, created_at, decided_at, decided_by, commit_id, decided_reason) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      record.id, record.base, JSON.stringify(record.changes), record.intent, record.summary, record.reason ?? null,
      JSON.stringify(record.actor), record.origin, JSON.stringify(record.policy), record.state, record.expiresAt, record.createdAt,
      record.decidedAt ?? null, record.decidedBy === undefined ? null : JSON.stringify(record.decidedBy), record.commitId ?? null, record.decidedReason ?? null,
    )
  }

  getProposal(id: string): ProposalRecord | null {
    const row = this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? rowToProposal(row) : null
  }

  listProposals(state?: ProposalState): ProposalRecord[] {
    const rows = state === undefined
      ? this.db.prepare('SELECT * FROM proposals ORDER BY created_at ASC').all()
      : this.db.prepare('SELECT * FROM proposals WHERE state = ? ORDER BY created_at ASC').all(state)
    return (rows as Array<Record<string, unknown>>).map(rowToProposal)
  }

  updateProposal(id: string, patch: { state: ProposalState; decidedAt?: number; decidedBy?: Actor; commitId?: string; decidedReason?: string }): boolean {
    const result = this.db.prepare("UPDATE proposals SET state = ?, decided_at = ?, decided_by = ?, commit_id = ?, decided_reason = ? WHERE id = ? AND state = 'pending'").run(
      patch.state, patch.decidedAt ?? null, patch.decidedBy === undefined ? null : JSON.stringify(patch.decidedBy), patch.commitId ?? null, patch.decidedReason ?? null, id,
    )
    return result.changes > 0
  }

  /** All persisted read evidence for one actor key (G4a façade resource view). */
  listEvidence(actor: string): ReadEvidence[] {
    const rows = this.db.prepare('SELECT * FROM read_evidence WHERE actor = ? ORDER BY at ASC, resource ASC, blob ASC').all(actor) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      actor: String(row.actor), resource: String(row.resource), blob: String(row.blob), via: String(row.via), at: Number(row.at), lastSeq: Number(row.last_seq), count: Number(row.count),
    }))
  }

  getEvidence(actor: string, resource: string, blob: string): ReadEvidence | null {
    const row = this.db.prepare('SELECT * FROM read_evidence WHERE actor = ? AND resource = ? AND blob = ?').get(actor, resource, blob) as Record<string, unknown> | undefined
    if (!row) return null
    return { actor: String(row.actor), resource: String(row.resource), blob: String(row.blob), via: String(row.via), at: Number(row.at), lastSeq: Number(row.last_seq), count: Number(row.count) }
  }

  hasEvidenceForBlob(actor: string, blob: string): boolean {
    const row = this.db.prepare("SELECT 1 AS found FROM read_evidence WHERE actor = ? AND blob = ? AND resource != '' LIMIT 1").get(actor, blob)
    return row !== undefined
  }

  recordEvidence(actor: string, resource: string, blob: string, via: string, seq: number): void {
    const existing = this.getEvidence(actor, resource, blob)
    if (existing === null) {
      this.db.prepare('INSERT INTO read_evidence(actor, resource, blob, via, at, last_seq, count) VALUES(?, ?, ?, ?, ?, ?, 1)').run(actor, resource, blob, via, this.io.now(), seq)
    } else {
      this.db.prepare('UPDATE read_evidence SET via = ?, at = ?, last_seq = ?, count = count + 1 WHERE actor = ? AND resource = ? AND blob = ?').run(via, this.io.now(), seq, actor, resource, blob)
    }
  }

  getRequest(requestId: string): { action: string; result: unknown; payloadHash: string | null } | null {
    const row = this.db.prepare('SELECT action, result, payload_hash FROM requests WHERE request_id = ?').get(requestId) as { action?: string; result?: string; payload_hash?: string | null } | undefined
    return row?.action === undefined ? null : { action: row.action, result: parseJson<unknown>(row.result, null), payloadHash: row.payload_hash ?? null }
  }

  setRequest(requestId: string, action: string, result: unknown, payloadHash: string): void {
    this.db.prepare('INSERT INTO requests(request_id, action, result, payload_hash, created_at) VALUES(?, ?, ?, ?, ?)').run(requestId, action, JSON.stringify(result), payloadHash, this.io.now())
  }

  insertRun(record: RunRecord): void {
    this.db.prepare(
      'INSERT INTO runs(id, kind, status, actor, origin, session_id, timeout_at, trigger, input, result, proposal_ids, child_session_id, created_at, finished_at, error) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      record.id, record.kind, record.status, JSON.stringify(record.actor), record.origin ?? null, record.sessionId ?? null, record.timeoutAt ?? null, record.trigger ?? null,
      record.input === undefined ? null : JSON.stringify(record.input), record.result === undefined ? null : JSON.stringify(record.result),
      record.proposalIds === undefined ? null : JSON.stringify(record.proposalIds), record.childSessionId ?? null,
      record.createdAt, record.finishedAt ?? null, record.error === undefined ? null : JSON.stringify(record.error),
    )
  }

  getRun(id: string): RunRecord | null {
    const row = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row === undefined ? null : rowToRun(row)
  }

  listRuns(limit = 100): RunRecord[] {
    const rows = this.db.prepare('SELECT * FROM runs ORDER BY created_at DESC, rowid DESC LIMIT ?').all(Math.max(0, Math.floor(limit))) as Record<string, unknown>[]
    return rows.map(rowToRun)
  }

  updateRun(id: string, patch: Partial<RunRecord>): RunRecord {
    const current = this.getRun(id)
    if (current === null) throw new EvolutionError('NOT_FOUND', { runId: id })
    const next: RunRecord = { ...current, ...patch }
    this.db.prepare(
      'UPDATE runs SET kind = ?, status = ?, actor = ?, origin = ?, session_id = ?, timeout_at = ?, trigger = ?, input = ?, result = ?, proposal_ids = ?, child_session_id = ?, created_at = ?, finished_at = ?, error = ? WHERE id = ?',
    ).run(
      next.kind, next.status, JSON.stringify(next.actor), next.origin ?? null, next.sessionId ?? null, next.timeoutAt ?? null, next.trigger ?? null,
      next.input === undefined ? null : JSON.stringify(next.input), next.result === undefined ? null : JSON.stringify(next.result),
      next.proposalIds === undefined ? null : JSON.stringify(next.proposalIds), next.childSessionId ?? null,
      next.createdAt, next.finishedAt ?? null, next.error === undefined ? null : JSON.stringify(next.error), id,
    )
    return next
  }

  /**
   * Conditionally reap one expired running row: only `status = 'running'` rows whose lease is set and `< at` change; a row that
   * already completed/terminated or was renewed is left untouched (returns null). Callers run it inside a write transaction.
   */
  interruptRunIfExpired(id: string, at: number): RunRecord | null {
    const result = this.db.prepare(
      "UPDATE runs SET status = 'interrupted', finished_at = ?, error = ? WHERE id = ? AND status = 'running' AND timeout_at IS NOT NULL AND timeout_at < ?",
    ).run(at, JSON.stringify({ reason: 'lease-expired' }), id, at)
    return result.changes === 0 ? null : this.getRun(id)
  }

  findRunningRunByChildSession(childSessionId: string): RunRecord | null {
    const row = this.db.prepare("SELECT * FROM runs WHERE status = 'running' AND child_session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(childSessionId) as Record<string, unknown> | undefined
    return row === undefined ? null : rowToRun(row)
  }

}
