import { EvolutionError } from '../shared/error.ts'
import { canonicalJson, decodeManifest, encodeManifest } from '../shared/codec.ts'
import type {
  Actor, Change, CommitRecord, EventRecord, Manifest, Origin, ProposalRecord, ProposalState, ReadEvidence, RunRecord,
} from '../shared/model.ts'
import type { SqliteDatabase, VaultIo } from '../platform/io.ts'
import { APPLICATION_ID, REQUIRED_TABLES, SCHEMA_SQL, SCHEMA_VERSION } from './schema.ts'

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
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((row) => row.name)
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
        if (userVersion !== SCHEMA_VERSION) throw new EvolutionError('VAULT_CORRUPT', { reason: 'schema-version', schema: userVersion })
        for (const name of REQUIRED_TABLES) if (!tables.includes(name)) throw new EvolutionError('VAULT_CORRUPT', { reason: 'missing-table', table: name })
      }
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

  getCommitByRequest(requestId: string): CommitRecord | null {
    const row = this.db.prepare('SELECT * FROM commits WHERE request_id = ?').get(requestId) as Record<string, unknown> | undefined
    return row ? rowToCommit(row) : null
  }

  getHeadCommit(): CommitRecord | null {
    return this.getCommit(this.headSeq())
  }

  manifestAt(seq: number): Manifest {
    return this.getCommit(seq)?.manifest ?? { entries: [] }
  }

  insertCommit(record: CommitRecord): void {
    this.db.prepare(
      'INSERT INTO commits(seq, id, parent_id, parent_seq, manifest, changes, actor, origin, intent, summary, reason, created_at, request_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      record.seq, record.id, record.parentId, record.parentSeq, encodeManifest(record.manifest), JSON.stringify(record.changes),
      JSON.stringify(record.actor), record.origin, record.intent, record.summary, record.reason ?? null, record.createdAt, record.requestId ?? null,
    )
  }

  listCommits(limit = 100): CommitRecord[] {
    const rows = this.db.prepare('SELECT * FROM commits ORDER BY seq DESC LIMIT ?').all(limit) as Record<string, unknown>[]
    return rows.map(rowToCommit)
  }

  appendEvent(kind: string, actor: Actor, payload: Record<string, unknown> = {}, commitId?: string, at?: number): number {
    const result = this.db.prepare('INSERT INTO events(at, kind, actor, commit_id, payload) VALUES(?, ?, ?, ?, ?)').run(
      at ?? this.io.now(), kind, JSON.stringify(actor), commitId ?? null, JSON.stringify(payload),
    )
    return Number(result.lastInsertRowid)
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
    const rows = this.db.prepare('SELECT * FROM read_evidence WHERE actor = ? ORDER BY at ASC, blob ASC').all(actor) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      actor: String(row.actor), blob: String(row.blob), via: String(row.via), at: Number(row.at), lastSeq: Number(row.last_seq), count: Number(row.count),
    }))
  }

  getEvidence(actor: string, blob: string): ReadEvidence | null {
    const row = this.db.prepare('SELECT * FROM read_evidence WHERE actor = ? AND blob = ?').get(actor, blob) as Record<string, unknown> | undefined
    if (!row) return null
    return { actor: String(row.actor), blob: String(row.blob), via: String(row.via), at: Number(row.at), lastSeq: Number(row.last_seq), count: Number(row.count) }
  }

  recordEvidence(actor: string, blob: string, via: string, seq: number): void {
    const existing = this.getEvidence(actor, blob)
    if (existing === null) {
      this.db.prepare('INSERT INTO read_evidence(actor, blob, via, at, last_seq, count) VALUES(?, ?, ?, ?, ?, 1)').run(actor, blob, via, this.io.now(), seq)
    } else {
      this.db.prepare('UPDATE read_evidence SET via = ?, at = ?, last_seq = ?, count = count + 1 WHERE actor = ? AND blob = ?').run(via, this.io.now(), seq, actor, blob)
    }
  }

  getRequest(requestId: string): { action: string; result: unknown } | null {
    const row = this.db.prepare('SELECT action, result FROM requests WHERE request_id = ?').get(requestId) as { action?: string; result?: string } | undefined
    return row?.action === undefined ? null : { action: row.action, result: parseJson<unknown>(row.result, null) }
  }

  setRequest(requestId: string, action: string, result: unknown): void {
    this.db.prepare('INSERT OR IGNORE INTO requests(request_id, action, result, created_at) VALUES(?, ?, ?, ?)').run(requestId, action, JSON.stringify(result), this.io.now())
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

  findRunningRunByChildSession(childSessionId: string): RunRecord | null {
    const row = this.db.prepare("SELECT * FROM runs WHERE status = 'running' AND child_session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(childSessionId) as Record<string, unknown> | undefined
    return row === undefined ? null : rowToRun(row)
  }

  pruneHistory(keep: number, maxAgeDays: number | null, now: number): { prunedCommits: number; deletedObjects: number } {
    const rows = this.db.prepare('SELECT seq, created_at FROM commits ORDER BY seq DESC').all() as Array<{ seq: number; created_at: number }>
    if (rows.length === 0) return { prunedCommits: 0, deletedObjects: 0 }
    const keepCount = Math.max(2, Math.floor(keep))
    const ageCutoff = maxAgeDays === null ? Number.NEGATIVE_INFINITY : now - maxAgeDays * 86_400_000
    let retained = rows.filter((row, index) => index < keepCount && Number(row.created_at) >= ageCutoff)
    if (retained.length < 2) {
      const retainedIds = new Set(retained.map((row) => Number(row.seq)))
      for (const row of rows) {
        if (retainedIds.size >= 2) break
        if (!retainedIds.has(Number(row.seq))) {
          retained.push(row)
          retainedIds.add(Number(row.seq))
        }
      }
    }
    const retainedSet = new Set(retained.map((row) => Number(row.seq)))
    const toDelete = rows.filter((row) => !retainedSet.has(Number(row.seq))).map((row) => Number(row.seq))
    const referenced = new Set<string>()
    for (const seq of retainedSet) {
      const manifest = this.manifestAt(seq)
      for (const entry of manifest.entries) referenced.add(entry.blob)
    }
    const proposals = this.db.prepare("SELECT changes FROM proposals WHERE state = 'pending'").all() as Array<{ changes: string }>
    for (const proposal of proposals) {
      for (const change of parseJson<Change[]>(proposal.changes, [])) {
        if ((change.op === 'put' || change.op === 'move') && change.blob !== undefined) referenced.add(change.blob)
      }
    }
    let deletedObjects = 0
    if (toDelete.length > 0) {
      const placeholders = toDelete.map(() => '?').join(',')
      this.db.prepare(`DELETE FROM commits WHERE seq IN (${placeholders})`).run(...toDelete)
      const objects = this.db.prepare('SELECT blob, created_at FROM objects').all() as Array<{ blob: string; created_at: number }>
      const removeObject = this.db.prepare('DELETE FROM objects WHERE blob = ?')
      for (const object of objects) {
        if (!referenced.has(object.blob) && Number(object.created_at) < now - 60_000) {
          removeObject.run(object.blob)
          deletedObjects += 1
        }
      }
    }
    return { prunedCommits: toDelete.length, deletedObjects }
  }

  pruneEvents(maxAgeDays: number, maxCount: number, now: number): { pruned: number } {
    const rows = this.db.prepare('SELECT seq, at FROM events ORDER BY seq DESC').all() as Array<{ seq: number; at: number }>
    if (rows.length === 0) return { pruned: 0 }
    const cutoff = now - maxAgeDays * 86_400_000
    const keepIds = new Set<number>()
    for (let index = 0; index < rows.length && index < maxCount; index += 1) {
      const row = rows[index]!
      if (Number(row.at) >= cutoff) keepIds.add(Number(row.seq))
    }
    const toDelete = rows.filter((row) => !keepIds.has(Number(row.seq))).map((row) => Number(row.seq))
    if (toDelete.length === 0) return { pruned: 0 }
    // Keep an aggregate snapshot before pruning raw events so later diagnostics do not jump.
    const counts = this.db.prepare('SELECT kind, COUNT(*) AS count FROM events GROUP BY kind').all() as Array<{ kind: string; count: number }>
    const snapshot = { at: now, counts: Object.fromEntries(counts.map((row) => [row.kind, Number(row.count)])) }
    this.db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('event_snapshot', JSON.stringify(snapshot))
    const placeholders = toDelete.map(() => '?').join(',')
    this.db.prepare(`DELETE FROM events WHERE seq IN (${placeholders})`).run(...toDelete)
    return { pruned: toDelete.length }
  }

  pruneRuns(keep: number, maxAgeDays: number, now: number): { pruned: number } {
    const rows = this.db.prepare('SELECT id, created_at FROM runs ORDER BY created_at DESC').all() as Array<{ id: string; created_at: number }>
    if (rows.length === 0) return { pruned: 0 }
    const cutoff = now - maxAgeDays * 86_400_000
    const keepIds = new Set<string>()
    for (let index = 0; index < rows.length && index < Math.max(1, keep); index += 1) {
      const row = rows[index]!
      if (Number(row.created_at) >= cutoff) keepIds.add(String(row.id))
    }
    const toDelete = rows.filter((row) => !keepIds.has(String(row.id))).map((row) => String(row.id))
    if (toDelete.length === 0) return { pruned: 0 }
    const placeholders = toDelete.map(() => '?').join(',')
    this.db.prepare(`DELETE FROM runs WHERE id IN (${placeholders})`).run(...toDelete)
    return { pruned: toDelete.length }
  }
}
