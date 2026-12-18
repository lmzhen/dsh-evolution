/** Import legacy 1.0 usage/meta state as E2 projection events (no old tables). */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EvolutionError } from '../shared/error.ts'
import type { Actor, EventRecord } from '../shared/model.ts'
import type { Vault } from '../vault/vault.ts'

const OLD_APPLICATION_ID = 0x45564f4c
const RESERVED_META = new Set([
  'schema_version', 'revision', 'instance', 'created_at', 'migration.state', 'migration.info', 'migration.legacy_map',
  'approval.executed', 'head_seq', 'materialized_seq', 'held_paths', 'workspace_id',
])

export interface V1StateImportReport {
  readonly usage: number
  readonly meta: number
}

function hasTable(db: DatabaseSync, table: string): boolean {
  return (db.prepare('PRAGMA table_info(' + table + ')').all() as Array<{ name?: string }>).length > 0
}

/** Keep only canonical business meta keys and usage rows as event records; caller appends them after content import. */
export function readV1StateEvents(sourceHome: string): { readonly events: EventRecord[]; readonly report: V1StateImportReport } {
  const file = join(sourceHome, 'home.db')
  let db: DatabaseSync
  try { db = new DatabaseSync(file, { readOnly: true }) } catch (error) {
    throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, cause: error instanceof Error ? error.message : String(error) })
  }
  const actor: Actor = { kind: 'system', id: 'migration' }
  const events: EventRecord[] = []
  let usageCount = 0
  let metaCount = 0
  try {
    const appId = Number((db.prepare('PRAGMA application_id').get() as Record<string, unknown> | undefined)?.application_id ?? 0)
    const version = Number((db.prepare('PRAGMA user_version').get() as Record<string, unknown> | undefined)?.user_version ?? 0)
    if (appId !== OLD_APPLICATION_ID || version !== 1) throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, applicationId: appId, version })
    if (hasTable(db, 'usage')) {
      const rows = db.prepare('SELECT key, window, count, meta_json, updated_tx, updated_rev FROM usage ORDER BY key, window').all() as Array<{
        key: string; window: string; count: number; meta_json: string | null; updated_tx: string | null; updated_rev: number | null
      }>
      for (const row of rows) {
        let meta: unknown = null
        if (row.meta_json !== null && row.meta_json !== '') {
          try { meta = JSON.parse(row.meta_json) } catch { throw new EvolutionError('MIGRATION_SOURCE_INVALID', { reason: 'usage-meta-json', key: row.key }) }
        }
        events.push({
          seq: 0, at: 0, kind: 'usage.recorded', actor,
          payload: { key: row.key, window: row.window, count: row.count, meta, updatedTx: row.updated_tx, updatedRev: row.updated_rev },
        })
        usageCount += 1
      }
    }
    if (hasTable(db, 'meta')) {
      const rows = db.prepare('SELECT key, value FROM meta ORDER BY key').all() as Array<{ key: string; value: string }>
      for (const row of rows) {
        if (RESERVED_META.has(row.key) || typeof row.value !== 'string') continue
        events.push({ seq: 0, at: 0, kind: 'meta.recorded', actor, payload: { key: row.key, value: row.value } })
        metaCount += 1
      }
    }
    return { events, report: { usage: usageCount, meta: metaCount } }
  } finally {
    db.close()
  }
}

export async function importV1State(vault: Vault, sourceHome: string): Promise<V1StateImportReport> {
  const { events, report } = readV1StateEvents(sourceHome)
  if (events.length > 0) await vault.appendEvents(events.map((event) => ({ kind: event.kind, actor: event.actor, payload: event.payload })))
  return report
}
