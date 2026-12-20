/** Reconstruct the legacy 1.0 A-transaction chain as E2 commits while preserving the final imported manifest. */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EvolutionError } from '../shared/error.ts'
import { canonicalJson, makeEntry, manifestFromEntries, utf8 } from '../shared/codec.ts'
import type { Actor, Change, CommitRecord, Entry, Manifest, Origin } from '../shared/model.ts'
import { normalizeAttrs, normalizeLogicalPath } from '../shared/path-rules.ts'
import type { Vault } from '../vault/vault.ts'

const OLD_APPLICATION_ID = 0x45564f4c

export interface V1HistoryImportReport {
  readonly imported: boolean
  readonly commits: number
  readonly reason?: string
}

interface OldTxRow {
  readonly tx_id: string
  readonly kind: string
  readonly actor_type: string
  readonly actor_id: string | null
  readonly at: number
  readonly result_json: string | null
}

interface OldOpRow {
  readonly op: 'write' | 'delete'
  readonly path: string
  readonly before_hash: string | null
  readonly before_mode?: number | null
  readonly before_attrs?: string | null
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasTable(db: DatabaseSync, table: string): boolean {
  return (db.prepare('PRAGMA table_info(' + table + ')').all() as Array<{ name?: string }>).length > 0
}

function actorOf(type: string, id: string | null): Actor {
  if (type === 'user') return { kind: 'human', ...(id === null ? {} : { id }) }
  if (type === 'system' || type === 'migration') return { kind: 'system', ...(id === null ? {} : { id }) }
  if (type === 'external') return { kind: 'external', ...(id === null ? {} : { id }) }
  if (type === 'agent') return { kind: 'job', ...(id === null ? {} : { id, jobId: id }) }
  return { kind: 'model', ...(id === null ? {} : { id, sessionId: id }) }
}

function originOf(actor: Actor, kind: string): Origin {
  if (actor.kind === 'system') return 'migration'
  if (actor.kind === 'human') return 'ui'
  if (actor.kind === 'external') return 'reconcile'
  if (kind.startsWith('migration')) return 'migration'
  return 'tool'
}

function mapPath(path: string, selectedArchiveDirs: ReadonlySet<string>): string | null {
  const parts = path.split('/')
  if (parts[0] === 'markers') return null
  let mapped: string
  if (parts[0] === 'skills' || parts[0] === 'memory') mapped = path
  else if (parts[0] !== 'archive' || parts.length < 3) return null
  else {
    if (parts.length === 3 && parts[2]!.startsWith('.archive-')) return null
    const dir = parts[1]!
    if (!selectedArchiveDirs.has(dir)) return null
    mapped = path
  }
  try { return normalizeLogicalPath(mapped) } catch { return null }
}

function attrsKey(attrs: Entry['attrs']): string {
  return JSON.stringify(normalizeAttrs(attrs) ?? {})
}

function diffMaps(before: ReadonlyMap<string, Entry>, after: ReadonlyMap<string, Entry>): Change[] {
  const changes: Change[] = []
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const b = before.get(path)
    const a = after.get(path)
    if (b === undefined && a !== undefined) {
      changes.push({ op: 'put', path, blob: a.blob, ...(a.attrs === undefined ? {} : { attrs: a.attrs }), ...(a.mode === undefined ? {} : { mode: a.mode }) })
    } else if (b !== undefined && a === undefined) {
      changes.push({ op: 'delete', path })
    } else if (b !== undefined && a !== undefined) {
      if (b.blob !== a.blob || b.mode !== a.mode) {
        changes.push({ op: 'put', path, blob: a.blob, ...(a.attrs === undefined ? {} : { attrs: a.attrs }), ...(a.mode === undefined ? {} : { mode: a.mode }) })
      } else if (attrsKey(b.attrs) !== attrsKey(a.attrs)) {
        changes.push({ op: 'setAttrs', path, attrs: a.attrs ?? {} })
      }
    }
  }
  return changes
}

