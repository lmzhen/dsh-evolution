import { createHash, randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { EvolutionError } from '../shared/error.ts'
import type { DiskEntry, DiskStat, LockOptions, SqliteDatabase, VaultIo } from './io.ts'

function wrapSqlite(db: DatabaseSync): SqliteDatabase {
  return {
    exec(sql: string): void { db.exec(sql) },
    prepare(sql: string) {
      const statement = db.prepare(sql)
      return {
        get: (...params: readonly unknown[]) => statement.get(...(params as never[])),
        all: (...params: readonly unknown[]) => statement.all(...(params as never[])) as unknown[],
        run: (...params: readonly unknown[]) => {
          const result = statement.run(...(params as never[]))
          return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid }
        },
      }
    },
    close(): void { db.close() },
  }
}

function kindOf(dirent: { isFile(): boolean; isSymbolicLink(): boolean }): 'file' | 'symlink' | 'other' {
  if (dirent.isSymbolicLink()) return 'symlink'
  if (dirent.isFile()) return 'file'
  return 'other'
}

async function listTree(root: string): Promise<DiskEntry[]> {
  const out: DiskEntry[] = []
  const walk = async (dir: string, rel: string): Promise<void> => {
    let dirents
    try {
      dirents = await fsp.readdir(dir, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    for (const dirent of dirents) {
      const relPath = rel === '' ? dirent.name : `${rel}/${dirent.name}`
      const diskPath = join(dir, dirent.name)
      if (dirent.isDirectory()) await walk(diskPath, relPath)
      else {
        const stat = await fsp.lstat(diskPath)
        out.push({ path: relPath, kind: kindOf(dirent), size: stat.size, mtimeMs: stat.mtimeMs })
      }
    }
  }
  await walk(root, '')
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** Node implementation of VaultIo. The core never imports Node directly. */
export function createNodeVaultIo(): VaultIo {
  return {
    sqliteOpen(file: string): SqliteDatabase {
      const db = new DatabaseSync(file)
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA synchronous = FULL')
      db.exec('PRAGMA foreign_keys = ON')
      db.exec('PRAGMA busy_timeout = 5000')
      return wrapSqlite(db)
    },
    sqliteOpenReadOnly(file: string): SqliteDatabase { return wrapSqlite(new DatabaseSync(file, { readOnly: true })) },
    async readFile(file: string): Promise<Uint8Array | null> {
      try {
        return new Uint8Array(await fsp.readFile(file))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    async writeFileAtomic(file: string, bytes: Uint8Array): Promise<void> {
      await fsp.mkdir(dirname(file), { recursive: true, mode: 0o700 })
      // @deepseek-ai/dsh-atomic-write is the platform's exclusive-temp + rename primitive.
      const { writeFileAtomic } = await import('@deepseek-ai/dsh-atomic-write')
      await writeFileAtomic(file, bytes, { mode: 0o644, dirMode: 0o700 })
    },
    async chmod(file: string, mode: number): Promise<void> {
      await fsp.chmod(file, mode & 0o777)
    },
    async mkdirp(dir: string): Promise<void> {
      await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
    },
    async unlink(file: string): Promise<void> {
      try { await fsp.unlink(file) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    },
    async rename(from: string, to: string): Promise<void> {
      await fsp.mkdir(dirname(to), { recursive: true, mode: 0o700 })
      await fsp.rename(from, to)
    },
    async lstat(path: string): Promise<DiskStat | null> {
      try {
        const stat = await fsp.lstat(path)
        const kind = stat.isSymbolicLink() ? 'symlink' : stat.isFile() ? 'file' : stat.isDirectory() ? 'dir' : 'other'
        return { kind, size: stat.size, mtimeMs: stat.mtimeMs }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    listTree,
    async withLock<T>(anchor: string, fn: () => Promise<T>, options: LockOptions = {}): Promise<T> {
      try {
        return await withFileLock(anchor, fn, {
          ...(options.waitMs === undefined ? {} : { waitMs: options.waitMs }),
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        })
      } catch (error) {
        if ((error as { code?: string }).code === 'FILE_LOCK_TIMEOUT') {
          throw new EvolutionError('HOME_BUSY', { code: (error as { code?: string }).code })
        }
        throw error
      }
    },
    hash(bytes: Uint8Array): string {
      return createHash('sha256').update(bytes).digest('hex')
    },
    now(): number { return Date.now() },
    randomId(): string { return randomUUID() },
    async vacuumInto(db: SqliteDatabase, file: string): Promise<void> {
      await fsp.mkdir(dirname(file), { recursive: true, mode: 0o700 })
      const statement = db.prepare('VACUUM INTO ?')
      try {
        statement.run(file)
      } catch {
        // Older SQLite builds do not accept a bound parameter for VACUUM INTO; escape the literal.
        db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`)
      }
    },
  }
}
