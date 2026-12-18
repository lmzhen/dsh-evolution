/** Convert legacy 1.0 event-log rows into canonical E2 event kinds while preserving old payloads for projection. */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EvolutionError } from '../shared/error.ts'
import { isEventType } from '../shared/events.ts'
import type { Actor } from '../shared/model.ts'
import type { Vault } from '../vault/vault.ts'

const OLD_APPLICATION_ID = 0x45564f4c

export interface V1EventsImportReport {
  readonly events: number
  readonly skipped: number
}

interface OldEventRow {
  readonly type: string
  readonly actor_type: string
  readonly actor_id: string | null
  readonly at: number
  readonly payload_json: string
}

type EventInput = { kind: string; actor: Actor; payload: Record<string, unknown>; at: number }

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toActor(type: string, id: string | null): Actor {
  if (type === 'user') return { kind: 'human', ...(id === null ? {} : { id }) }
  if (type === 'system' || type === 'migration') return { kind: 'system', ...(id === null ? {} : { id }) }
  if (type === 'external') return { kind: 'external', ...(id === null ? {} : { id }) }
  if (type === 'agent') return { kind: 'job', ...(id === null ? {} : { id, jobId: id }) }
  return { kind: 'model', ...(id === null ? {} : { id, sessionId: id }) }
}

function wrap(kind: string, row: OldEventRow, payload: Record<string, unknown>, actor: Actor): EventInput {
  return { kind, actor, at: row.at, payload: { legacyEventType: row.type, legacyPayload: payload } }
}

function convert(row: OldEventRow, payload: Record<string, unknown>): EventInput | null {
  const actor = toActor(row.actor_type, row.actor_id)
  const direct = (kind: string): EventInput => ({ kind, actor, at: row.at, payload })
  if (row.type === 'feedback.recorded') {
    const skillId = typeof payload.skillId === 'string' ? payload.skillId : typeof payload.target === 'string' ? payload.target : null
    if (skillId === null) return null
    return {
      kind: 'feedback', actor, at: row.at,
      payload: { skillId, rating: -1, ...(typeof payload.note === 'string' ? { note: payload.note } : {}), at: typeof payload.at === 'number' ? payload.at : row.at },
    }
  }
  if (row.type === 'legacy.record') {
    if (payload.legacyType === 'feedback') {
      const target = typeof payload.target === 'string' ? payload.target : null
      const rating = payload.rating === 'positive' ? 'positive' : payload.rating === 'negative' ? 'negative' : null
      if (target !== null && rating !== null) {
        return {
          kind: 'feedback', actor, at: row.at,
          payload: { skillId: target, rating, ...(typeof payload.note === 'string' ? { note: payload.note } : {}), at: typeof payload.at === 'number' ? payload.at : row.at },
        }
      }
    }
    return wrap('migration.record', row, payload, actor)
  }
  if (row.type === 'skill.changed') return direct('skill.write')
  if (row.type === 'memory.changed') return direct('memory.write')
  if (row.type === 'run.started' || row.type === 'run.finished') return direct(row.type)
  if (row.type === 'migration.note') return direct('migration.note')
  const wrapped: Record<string, string> = {
    'external.import': 'external.adopted', 'external.delete': 'external.adopted', 'external.issue': 'external.invalid', 'conflict': 'external.protected',
    'review.completed': 'run.completed', 'review.failed': 'run.failed',
    'proposal.created': 'proposal.staged', 'proposal.applied': 'proposal.approved', 'proposal.rejected': 'proposal.rejected',
    'proposal.cancelled': 'proposal.cancelled', 'proposal.stale': 'proposal.superseded',
  }
  const kind = wrapped[row.type] ?? 'migration.record'
  return wrap(kind, row, payload, actor)
}

export async function importV1Events(vault: Vault, sourceHome: string): Promise<V1EventsImportReport> {
  const file = join(sourceHome, 'home.db')
  let db: DatabaseSync
  try { db = new DatabaseSync(file, { readOnly: true }) } catch (error) {
    throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, cause: error instanceof Error ? error.message : String(error) })
  }
  try {
    const appId = Number((db.prepare('PRAGMA application_id').get() as Record<string, unknown> | undefined)?.application_id ?? 0)
    const version = Number((db.prepare('PRAGMA user_version').get() as Record<string, unknown> | undefined)?.user_version ?? 0)
    if (appId !== OLD_APPLICATION_ID || version !== 1) throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, applicationId: appId, version })
    const hasEvent = (db.prepare('PRAGMA table_info(event)').all() as Array<{ name?: string }>).some((column) => column.name === 'seq')
    if (!hasEvent) return { events: 0, skipped: 0 }
    const rows = db.prepare('SELECT type, actor_type, actor_id, at, payload_json FROM event ORDER BY seq').all() as unknown as OldEventRow[]
    const events: EventInput[] = []
    let skipped = 0
    for (const row of rows) {
      let payload: unknown
      try { payload = JSON.parse(row.payload_json) } catch { throw new EvolutionError('MIGRATION_SOURCE_INVALID', { reason: 'event-payload-json', type: row.type }) }
      if (!isEventType(row.type) || !plain(payload)) { skipped += 1; continue }
      const converted = convert(row, payload)
      if (converted === null) { skipped += 1; continue }
      events.push(converted)
    }
    if (events.length > 0) await vault.appendEvents(events)
    return { events: events.length, skipped }
  } finally {
    db.close()
  }
}