function summaryOf(tx: OldTxRow): { summary: string; reason?: string } {
  let summary = tx.kind
  let reason: string | undefined
  if (tx.result_json !== null && tx.result_json !== '') {
    try {
      const parsed: unknown = JSON.parse(tx.result_json)
      if (plain(parsed)) {
        if (typeof parsed.summary === 'string') summary = parsed.summary
        else if (typeof parsed.title === 'string') summary = parsed.title
        if (typeof parsed.rationale === 'string') reason = parsed.rationale
        else if (typeof parsed.reason === 'string') reason = parsed.reason
      }
    } catch { /* legacy result JSON is advisory */ }
  }
  return { summary, ...(reason === undefined ? {} : { reason }) }
}

function historicalAttrs(raw: string | null | undefined): Entry['attrs'] {
  if (typeof raw !== 'string' || raw === '') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    return plain(parsed) ? normalizeAttrs(parsed as Entry['attrs']) : undefined
  } catch { return undefined }
}

function reverseStates(finalEntries: readonly Entry[], txs: readonly OldTxRow[], ops: ReadonlyMap<string, OldOpRow[]>, selectedArchiveDirs: ReadonlySet<string>): Array<Map<string, Entry>> {
  const finalMap = new Map(finalEntries.map((entry) => [entry.path, entry]))
  const states: Array<Map<string, Entry>> = new Array(txs.length + 1)
  let current = new Map(finalMap)
  states[txs.length] = current
  for (let index = txs.length - 1; index >= 0; index -= 1) {
    const next = new Map(current)
    for (const op of ops.get(txs[index]!.tx_id) ?? []) {
      const mapped = mapPath(op.path, selectedArchiveDirs)
      if (mapped === null) continue
      if (op.op === 'write') {
        if (op.before_hash === null) next.delete(mapped)
        else {
          const attrs = historicalAttrs(op.before_attrs)
          const mode = typeof op.before_mode === 'number' && Number.isInteger(op.before_mode) && op.before_mode >= 0 && op.before_mode <= 0o777 ? op.before_mode : undefined
          next.set(mapped, makeEntry(mapped, op.before_hash, attrs, mode))
        }
      } else if (op.before_hash !== null) {
        const attrs = historicalAttrs(op.before_attrs)
        const mode = typeof op.before_mode === 'number' && Number.isInteger(op.before_mode) && op.before_mode >= 0 && op.before_mode <= 0o777 ? op.before_mode : undefined
        next.set(mapped, makeEntry(mapped, op.before_hash, attrs, mode))
      }
    }
    current = next
    states[index] = current
  }
  return states
}

function loadHistoricalBlobs(vault: Vault, db: DatabaseSync, states: ReadonlyArray<ReadonlyMap<string, Entry>>): boolean {
  const statement = db.prepare('SELECT text, bytes FROM content WHERE hash = ?')
  for (const state of states) {
    for (const entry of state.values()) {
      if (vault.db.hasObject(entry.blob)) continue
      const content = statement.get(entry.blob) as { text?: string | null; bytes?: Uint8Array | Buffer | null } | undefined
      if (content === undefined) return false
      const bytes = typeof content.text === 'string' ? utf8(content.text) : content.bytes == null ? null : new Uint8Array(content.bytes)
      if (bytes === null || vault.io.hash(bytes) !== entry.blob) return false
      vault.putBlob(bytes, 'blob')
    }
  }
  return true
}

