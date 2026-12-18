/** Import legacy 1.0 runs and artifacts into E2 runs/objects plus artifact projection events. */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EvolutionError } from '../shared/error.ts'
import type { Actor, RunRecord } from '../shared/model.ts'
import type { Vault } from '../vault/vault.ts'

const OLD_APPLICATION_ID = 0x45564f4c

export interface V1RuntimeImportReport {
  readonly runs: number
  readonly interrupted: number
  readonly artifacts: number
  readonly skipped: number
}

interface OldRunRow {
  readonly run_id: string
  readonly kind: string
  readonly key: string
  readonly status: string
  readonly lease_expires_at: number
  readonly result_json: string | null
  readonly created_at: number
  readonly updated_at: number
}

interface OldArtifactRow {
  readonly id: string
  readonly kind: string
  readonly content_hash: string
  readonly created_at: number
  readonly meta_json: string | null
}

function hasTable(db: DatabaseSync, table: string): boolean {
  return (db.prepare('PRAGMA table_info(' + table + ')').all() as Array<{ name?: string }>).length > 0
}

async function importRuns(vault: Vault, db: DatabaseSync): Promise<{ runs: number; interrupted: number }> {
  if (!hasTable(db, 'run')) return { runs: 0, interrupted: 0 }
  const rows = db.prepare('SELECT run_id, kind, key, status, lease_expires_at, result_json, created_at, updated_at FROM run ORDER BY created_at, run_id').all() as unknown as OldRunRow[]
  const actor: Actor = { kind: 'system', id: 'migration' }
  const now = vault.io.now()
  let runs = 0
  let interrupted = 0
  await vault.withHomeLock(async () => {
    vault.db.runTransaction(() => {
      for (const row of rows) {
        let result: unknown = undefined
        if (row.result_json !== null) {
          try { result = JSON.parse(row.result_json) } catch { throw new EvolutionError('MIGRATION_SOURCE_INVALID', { reason: 'run-result-json', runId: row.run_id }) }
        }
        const running = row.status === 'running'
        const status = running ? 'interrupted' : row.status
        const record: RunRecord = {
          id: row.run_id, kind: row.kind, status, actor, origin: 'system',
          timeoutAt: row.lease_expires_at, input: { runKey: row.key }, createdAt: row.created_at,
          ...(result === undefined ? {} : { result }),
          finishedAt: running ? now : row.updated_at,
          ...(running ? { error: { reason: 'legacy-running' } } : {}),
        }
        try { vault.db.insertRun(record) } catch { throw new EvolutionError('MIGRATION_SOURCE_INVALID', { reason: 'run-duplicate', runId: row.run_id }) }
        if (running) {
          interrupted += 1
          vault.db.appendEvent('run.finished', actor, { runId: row.run_id, runKind: row.kind, status: 'interrupted', reason: 'legacy-running' }, undefined, row.updated_at)
        }
        runs += 1
      }
    })
  })
  return { runs, interrupted }
}

async function importArtifacts(vault: Vault, db: DatabaseSync): Promise<{ artifacts: number; skipped: number }> {
  if (!hasTable(db, 'artifact') || !hasTable(db, 'content')) return { artifacts: 0, skipped: 0 }
  const rows = db.prepare('SELECT id, kind, content_hash, created_at, meta_json FROM artifact ORDER BY created_at, id').all() as unknown as OldArtifactRow[]
  const contentStatement = db.prepare('SELECT text, bytes FROM content WHERE hash = ?')
  const actor: Actor = { kind: 'system', id: 'migration' }
  const events: Array<{ kind: string; actor: Actor; payload: Record<string, unknown>; at: number }> = []
  let artifacts = 0
  let skipped = 0
  for (const row of rows) {
    const content = contentStatement.get(row.content_hash) as { text?: string | null; bytes?: Uint8Array | Buffer | null } | undefined
    let bytes: Uint8Array | null = null
    if (content !== undefined) {
      if (typeof content.text === 'string') bytes = new TextEncoder().encode(content.text)
      else if (content.bytes != null) bytes = new Uint8Array(content.bytes)
    }
    if (bytes === null) { skipped += 1; continue }
    if (vault.io.hash(bytes) !== row.content_hash) { skipped += 1; continue }
    const blob = vault.putBlob(bytes, 'artifact')
    if (blob !== row.content_hash) { skipped += 1; continue }
    let meta: unknown = null
    if (row.meta_json !== null && row.meta_json !== '') {
      try { meta = JSON.parse(row.meta_json) } catch { skipped += 1; continue }
    }
    events.push({
      kind: 'artifact.recorded', actor, at: row.created_at,
      payload: { artifactId: row.id, artifactKind: row.kind, contentHash: blob, createdAt: row.created_at, meta },
    })
    artifacts += 1
  }
  if (events.length > 0) await vault.appendEvents(events)
  return { artifacts, skipped }
}

export async function importV1Runtime(vault: Vault, sourceHome: string): Promise<V1RuntimeImportReport> {
  const file = join(sourceHome, 'home.db')
  let db: DatabaseSync
  try { db = new DatabaseSync(file, { readOnly: true }) } catch (error) {
    throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, cause: error instanceof Error ? error.message : String(error) })
  }
  try {
    const appId = Number((db.prepare('PRAGMA application_id').get() as Record<string, unknown> | undefined)?.application_id ?? 0)
    const version = Number((db.prepare('PRAGMA user_version').get() as Record<string, unknown> | undefined)?.user_version ?? 0)
    if (appId !== OLD_APPLICATION_ID || version !== 1) throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, applicationId: appId, version })
    const runs = await importRuns(vault, db)
    const artifacts = await importArtifacts(vault, db)
    return { ...runs, ...artifacts }
  } finally {
    db.close()
  }
}
