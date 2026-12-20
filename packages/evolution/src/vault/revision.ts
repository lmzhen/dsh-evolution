/** Schema v5 single global revision: one durable counter shared by A commits and B state transactions. */
import { EvolutionError } from '../shared/error.ts'
import type { SqliteDatabase } from '../platform/io.ts'
import { SCHEMA_VERSION } from './schema.ts'

export const REVISION_COUNTER_KEY = 'revision_counter'

function corrupt(reason: string, detail: Record<string, unknown> = {}): EvolutionError {
  return new EvolutionError('VAULT_CORRUPT', { reason, ...detail })
}

function parseCounter(raw: unknown): number {
  if (typeof raw !== 'string' || !/^(0|[1-9][0-9]*)$/.test(raw)) throw corrupt('revision-counter', { value: raw ?? null })
  const value = Number(raw)
  if (!Number.isSafeInteger(value)) throw corrupt('revision-counter', { value: raw })
  return value
}

/** Current global revision from the single persistent allocator (never derived from row counts or sequences). */
export function readRevision(db: SqliteDatabase): number {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(REVISION_COUNTER_KEY) as { value?: unknown } | undefined
  return parseCounter(row?.value)
}

/** Allocate the next global revision; callers must hold an IMMEDIATE transaction so rollback does not consume a number. */
export function allocateRevision(db: SqliteDatabase): number {
  const current = readRevision(db)
  if (current >= Number.MAX_SAFE_INTEGER) throw corrupt('revision-overflow', { current })
  const next = current + 1
  db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(String(next), REVISION_COUNTER_KEY)
  return next
}

function columns(db: SqliteDatabase, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>).map((column) => String(column.name))
}

interface TimelineItem {
  readonly anchor: number
  readonly tier: number
  readonly seq: number
  readonly target: 'commit' | 'state'
}

/**
 * One-time v4 -> v5 upgrade. MUST run inside the caller's IMMEDIATE transaction.
 * Event order (events.seq) anchors every persisted A commit by commit_id and every B state_tx
 * by its legacy.state.tx event; commits without any event are merged by commits.seq directly
 * after the nearest previous anchored commit. Every item gets 1..N in that deterministic order.
 */
