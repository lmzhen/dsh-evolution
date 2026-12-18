import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { EvolutionError } from '../shared/error.ts'
import { createNodeVaultIo } from '../platform/node-io.ts'
import { openVault } from '../vault/vault.ts'
import { fromUtf8, manifestMap } from '../shared/codec.ts'
import { importV1Home, readV1Home, type ImportV1Result, type V1SourceReport } from './v1-source.ts'

export interface V1MigrationProbe {
  readonly sourceHome: string
  readonly itemCount: number
  readonly counts: V1SourceReport['counts']
  readonly skipped: V1SourceReport['skipped']
  readonly attributes: V1SourceReport['attributes']
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function isProcessAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}

function overlaps(a: string, b: string): boolean {
  const ra = resolve(a), rb = resolve(b)
  const rel = relative(ra, rb)
  const relBack = relative(rb, ra)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)) || (!relBack.startsWith('..') && !isAbsolute(relBack))
}

function assertDisjoint(roots: ReadonlyArray<[string, string]>): void {
  for (let i = 0; i < roots.length; i += 1) {
    const [label, path] = roots[i]!
    if (!isAbsolute(path)) throw new EvolutionError('INVALID_INPUT', { field: label, reason: 'not-absolute', path })
    for (let j = i + 1; j < roots.length; j += 1) {
      const [otherLabel, other] = roots[j]!
      if (overlaps(path, other)) throw new EvolutionError('INVALID_INPUT', { field: label, reason: 'overlaps', other: otherLabel })
    }
  }
}

async function assertSourceIdle(sourceHome: string): Promise<void> {
  const now = Date.now()
  const active: string[] = []
  for (const name of await readdir(join(sourceHome, 'merge', 'run-owners')).catch(() => [])) {
    if (!name.endsWith('.json')) continue
    try {
      const value = JSON.parse(await readFile(join(sourceHome, 'merge', 'run-owners', name), 'utf8')) as { heartbeatAt?: unknown }
      if (typeof value.heartbeatAt === 'number' && now - value.heartbeatAt <= 90_000) active.push(`run-owner:${name}`)
    } catch { active.push(`run-owner:${name}:unreadable`) }
  }
  for (const name of await readdir(join(sourceHome, 'leases')).catch(() => [])) {
    if (!name.endsWith('.json')) continue
    try {
      const value = JSON.parse(await readFile(join(sourceHome, 'leases', name), 'utf8')) as { state?: unknown; expiresAt?: unknown; pid?: unknown }
      if (value.state === 'active' && typeof value.expiresAt === 'number' && value.expiresAt > now
        && (value.pid === process.pid || (typeof value.pid === 'number' && isProcessAlive(value.pid)))) active.push(`lease:${name}`)
    } catch { active.push(`lease:${name}:unreadable`) }
  }
  for (const rel of ['home.lock', 'state.lock', '.authority/home.lock']) {
    try {
      const raw = await readFile(join(sourceHome, rel), 'utf8')
      const pid = Number(raw.trim().split(/\s+/)[0] ?? '')
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isProcessAlive(pid)) active.push(`lock:${rel}(pid=${pid})`)
    } catch { /* absent or unreadable lock */ }
  }
  if (active.length > 0) throw new EvolutionError('HOME_BUSY', { reasons: active })
}

async function filesUnder(root: string, rel = ''): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(join(root, rel), { withFileTypes: true }).catch(() => [])) {
    const next = rel === '' ? entry.name : `${rel}/${entry.name}`
    if (entry.isDirectory()) out.push(...await filesUnder(root, next))
    else if (entry.isFile()) out.push(next)
  }
  return out.sort()
}

async function writeBackupManifest(backupRoot: string): Promise<void> {
  await writeDirManifest(join(backupRoot, 'evolution'), join(backupRoot, 'backup-manifest.json'))
}

async function writeDirManifest(sourceRoot: string, manifestPath: string): Promise<void> {
  const files = []
  for (const rel of await filesUnder(sourceRoot)) {
    const bytes = await readFile(join(sourceRoot, rel))
    files.push({ path: rel, bytes: bytes.byteLength, sha256: sha256(new Uint8Array(bytes)) })
  }
  await writeFile(manifestPath, JSON.stringify({ schemaVersion: 1, files }, null, 2))
}

