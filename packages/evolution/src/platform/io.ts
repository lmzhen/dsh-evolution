/** The only platform surface the Vault/Change core sees: deterministic time, hashing, SQLite, files and locking. */
export interface SqliteRunResult {
  readonly changes: number
  readonly lastInsertRowid: number | bigint
}

export interface SqliteStatement {
  get(...params: readonly unknown[]): unknown
  all(...params: readonly unknown[]): unknown[]
  run(...params: readonly unknown[]): SqliteRunResult
}

export interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

export interface DiskEntry {
  readonly path: string
  readonly kind: 'file' | 'symlink' | 'other'
  readonly size: number
  readonly mtimeMs: number
}

export interface DiskStat {
  readonly kind: 'file' | 'dir' | 'symlink' | 'other'
  readonly size: number
  readonly mtimeMs: number
}

export interface LockOptions {
  readonly waitMs?: number
  readonly signal?: AbortSignal
}

export interface VaultIo {
  sqliteOpen(file: string): SqliteDatabase
  sqliteOpenReadOnly?(file: string): SqliteDatabase
  readFile(file: string): Promise<Uint8Array | null>
  writeFileAtomic(file: string, bytes: Uint8Array): Promise<void>
  /** Optional executable-bit preservation for materialized support files. */
  chmod?(file: string, mode: number): Promise<void>
  mkdirp(dir: string): Promise<void>
  unlink(file: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  lstat(path: string): Promise<DiskStat | null>
  listTree(root: string): Promise<DiskEntry[]>
  withLock<T>(anchor: string, fn: () => Promise<T>, options?: LockOptions): Promise<T>
  hash(bytes: Uint8Array): string
  now(): number
  randomId(): string
  vacuumInto(db: SqliteDatabase, file: string): Promise<void>
}