export function upgradeV4ToV5(db: SqliteDatabase): void {
  if (columns(db, 'commits').includes('global_rev')) throw corrupt('revision-migration-column-present')
  db.exec('ALTER TABLE commits ADD COLUMN global_rev INTEGER')
  const commits = (db.prepare('SELECT seq, id FROM commits ORDER BY seq ASC').all() as Array<Record<string, unknown>>).map((row) => ({ seq: Number(row.seq), id: String(row.id) }))
  const commitSeqs = new Map<string, number>()
  for (const commit of commits) {
    if (!Number.isSafeInteger(commit.seq) || commit.seq <= 0 || commitSeqs.has(commit.id)) throw corrupt('revision-migration-commit', { seq: commit.seq, id: commit.id })
    commitSeqs.set(commit.id, commit.seq)
  }
  const states = (db.prepare('SELECT seq, tx_id FROM state_tx ORDER BY seq ASC').all() as Array<Record<string, unknown>>).map((row) => ({ seq: Number(row.seq), txId: String(row.tx_id) }))
  const stateBySeq = new Map<number, string>()
  const stateByTx = new Map<string, number>()
  for (const state of states) {
    if (!Number.isSafeInteger(state.seq) || state.seq <= 0 || stateByTx.has(state.txId) || stateBySeq.has(state.seq)) throw corrupt('revision-migration-state-tx', { seq: state.seq, txId: state.txId })
    stateBySeq.set(state.seq, state.txId)
    stateByTx.set(state.txId, state.seq)
  }
  const commitAnchor = new Map<number, number>()
  const commitEvents = db.prepare('SELECT seq, commit_id FROM events WHERE commit_id IS NOT NULL ORDER BY seq ASC').all() as Array<Record<string, unknown>>
  for (const row of commitEvents) {
    const commitSeq = commitSeqs.get(String(row.commit_id))
    if (commitSeq === undefined || commitAnchor.has(commitSeq)) continue
    commitAnchor.set(commitSeq, Number(row.seq))
  }
  const stateAnchor = new Map<number, number>()
  const stateEvents = db.prepare("SELECT seq, payload FROM events WHERE kind = 'legacy.state.tx' ORDER BY seq ASC").all() as Array<Record<string, unknown>>
  for (const row of stateEvents) {
    const seq = Number(row.seq)
    let parsed: unknown
    try { parsed = JSON.parse(String(row.payload)) } catch { throw corrupt('revision-migration-state-event', { seq }) }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw corrupt('revision-migration-state-event', { seq })
    const payload = parsed as Record<string, unknown>
    const txId = typeof payload.txId === 'string' ? payload.txId : null
    const stateSeq = txId === null ? undefined : stateByTx.get(txId)
    if (txId === null || stateSeq === undefined || stateSeq !== seq || stateAnchor.has(stateSeq)) throw corrupt('revision-migration-state-event', { seq, txId })
    stateAnchor.set(stateSeq, seq)
  }
  if (stateAnchor.size !== states.length) throw corrupt('revision-migration-state-tx-unanchored', { stateTxs: states.length, anchored: stateAnchor.size })
  let previousAnchor = -1
  for (const commit of commits) {
    const anchor = commitAnchor.get(commit.seq)
    if (anchor === undefined) continue
    if (!Number.isSafeInteger(anchor) || anchor <= previousAnchor) throw corrupt('revision-migration-order', { commitSeq: commit.seq, anchor, previousAnchor })
    previousAnchor = anchor
  }
  const items: TimelineItem[] = []
  let previous: number | null = null
  for (const commit of commits) {
    const anchor = commitAnchor.get(commit.seq)
    if (anchor !== undefined) {
      items.push({ anchor, tier: 0, seq: commit.seq, target: 'commit' })
      previous = anchor
    } else {
      items.push({ anchor: previous ?? 0, tier: 1, seq: commit.seq, target: 'commit' })
    }
  }
  for (const state of states) items.push({ anchor: stateAnchor.get(state.seq)!, tier: 0, seq: state.seq, target: 'state' })
  items.sort((left, right) => left.anchor - right.anchor || left.tier - right.tier || left.seq - right.seq)
  const setCommitRev = db.prepare('UPDATE commits SET global_rev = ? WHERE seq = ?')
  const setStateRev = db.prepare('UPDATE state_tx SET rev = ? WHERE seq = ?')
  const stateRevs = new Map<string, number>()
  for (const [index, item] of items.entries()) {
    const rev = index + 1
    if (item.target === 'commit') setCommitRev.run(rev, item.seq)
    else {
      setStateRev.run(rev, item.seq)
      stateRevs.set(stateBySeq.get(item.seq)!, rev)
    }
  }
  const nulls = db.prepare('SELECT COUNT(*) AS count FROM commits WHERE global_rev IS NULL').get() as { count?: number } | undefined
  if (Number(nulls?.count ?? 0) !== 0) throw corrupt('revision-migration-commit', { nulls: Number(nulls?.count ?? 0) })
  db.exec('CREATE UNIQUE INDEX commits_global_rev ON commits(global_rev)')
  backfillDerivedRevs(db, stateRevs)
  const setMeta = db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  setMeta.run(REVISION_COUNTER_KEY, String(items.length))
  setMeta.run('schema_version', String(SCHEMA_VERSION))
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
}