async function verifyBackupManifest(backupRoot: string): Promise<void> {
  await verifyDirManifest(join(backupRoot, 'evolution'), join(backupRoot, 'backup-manifest.json'))
}

async function verifyMemoryManifest(backupRoot: string, memoryBackup: string): Promise<void> {
  await verifyDirManifest(memoryBackup, join(backupRoot, 'memory-manifest.json'))
}

async function verifyDirManifest(sourceRoot: string, manifestPath: string): Promise<void> {
  let manifest: { schemaVersion?: unknown; files?: unknown }
  try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as typeof manifest } catch (error) {
    throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-unreadable', cause: error instanceof Error ? error.message : String(error) })
  }
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-shape' })
  const copy = resolve(sourceRoot)
  const seen = new Set<string>()
  for (const item of manifest.files) {
    if (typeof item !== 'object' || item === null) throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-entry' })
    const entry = item as { path?: unknown; bytes?: unknown; sha256?: unknown }
    if (typeof entry.path !== 'string' || entry.path.length === 0 || isAbsolute(entry.path) || entry.path.includes('\\')
      || entry.path.split('/').some((part) => part === '..' || part === '.' || part === '')) throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-path' })
    const full = resolve(join(copy, entry.path))
    const rel = relative(copy, full)
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-escape' })
    let info
    try { info = await lstat(full) } catch {
      throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-missing-entry', path: entry.path })
    }
    if (!info.isFile()) throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-not-file' })
    const bytes = await readFile(full)
    if (bytes.byteLength !== entry.bytes || sha256(new Uint8Array(bytes)) !== entry.sha256) throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-mismatch', path: entry.path })
    seen.add(entry.path)
  }
  const actual = await filesUnder(copy)
  if (actual.length !== seen.size || actual.some((path) => !seen.has(path))) throw new EvolutionError('INVALID_INPUT', { field: 'backupRoot', reason: 'manifest-extra' })
}

async function requireSourceDatabase(sourceHome: string): Promise<void> {
  const file = join(sourceHome, 'home.db')
  try {
    const info = await stat(file)
    if (!info.isFile() || info.size === 0) throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, reason: info.isFile() ? 'empty' : 'not-file' })
    const handle = await open(file, 'r')
    let header: Uint8Array
    try {
      const buffer = Buffer.alloc(16)
      const { bytesRead } = await handle.read(buffer, 0, 16, 0)
      header = buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
    if (header.byteLength < 16 || fromUtf8(header) !== 'SQLite format 3\0') {
      throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, reason: 'not-sqlite' })
    }
  } catch (error) {
    if (error instanceof EvolutionError) throw error
    throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, cause: error instanceof Error ? error.message : String(error) })
  }
}

/** Dry-run probe: read-only home.db inspection; never creates a database or staging directory. */
export async function probeV1Migration(sourceHome: string): Promise<V1MigrationProbe> {
  await requireSourceDatabase(sourceHome)
  let source: V1SourceReport
  try {
    source = readV1Home(sourceHome, sha256)
  } catch (error) {
    if (error instanceof EvolutionError) throw error
    throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file: join(sourceHome, 'home.db'), cause: error instanceof Error ? error.message : String(error) })
  }
  return {
    sourceHome, itemCount: source.items.length, counts: source.counts,
    skipped: source.skipped, attributes: source.attributes,
  }
}

export interface StageV1Options {
  readonly sourceHome: string
  readonly stagingRoot: string
  readonly backupRoot: string
}

export interface StageV1Result {
  readonly backupRoot: string
  readonly stagingRoot: string
  readonly headSeq: number
  readonly imported: number
  readonly report: V1MigrationProbe
  readonly importResult: ImportV1Result
}

/**
 * Backup the old root, build a separate E2 vault and verify it. This does not switch the live root:
 * the memoryRoot/root-layout freeze decision (DCR-11) still gates the rename switch.
 */
