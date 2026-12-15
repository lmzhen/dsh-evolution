import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EvolutionError, isEvolutionError } from '../shared/errors.ts'
import { APPLICATION_ID, SCHEMA_SQL, SCHEMA_VERSION, TABLE_NAMES } from './schema.ts'

export type DbState = 'fresh' | 'ours' | 'foreign' | 'newer' | 'corrupt'

export interface DbHeader {
  applicationId: number
  userVersion: number
  tables: string[]
}

export interface HomeDb {
  readonly db: DatabaseSync
  readonly file: string
  header: DbHeader
  close(): void
}

function readNumber(db: DatabaseSync, pragma: string): number {
  const row = db.prepare(`PRAGMA ${pragma}`).get() as Record<string, unknown> | undefined
  const value = row ? Object.values(row)[0] : 0
  return typeof value === 'number' ? value : Number(value ?? 0)
}

export function readHeader(db: DatabaseSync): DbHeader {
  const applicationId = readNumber(db, 'application_id') >>> 0
  const userVersion = readNumber(db, 'user_version')
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string }>
  return { applicationId, userVersion, tables: rows.map((r) => r.name) }
}

export function classifyDb(header: DbHeader): DbState {
  const ours = header.applicationId === APPLICATION_ID
  if (header.tables.length === 0) {
    if (header.applicationId === 0 && header.userVersion === 0) return 'fresh'
    if (ours) return 'corrupt'
    return 'foreign'
  }
  if (!ours) return 'foreign'
  if (header.userVersion > SCHEMA_VERSION) return 'newer'
  if (header.userVersion !== SCHEMA_VERSION) return 'corrupt'
  for (const name of TABLE_NAMES) {
    if (!header.tables.includes(name)) return 'corrupt'
  }
  return 'ours'
}

function applyPragmas(db: DatabaseSync): void {
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = FULL')
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA trusted_schema = OFF')
  db.exec('PRAGMA temp_store = MEMORY')
}

/** Open (creating if needed) home.db and validate its identity/schema. Never initializes foreign files. */
export function openHomeDb(file: string): HomeDb {
  mkdirSync(dirname(file), { recursive: true })
  let db: DatabaseSync
  try {
    db = new DatabaseSync(file)
  } catch (e) {
    throw new EvolutionError('HOME_DB_CORRUPT', { file, cause: e instanceof Error ? e.message : String(e) })
  }
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    let header = readHeader(db)
    let state = classifyDb(header)
    if (state === 'fresh') {
      applyPragmas(db)
      initSchema(db)
      header = readHeader(db)
      state = classifyDb(header)
    } else if (state === 'ours') {
      applyPragmas(db)
    }
    if (state === 'foreign') {
      const platformLike = header.applicationId === 0 && header.userVersion === 1 && header.tables.length > 0
      throw new EvolutionError('HOME_DB_FOREIGN', {
        file,
        applicationId: header.applicationId,
        userVersion: header.userVersion,
        tables: header.tables.slice(0, 8),
        ...(platformLike ? { hint: 'platform storage-sqlite file; home.db must be a separate file' } : {}),
      })
    }
    if (state === 'newer') {
      throw new EvolutionError('HOME_SCHEMA_NEWER', { file, schema: header.userVersion, supported: SCHEMA_VERSION })
    }
    if (state === 'corrupt') {
      throw new EvolutionError('HOME_DB_CORRUPT', { file, schema: header.userVersion, tables: header.tables })
    }
    // Verify pragmas took effect; synchronous/WAL is required for the durability contract.
    const mode = String((db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined)?.journal_mode ?? '').toLowerCase()
    const sync = readNumber(db, 'synchronous')
    const fk = readNumber(db, 'foreign_keys')
    if (mode !== 'wal' || sync !== 2 || fk !== 1) {
      throw new EvolutionError('HOME_DB_CORRUPT', { file, reason: 'pragmas', mode, sync, fk })
    }
    return { db, file, header, close: () => db.close() }
  } catch (e) {
    try {
      db.close()
    } catch {
      // ignore close failure while unwinding
    }
    if (isEvolutionError(e)) throw e
    throw new EvolutionError('HOME_DB_CORRUPT', { file, cause: e instanceof Error ? e.message : String(e) })
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(SCHEMA_SQL)
    db.exec(`PRAGMA application_id = ${APPLICATION_ID}`)
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    const at = Date.now()
    const insert = db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)')
    insert.run('schema_version', String(SCHEMA_VERSION))
    insert.run('revision', '0')
    insert.run('created_at', String(at))
    db.exec('COMMIT')
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw e
  }
}

/** Run an integrity check used by doctor/backup/migration (not on every boot). */
export function quickCheck(db: DatabaseSync): { ok: boolean; rows: string[] } {
  const rows = db.prepare('PRAGMA quick_check').all() as Array<Record<string, unknown>>
  const messages = rows.map((r) => String(Object.values(r)[0] ?? ''))
  return { ok: messages.length === 1 && messages[0] === 'ok', rows: messages }
}

export function foreignKeyCheck(db: DatabaseSync): string[] {
  const rows = db.prepare('PRAGMA foreign_key_check').all() as Array<Record<string, unknown>>
  return rows.map((r) => JSON.stringify(r))
}