/** Rewrite projections that cached a B transaction's local rev: usage_state.updated_rev and dedupe receipts in meta_state. */
function backfillDerivedRevs(db: SqliteDatabase, stateRevs: ReadonlyMap<string, number>): void {
  const usageRows = db.prepare('SELECT key, window, updated_tx, updated_rev FROM usage_state').all() as Array<Record<string, unknown>>
  const setUsageRev = db.prepare('UPDATE usage_state SET updated_rev = ? WHERE key = ? AND window = ?')
  for (const row of usageRows) {
    const label = { key: String(row.key), window: String(row.window) }
    if (row.updated_tx == null) {
      // A legacy local rev without an owning state tx cannot be mapped; never leave it mixed with the global sequence.
      if (row.updated_rev != null) throw corrupt('revision-migration-usage-owner', label)
      continue
    }
    const rev = stateRevs.get(String(row.updated_tx))
    if (rev === undefined) throw corrupt('revision-migration-usage-owner', { ...label, updatedTx: String(row.updated_tx) })
    if (row.updated_rev !== rev) setUsageRev.run(rev, label.key, label.window)
  }
  // Deduplicated B receipts persist { txId, rev } in meta_state; their stored rev must also move to the global sequence.
  const dedupeRows = db.prepare("SELECT key, value FROM meta_state WHERE key LIKE 'state.dedupe.%'").all() as Array<Record<string, unknown>>
  const setDedupe = db.prepare('UPDATE meta_state SET value = ? WHERE key = ?')
  for (const row of dedupeRows) {
    let parsed: unknown
    try { parsed = JSON.parse(String(row.value)) } catch { continue }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue
    const record = parsed as { txId?: unknown; rev?: unknown }
    if (typeof record.txId !== 'string' || typeof record.rev !== 'number') continue
    const rev = stateRevs.get(record.txId)
    if (rev === undefined) throw corrupt('revision-migration-dedupe', { key: String(row.key), txId: record.txId })
    if (record.rev !== rev) setDedupe.run(JSON.stringify({ ...record, rev }), String(row.key))
  }
}

/** Open-time invariant check for v5 files: counter equals allocated rows and every rev is unique/in range. */
export function assertRevisionRows(db: SqliteDatabase): void {
  const counter = readRevision(db)
  const count = (sql: string): number => Number((db.prepare(sql).get() as { count?: number } | undefined)?.count ?? 0)
  const commits = count('SELECT COUNT(*) AS count FROM commits')
  const states = count('SELECT COUNT(*) AS count FROM state_tx')
  if (commits + states !== counter) throw corrupt('revision-count', { counter, commits, states })
  const badCommit = db.prepare('SELECT seq FROM commits WHERE global_rev IS NULL OR global_rev < 1 OR global_rev > ? LIMIT 1').get(counter) as { seq?: number } | undefined
  if (badCommit !== undefined) throw corrupt('revision-commit', { seq: badCommit.seq ?? null, counter })
  const duplicate = db.prepare('SELECT global_rev FROM commits GROUP BY global_rev HAVING COUNT(*) > 1 LIMIT 1').get() as { global_rev?: number } | undefined
  if (duplicate !== undefined) throw corrupt('revision-commit-duplicate', { rev: duplicate.global_rev ?? null })
  const badState = db.prepare('SELECT seq FROM state_tx WHERE rev < 1 OR rev > ? LIMIT 1').get(counter) as { seq?: number } | undefined
  if (badState !== undefined) throw corrupt('revision-state-tx', { seq: badState.seq ?? null, counter })
  const duplicateState = db.prepare('SELECT rev FROM state_tx GROUP BY rev HAVING COUNT(*) > 1 LIMIT 1').get() as { rev?: number } | undefined
  if (duplicateState !== undefined) throw corrupt('revision-state-duplicate', { rev: duplicateState.rev ?? null })
  const collision = db.prepare('SELECT global_rev AS rev FROM commits c WHERE EXISTS (SELECT 1 FROM state_tx s WHERE s.rev = c.global_rev) LIMIT 1').get() as { rev?: number } | undefined
  if (collision !== undefined) throw corrupt('revision-collision', { rev: collision.rev ?? null })
}