export async function stageV1Migration(options: StageV1Options): Promise<StageV1Result> {
  const report = await probeV1Migration(options.sourceHome)
  assertDisjoint([
    ['sourceHome', options.sourceHome], ['stagingRoot', options.stagingRoot], ['backupRoot', options.backupRoot],
  ])
  // Never overwrite an existing staging or backup directory.
  for (const [label, path] of [['stagingRoot', options.stagingRoot], ['backupRoot', options.backupRoot]] as const) {
    try {
      await stat(path)
      throw new EvolutionError('INVALID_INPUT', { field: label, reason: 'already-exists', path })
    } catch (error) {
      if (error instanceof EvolutionError) throw error
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  await assertSourceIdle(options.sourceHome)
  await mkdir(options.backupRoot, { recursive: true })
  await cp(options.sourceHome, join(options.backupRoot, 'evolution'), { recursive: true, errorOnExist: true, force: false })
  await writeBackupManifest(options.backupRoot)
  await mkdir(options.stagingRoot, { recursive: true })
  const io = createNodeVaultIo()
  const heldRoot = `${options.stagingRoot}-held`
  const vault = await openVault({ root: options.stagingRoot, heldRoot, io })
  let importResult: ImportV1Result
  try {
    importResult = await importV1Home(vault, options.sourceHome)
    await vault.reconcile()
    const snapshot = vault.snapshot()
    const source = readV1Home(options.sourceHome, (bytes) => sha256(bytes))
    const map = manifestMap(snapshot.manifest)
    for (const item of source.items) {
      const entry = map.get(item.path)
      if (entry === undefined || entry.blob !== sha256(item.bytes)) {
        throw new EvolutionError('VAULT_CORRUPT', { reason: 'migration-verify-path', file: item.path })
      }
      const materialized = await readFile(join(options.stagingRoot, item.path))
      if (vault.io.hash(new Uint8Array(materialized)) !== entry.blob) {
        throw new EvolutionError('VAULT_CORRUPT', { reason: 'migration-verify-materialized', file: item.path })
      }
    }
    if (map.size !== source.items.length) throw new EvolutionError('VAULT_CORRUPT', { reason: 'migration-verify-count', expected: source.items.length, actual: map.size })
    const head = vault.headSeq()
    vault.close()
    return {
      backupRoot: options.backupRoot, stagingRoot: options.stagingRoot, headSeq: head,
      imported: source.items.length, report, importResult,
    }
  } catch (error) {
    try { vault.close() } catch { /* already closed */ }
    // Staging is disposable; backup stays for rollback/inspection.
    await rm(options.stagingRoot, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

export interface SwitchV1Options {
  readonly sourceHome: string
  readonly stagingRoot: string
  readonly backupRoot: string
  readonly legacyRoot: string
  readonly memoryRoot?: string
}

export interface SwitchV1Result {
  readonly sourceHome: string
  readonly legacyRoot: string
  readonly stagingRoot: string
  readonly backupRoot: string
  readonly headSeq: number
  readonly imported: number
  readonly memoryRoot?: string
  readonly memoryBackup?: string
}

async function pathExists(path: string): Promise<boolean> {
  try { await stat(path); return true } catch { return false }
}

export async function verifyV1Vault(root: string, memoryRoot?: string): Promise<{ headSeq: number; entries: number }> {
  try {
    const info = await stat(join(root, 'state.db'))
    if (!info.isFile() || info.size === 0) throw new EvolutionError('VAULT_CORRUPT', { reason: 'migration-verify-db-invalid' })
  } catch (error) {
    if (error instanceof EvolutionError) throw error
    throw new EvolutionError('VAULT_CORRUPT', { reason: 'migration-verify-db-missing' })
  }
  const io = createNodeVaultIo()
  const vault = await openVault({ root, heldRoot: `${root}-held`, io, autoReconcile: false, reconcileOnCommit: false, readOnly: true, ...(memoryRoot === undefined ? {} : { memoryRoot }) })
  try {
    const snapshot = vault.snapshot()
    const entries = snapshot.manifest.entries
    for (const entry of entries) {
      const blob = vault.readBlob(entry.blob)
      if (blob === null) throw new EvolutionError('VAULT_CORRUPT', { reason: 'migration-verify-blob', path: entry.path })
      const disk = memoryRoot !== undefined && (entry.path === 'memory' || entry.path.startsWith('memory/'))
        ? (entry.path === 'memory' ? memoryRoot : `${memoryRoot}/${entry.path.slice('memory/'.length)}`)
        : `${root}/${entry.path}`
      const materialized = await readFile(disk)
      if (vault.io.hash(new Uint8Array(materialized)) !== entry.blob) throw new EvolutionError('VAULT_CORRUPT', { reason: 'migration-verify-materialized', path: entry.path })
    }
    const headSeq = vault.headSeq()
    if (headSeq === 0 || entries.length === 0) throw new EvolutionError('VAULT_CORRUPT', { reason: 'migration-verify-empty' })
    return { headSeq, entries: entries.length }
  } finally {
    vault.close()
  }
}

/**
 * Switch the live root to a verified staging vault. The old root is renamed to legacyRoot
 * and kept (plus backupRoot) for rollback; any switch/verify failure restores it automatically.
 */
export async function switchV1Migration(options: SwitchV1Options): Promise<SwitchV1Result> {
  if (!(await pathExists(options.stagingRoot))) throw new EvolutionError('NOT_FOUND', { path: options.stagingRoot, reason: 'staging-missing' })
  if (!(await pathExists(options.sourceHome))) throw new EvolutionError('NOT_FOUND', { path: options.sourceHome, reason: 'source-missing' })
  if (await pathExists(options.legacyRoot)) throw new EvolutionError('INVALID_INPUT', { field: 'legacyRoot', reason: 'already-exists', path: options.legacyRoot })
  assertDisjoint([
    ['sourceHome', options.sourceHome], ['stagingRoot', options.stagingRoot], ['legacyRoot', options.legacyRoot], ['backupRoot', options.backupRoot],
    ...(options.memoryRoot === undefined ? [] : [['memoryRoot', options.memoryRoot] as [string, string]]),
  ])
  await assertSourceIdle(options.sourceHome)
  await verifyBackupManifest(options.backupRoot)
  await verifyV1Vault(options.stagingRoot)
  const io = createNodeVaultIo()
  const lockAnchor = `${options.backupRoot}/migration-lock`
  await mkdir(options.backupRoot, { recursive: true })
  let memoryBackup: string | undefined
  if (options.memoryRoot !== undefined) {
    if (await pathExists(options.memoryRoot)) {
      memoryBackup = join(options.backupRoot, 'memories')
      if (!(await pathExists(memoryBackup))) await cp(options.memoryRoot, memoryBackup, { recursive: true, errorOnExist: true, force: false })
      await writeDirManifest(memoryBackup, join(options.backupRoot, 'memory-manifest.json'))
    }
    await mkdir(options.memoryRoot, { recursive: true })
    const stagingMemory = join(options.stagingRoot, 'memory')
    if (await pathExists(stagingMemory)) await cp(stagingMemory, options.memoryRoot, { recursive: true, force: true })
  }
  try {
    return await io.withLock(lockAnchor, async () => {
      await rename(options.sourceHome, options.legacyRoot)
      try {
        await rename(options.stagingRoot, options.sourceHome)
        const verified = await verifyV1Vault(options.sourceHome, options.memoryRoot)
        const receipt: SwitchV1Result = {
          sourceHome: options.sourceHome, legacyRoot: options.legacyRoot, stagingRoot: options.stagingRoot,
          backupRoot: options.backupRoot, headSeq: verified.headSeq, imported: verified.entries,
          ...(options.memoryRoot === undefined ? {} : { memoryRoot: options.memoryRoot }),
          ...(memoryBackup === undefined ? {} : { memoryBackup }),
        }
        await writeFile(join(options.backupRoot, 'switch-receipt.json'), JSON.stringify(receipt, null, 2))
        return receipt
      } catch (error) {
        // Roll the new root back to staging, then restore the legacy root.
        if (await pathExists(options.sourceHome)) await rename(options.sourceHome, options.stagingRoot).catch(() => {})
        await rename(options.legacyRoot, options.sourceHome).catch(() => {})
        throw error
      }
    }, { waitMs: 10_000 })
  } catch (error) {
    if (options.memoryRoot !== undefined) {
      if (memoryBackup !== undefined && await pathExists(memoryBackup)) {
        await rm(options.memoryRoot, { recursive: true, force: true }).catch(() => {})
        await cp(memoryBackup, options.memoryRoot, { recursive: true }).catch(() => {})
      } else {
        await rm(options.memoryRoot, { recursive: true, force: true }).catch(() => {})
      }
    }
    throw error
  }
}

export interface RollbackV1Options {
  readonly receipt: SwitchV1Result
}

/** Roll back a completed switch: new root returns to staging, legacy root becomes live again. */
export async function rollbackV1Switch(options: RollbackV1Options): Promise<void> {
  const { receipt } = options
  assertDisjoint([
    ['sourceHome', receipt.sourceHome], ['legacyRoot', receipt.legacyRoot], ['stagingRoot', receipt.stagingRoot], ['backupRoot', receipt.backupRoot],
    ...(receipt.memoryRoot === undefined ? [] : [['memoryRoot', receipt.memoryRoot] as [string, string]]),
  ])
  let stored: SwitchV1Result
  try { stored = JSON.parse(await readFile(join(receipt.backupRoot, 'switch-receipt.json'), 'utf8')) as SwitchV1Result } catch (error) {
    throw new EvolutionError('INVALID_INPUT', { field: 'receipt', reason: 'stored-unreadable', cause: error instanceof Error ? error.message : String(error) })
  }
  for (const key of ['sourceHome', 'legacyRoot', 'stagingRoot', 'backupRoot', 'headSeq', 'imported', 'memoryRoot', 'memoryBackup'] as const) {
    if (JSON.stringify(stored[key]) !== JSON.stringify(receipt[key])) throw new EvolutionError('INVALID_INPUT', { field: `receipt.${key}`, reason: 'receipt-mismatch' })
  }
  await verifyBackupManifest(receipt.backupRoot)
  if (receipt.memoryBackup !== undefined) {
    if (resolve(receipt.memoryBackup) !== resolve(join(receipt.backupRoot, 'memories'))) throw new EvolutionError('INVALID_INPUT', { field: 'receipt.memoryBackup', reason: 'receipt-mismatch' })
    if (!(await pathExists(receipt.memoryBackup))) throw new EvolutionError('NOT_FOUND', { path: receipt.memoryBackup, reason: 'memory-backup-missing' })
    await verifyMemoryManifest(receipt.backupRoot, receipt.memoryBackup)
  }
  await assertSourceIdle(receipt.sourceHome)
  if (!(await pathExists(receipt.sourceHome))) throw new EvolutionError('NOT_FOUND', { path: receipt.sourceHome, reason: 'switched-root-missing' })
  if (!(await pathExists(receipt.legacyRoot))) throw new EvolutionError('NOT_FOUND', { path: receipt.legacyRoot, reason: 'legacy-root-missing' })
  if (await pathExists(receipt.stagingRoot)) throw new EvolutionError('INVALID_INPUT', { field: 'stagingRoot', reason: 'already-exists', path: receipt.stagingRoot })
  const io = createNodeVaultIo()
  await io.withLock(`${receipt.backupRoot}/migration-lock`, async () => {
    await assertSourceIdle(receipt.sourceHome)
    await rename(receipt.sourceHome, receipt.stagingRoot)
    await rename(receipt.legacyRoot, receipt.sourceHome)
    if (receipt.memoryRoot !== undefined) {
      if (receipt.memoryBackup !== undefined) {
        await rm(receipt.memoryRoot, { recursive: true, force: true })
        await cp(receipt.memoryBackup, receipt.memoryRoot, { recursive: true })
      } else {
        await rm(receipt.memoryRoot, { recursive: true, force: true })
      }
    }
  }, { waitMs: 10_000 })
}