export async function importV1History(vault: Vault, sourceHome: string, finalManifest: Manifest): Promise<V1HistoryImportReport> {
  const file = join(sourceHome, 'home.db')
  let db: DatabaseSync
  try { db = new DatabaseSync(file, { readOnly: true }) } catch (error) {
    throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, cause: error instanceof Error ? error.message : String(error) })
  }
  try {
    const appId = Number((db.prepare('PRAGMA application_id').get() as Record<string, unknown> | undefined)?.application_id ?? 0)
    const version = Number((db.prepare('PRAGMA user_version').get() as Record<string, unknown> | undefined)?.user_version ?? 0)
    if (appId !== OLD_APPLICATION_ID || version !== 1) throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, applicationId: appId, version })
    if (!hasTable(db, 'tx') || !hasTable(db, 'tx_op')) return { imported: false, commits: 0, reason: 'no-tx-history' }
    const txs = db.prepare("SELECT tx_id, kind, actor_type, actor_id, at, result_json FROM tx WHERE \"class\" = 'A' ORDER BY rev, tx_id").all() as unknown as OldTxRow[]
    if (txs.length === 0) return { imported: false, commits: 0, reason: 'no-history' }
    const selectedArchiveDirs = new Set<string>()
    for (const entry of finalManifest.entries) {
      if (!entry.path.startsWith('archive/')) continue
      const dir = entry.path.split('/')[1]
      if (dir !== undefined && dir !== '') selectedArchiveDirs.add(dir)
    }
    const opColumns = (db.prepare('PRAGMA table_info(tx_op)').all() as Array<{ name?: string }>).map((column) => column.name)
    const beforeMode = opColumns.includes('before_mode') ? 'before_mode' : 'NULL AS before_mode'
    const beforeAttrs = opColumns.includes('before_attrs') ? 'before_attrs' : 'NULL AS before_attrs'
    const opStatement = db.prepare(`SELECT op, path, before_hash, ${beforeMode}, ${beforeAttrs} FROM tx_op WHERE tx_id = ? ORDER BY seq DESC`)
    const ops = new Map<string, OldOpRow[]>()
    for (const tx of txs) ops.set(tx.tx_id, opStatement.all(tx.tx_id) as unknown as OldOpRow[])
    const states = reverseStates(finalManifest.entries, txs, ops, selectedArchiveDirs)
    if (!loadHistoricalBlobs(vault, db, states)) return { imported: false, commits: 0, reason: 'history-content-missing' }
    const commits: CommitRecord[] = []
    let previousMap = new Map<string, Entry>()
    let previousId: string | null = null
    let previousSeq: number | null = null
    const push = (map: Map<string, Entry>, actor: Actor, origin: Origin, intent: string, summary: string, createdAt: number, reason?: string): void => {
      const changes = diffMaps(previousMap, map)
      const manifest = manifestFromEntries([...map.values()])
      const seq = commits.length + 1
      const id = vault.io.hash(utf8(canonicalJson({ migration: 'v1.history', seq, intent, summary, createdAt })))
      commits.push({ seq, id, parentId: previousId, parentSeq: previousSeq, manifest, changes, actor, origin, intent, summary, ...(reason === undefined ? {} : { reason }), createdAt })
      previousMap = map
      previousId = id
      previousSeq = seq
    }
    const system: Actor = { kind: 'system', id: 'migration' }
    if (states[0]!.size > 0) push(states[0]!, system, 'migration', 'migration.baseline', 'Import pre-history state', txs[0]!.at)
    for (let index = 0; index < txs.length; index += 1) {
      const tx = txs[index]!
      const actor = actorOf(tx.actor_type, tx.actor_id)
      const summary = summaryOf(tx)
      push(states[index + 1]!, actor, originOf(actor, tx.kind), tx.kind, summary.summary, tx.at, summary.reason)
    }
    const finalMap = new Map(finalManifest.entries.map((entry) => [entry.path, entry]))
    const lastAt = txs[txs.length - 1]!.at
    push(finalMap, system, 'migration', 'migration.import', 'Import Evolution 1.0 home', Math.max(vault.io.now(), lastAt + 1))
    const result = await vault.importHistory(commits)
    return { imported: true, commits: result.commits }
  } finally {
    db.close()
  }
}
