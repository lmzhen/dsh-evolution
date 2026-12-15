/** ACTIVATE handshake + crash-safe activation/resume/pre-active rollback/verify (22 §9, 24 R3, 26 §2.4). Order: checkpoint staging → write ACTIVATE(manifest) → move legacy → rename → rebuild(+stat) → B tx active → cleanup; open() rejects half-done states; --resume finishes idempotently and never recomputes legacy moves after rename. */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { foreignKeyCheck, openHomeDb, quickCheck, type HomeDb } from '../kernel/db.ts'
import { newTxId } from '../kernel/ids.ts'
import { HomeReader } from '../kernel/read.ts'
import { validatePlanShape } from '../kernel/plan.ts'
import { currentRevision, setRevision } from '../kernel/store.ts'
import { isEventType } from '../shared/events.ts'
import { EvolutionError } from '../shared/errors.ts'
import { INTERNAL_TMP_PREFIX, INTERNAL_TRASH_PREFIX, type HomePaths } from '../shared/paths.ts'
import { atomicWriteFile, diskPathFor, readDiskState } from '../shared/materialize.ts'
import { copyTree, dirNames, moveTree, readJsonOrNull, readTextOrNull, removePath, sha256File, statKind, walkFiles, writeTextAtomic } from './fsutil.ts'
import { buildLegacyPlan, isLegalMove, type LegacyMove } from './legacy.ts'
import { stagingPaths, type MigrateRoots } from './paths.ts'
import type { CheckEntry, MigrateCrashPoint } from './model.ts'

export class MigrationCrashError extends Error {
  readonly point: MigrateCrashPoint
  constructor(point: MigrateCrashPoint) { super(`simulated migration crash at ${point}`); this.name = 'MigrationCrashError'; this.point = point }
}
export interface ActivateOptions { crashAt?: MigrateCrashPoint; onStep?: (step: string) => void }
export interface ActivateMarker { schema: 1; migrationId: string; phase: 'ready'; manifest: LegacyMove[]; stagingSha256: string; rev: number; timestamp: string; sourceFingerprint: string; legacyRoot: string; stagingDb: string; homeDb: string }
export interface DiskState { homeDbExists: boolean; stagingExists: boolean; activateExists: boolean; homeDbState: string | null; migrationId: string | null; fingerprint: string | null; homeDbError: { code: string | null; message: string } | null }
export interface MoveSummary { moved: string[]; copied: string[]; skipped: string[]; conflicts: string[] }
export interface FinishResult { migrationId: string; fingerprint: string; rebuild: { written: number; unknown: string[]; paths: number }; active: { txId: string; rev: number }; cleaned: string[] }
export interface ActivateResult extends FinishResult { steps: string[]; legacy: MoveSummary }
export interface RollbackResult { ok: boolean; rolledBack: boolean; reason?: string; actions: string[]; restored: string[]; conflicts: string[] }
export interface VerifyResult { ok: boolean; checks: CheckEntry[]; counts: Record<string, number>; legacyExists: boolean; residue: boolean; state: string | null; fingerprint: string | null }

const normPath = (p: string): string => { const r = resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r }
function symlinkFree(path: string): boolean {
  let cur = resolve(path)
  for (;;) { if (statKind(cur) === 'symlink') return false; const parent = dirname(cur); if (parent === cur) return true; cur = parent }
}
const step = (o: ActivateOptions, name: string): void => { o.onStep?.(name) }
function crash(o: ActivateOptions, point: MigrateCrashPoint): void { if (o.crashAt === point) throw new MigrationCrashError(point) }
const objOf = (text: string | null): Record<string, unknown> | null => { if (text === null) return null; try { const v = JSON.parse(text) as unknown; return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null } catch { return null } }
const statSize = (p: string): number => { try { return statSync(p).size } catch { return 0 } }

export function inspectMigration(paths: HomePaths): DiskState {
  const sp = stagingPaths(paths)
  const out: DiskState = { homeDbExists: existsSync(paths.dbFile), stagingExists: existsSync(sp.stagingDb), activateExists: existsSync(sp.activate), homeDbState: null, migrationId: null, fingerprint: null, homeDbError: null }
  if (!out.homeDbExists) return out
  let db: HomeDb | null = null
  try {
    db = openHomeDb(paths.dbFile)
    const r = new HomeReader(db.db), info = objOf(r.getMeta('migration.info'))
    out.homeDbState = r.getMeta('migration.state'); out.migrationId = r.getMeta('migration.id')
    out.fingerprint = info !== null && typeof info.sourceFingerprint === 'string' ? info.sourceFingerprint : r.getMeta('migration.source_fingerprint')
  } catch (e) { out.homeDbError = { code: (e as { code?: string }).code ?? null, message: e instanceof Error ? e.message : String(e) } } finally { try { db?.close() } catch { /* ignore */ } }
  return out
}

function removeZeroWal(dbFile: string): void {
  for (const suffix of ['-wal', '-shm']) {
    const p = `${dbFile}${suffix}`, k = statKind(p)
    if (k === 'absent') continue
    if (k === 'file' && statSize(p) === 0) { removePath(p); continue }
    throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'staging-wal-present', path: p })
  }
}

/** Validate ACTIVATE: fields, staging sha/state/rev, and the manifest against the legacy-move allowlist + pending moves (fail-closed). */
export function validateActivate(paths: HomePaths, roots: MigrateRoots): { ok: boolean; marker: ActivateMarker | null; reason?: string } {
  const sp = stagingPaths(paths), parsed = readJsonOrNull(sp.activate), bad = (reason: string) => ({ ok: false, marker: null, reason })
  if (readTextOrNull(sp.activate) === null) return bad('activate-missing')
  if (parsed === null || !parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) return bad('activate-unreadable')
  const m = parsed.value as Partial<ActivateMarker>
  if (typeof m.migrationId !== 'string' || m.migrationId === '') return bad('activate-fields:migrationId')
  if (typeof m.stagingSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.stagingSha256)) return bad('activate-fields:stagingSha256')
  if (typeof m.rev !== 'number' || !Number.isInteger(m.rev) || m.rev < 0 || m.schema !== 1 || typeof m.timestamp !== 'string' || m.timestamp === '') return bad('activate-fields:rev-or-schema')
  if (!Array.isArray(m.manifest)) return bad('activate-fields:manifest')
  const current = buildLegacyPlan(roots), key = (x: LegacyMove): string => `${normPath(x.from)}|${normPath(x.to)}|${x.mode}`, pending = new Set(current.map(key)), seen = new Set<string>()
  for (const raw of m.manifest) {
    if (typeof raw !== 'object' || raw === null) return bad('activate-fields:manifest')
    const item = raw as Partial<LegacyMove>
    if (typeof item.from !== 'string' || typeof item.to !== 'string' || (item.mode !== 'move' && item.mode !== 'copy') || typeof item.kind !== 'string' || typeof item.reason !== 'string') return bad('activate-fields:manifest')
    const move = item as LegacyMove, k = key(move)
    if (seen.has(k)) return bad('activate-manifest-duplicate')
    if (!isLegalMove(roots, move)) return bad('activate-manifest-illegal')
    if (!symlinkFree(move.from) || !symlinkFree(move.to)) return bad('activate-manifest-symlink')
    if (!pending.has(k) && statKind(move.to) === 'absent') return bad('activate-manifest-unexpected')
    seen.add(k)
  }
  for (const c of current) if (!seen.has(key(c))) return bad('activate-manifest-missing')
  if (m.legacyRoot !== undefined && normPath(String(m.legacyRoot)) !== normPath(paths.legacyRoot)) return bad('activate-fields:legacyRoot')
  if (statKind(sp.stagingDb) !== 'file') return bad('staging-missing')
  if (sha256File(sp.stagingDb) !== m.stagingSha256) return bad('staging-sha-mismatch')
  let db: HomeDb | null = null
  try {
    db = openHomeDb(sp.stagingDb)
    const r = new HomeReader(db.db)
    if (r.getMeta('migration.state') !== 'ready') return bad(`staging-state:${String(r.getMeta('migration.state'))}`)
    if (r.revision() !== m.rev) return bad('activate-fields:rev-mismatch')
    if (!quickCheck(db.db).ok) return bad('staging-quick-check')
  } catch (e) { return bad(`staging-unreadable:${e instanceof Error ? e.message : String(e)}`) } finally { try { db?.close() } catch { /* ignore */ } }
  return { ok: true, marker: m as ActivateMarker }
}

function checkpointStaging(stagingDb: string): { rev: number; migrationId: string; fingerprint: string } {
  const h = openHomeDb(stagingDb)
  try {
    const r = new HomeReader(h.db), info = objOf(r.getMeta('migration.info')), migrationId = r.getMeta('migration.id') ?? ''
    if (r.getMeta('migration.state') !== 'ready') throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'staging-not-ready' })
    if (migrationId === '') throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'staging-missing-migration-id' })
    h.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    return { rev: r.revision(), migrationId, fingerprint: info !== null && typeof info.sourceFingerprint === 'string' ? info.sourceFingerprint : (r.getMeta('migration.source_fingerprint') ?? '') }
  } finally { h.close() }
}

function writeActivate(paths: HomePaths, manifest: LegacyMove[], opts: ActivateOptions): ActivateMarker {
  const sp = stagingPaths(paths), st = checkpointStaging(sp.stagingDb)
  removeZeroWal(sp.stagingDb)
  crash(opts, 'before-activate')
  const marker: ActivateMarker = { schema: 1, migrationId: st.migrationId, phase: 'ready', manifest, stagingSha256: sha256File(sp.stagingDb), rev: st.rev, timestamp: new Date().toISOString(), sourceFingerprint: st.fingerprint, legacyRoot: paths.legacyRoot, stagingDb: sp.stagingDb, homeDb: paths.dbFile }
  writeTextAtomic(sp.activate, `${JSON.stringify(marker, null, 2)}\n`)
  step(opts, 'write-ACTIVATE'); crash(opts, 'after-activate')
  return marker
}

function moveLegacy(manifest: LegacyMove[], opts: ActivateOptions): MoveSummary {
  const out: MoveSummary = { moved: [], copied: [], skipped: [], conflicts: [] }
  let movedCount = 0
  for (const item of manifest) {
    if (item.mode === 'copy') {
      if (statKind(item.from) === 'absent' || statKind(item.to) !== 'absent') { out.skipped.push(item.from); continue }
      copyTree(item.from, item.to); out.copied.push(item.from); continue
    }
    const r = moveTree(item.from, item.to)
    if (r.conflicts.length > 0) out.conflicts.push(...r.conflicts)
    if (r.moved) { out.moved.push(item.from); movedCount += 1; step(opts, `legacy-move:${item.kind}`); if (opts.crashAt === 'mid-legacy-move' && movedCount === 1) throw new MigrationCrashError('mid-legacy-move') }
    else out.skipped.push(item.from)
  }
  if (out.conflicts.length > 0) throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'legacy-move-conflict', paths: out.conflicts })
  step(opts, 'move-legacy'); crash(opts, 'after-legacy-move')
  return out
}

function renameToHome(paths: HomePaths, opts: ActivateOptions): void {
  const sp = stagingPaths(paths)
  if (existsSync(paths.dbFile)) throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'home-db-already-exists' })
  for (const suffix of ['-wal', '-shm']) { removePath(paths.dbFile + suffix); removePath(sp.stagingDb + suffix) }
  renameSync(sp.stagingDb, paths.dbFile)
  step(opts, 'rename-home-db'); crash(opts, 'after-rename')
}

interface RepairRow { path: string; hash: string; size: number; mtimeMs: number }

function rebuildFiles(paths: HomePaths, opts: ActivateOptions): { db: HomeDb; rows: number; repaired: RepairRow[]; unknown: string[] } {
  const db = openHomeDb(paths.dbFile)
  try {
    const reader = new HomeReader(db.db), rows = reader.listPaths({ includeDeleted: false }), repaired: RepairRow[] = []
    for (const row of rows) {
      if (row.contentHash === null) throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'path-without-content', path: row.path })
      const c = reader.getContent(row.contentHash)
      if (c === null) throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'content-missing', path: row.path })
      const bytes = c.text !== null ? new Uint8Array(Buffer.from(c.text, 'utf8')) : (c.bytes ?? new Uint8Array(0))
      if (createHash('sha256').update(bytes).digest('hex') !== row.contentHash) throw new EvolutionError('CONTENT_HASH_MISMATCH', { path: row.path })
      const target = diskPathFor(paths, row.path)
      atomicWriteFile(target, bytes, row.mode)
      const disk = readDiskState(target)
      if (disk.type !== 'file' || disk.hash !== row.contentHash) throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'rebuild-hash-mismatch', path: row.path })
      repaired.push({ path: row.path, hash: row.contentHash, size: disk.size ?? bytes.byteLength, mtimeMs: Math.round(disk.mtimeMs ?? Date.now()) })
      if (opts.crashAt === 'mid-rebuild' && repaired.length === 1) throw new MigrationCrashError('mid-rebuild')
    }
    const tracked = new Set(rows.map((r) => r.path)), unknown: string[] = []
    for (const [root, prefix] of [[paths.skillsRoot, 'skills'], [paths.memoryRoot, 'memory']] as const) {
      for (const abs of walkFiles(root)) {
        const rel = abs.slice(root.length + 1).replace(/\\/g, '/')
        if (rel.split('/').some((s) => s.includes(INTERNAL_TMP_PREFIX) || s.includes(INTERNAL_TRASH_PREFIX))) continue
        if (!tracked.has(`${prefix}/${rel}`)) unknown.push(`${prefix}/${rel}`)
      }
    }
    return { db, rows: rows.length, repaired, unknown }
  } catch (e) { try { db.close() } catch { /* ignore */ } throw e }
}

function finishActive(db: HomeDb, repaired: RepairRow[], migrationId: string, opts: ActivateOptions): { txId: string; rev: number } {
  const qc = quickCheck(db.db)
  if (!qc.ok) throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'post-rebuild-quick-check', rows: qc.rows.slice(0, 5) })
  const fk = foreignKeyCheck(db.db)
  if (fk.length > 0) throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'post-rebuild-fk', rows: fk.slice(0, 5) })
  crash(opts, 'before-active')
  const at = Date.now(), txId = newTxId(at)
  db.db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRevision(db.db) + 1
    db.db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, migration_ref) VALUES(?,?,?,?,?,?,?,?,?,?)').run(txId, 'B', 'migration.batch', 'migration', 'migration', at, rev - 1, rev, JSON.stringify({ kind: 'migration.batch', phase: 'active', rebuilt: repaired.length }), migrationId)
    for (const r of repaired) db.db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(r.hash, r.size, r.mtimeMs, r.path)
    db.db.prepare("INSERT INTO meta(key,value) VALUES('migration.state',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run('active')
    setRevision(db.db, rev)
    db.db.exec('COMMIT')
    return { txId, rev }
  } catch (e) { try { db.db.exec('ROLLBACK') } catch { /* ignore */ } throw e }
}

function cleanupResidue(paths: HomePaths): string[] {
  const sp = stagingPaths(paths), removed: string[] = []
  for (const f of [sp.activate, sp.stagingDb, `${sp.stagingDb}-wal`, `${sp.stagingDb}-shm`]) if (removePath(f)) removed.push(f)
  try { if (existsSync(paths.migrationRoot) && readdirSync(paths.migrationRoot).length === 0) { removePath(paths.migrationRoot); removed.push(paths.migrationRoot) } } catch { /* ignore */ }
  return removed
}

function finishActivation(paths: HomePaths, opts: ActivateOptions, inherited: { migrationId: string; fingerprint: string }): FinishResult {
  step(opts, 'rebuild-materialized')
  const rebuilt = rebuildFiles(paths, opts)
  let migrationId = inherited.migrationId, fingerprint = inherited.fingerprint, active: { txId: string; rev: number }
  try {
    const r = new HomeReader(rebuilt.db.db), metaId = r.getMeta('migration.id'), info = objOf(r.getMeta('migration.info'))
    if (metaId !== null && metaId !== '') migrationId = metaId
    if (info !== null && typeof info.sourceFingerprint === 'string') fingerprint = info.sourceFingerprint
    if (migrationId === '') throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'home-missing-migration-id' })
    active = finishActive(rebuilt.db, rebuilt.repaired, migrationId, opts)
  } catch (e) { try { rebuilt.db.close() } catch { /* ignore */ } throw e }
  rebuilt.db.close()
  step(opts, 'write-active'); crash(opts, 'after-active'); step(opts, 'cleanup')
  return { migrationId, fingerprint, rebuild: { written: rebuilt.repaired.length, unknown: rebuilt.unknown, paths: rebuilt.rows }, active, cleaned: cleanupResidue(paths) }
}

/** Fresh activation from a ready staging DB. */
export function activateStaged(paths: HomePaths, legacyPlan: LegacyMove[], opts: ActivateOptions = {}): ActivateResult {
  const marker = writeActivate(paths, legacyPlan, opts), legacy = moveLegacy(marker.manifest, opts)
  renameToHome(paths, opts)
  return { ...finishActivation(paths, opts, { migrationId: marker.migrationId, fingerprint: marker.sourceFingerprint }), steps: ['checkpoint-staging', 'write-ACTIVATE', 'move-legacy', 'rename-home-db', 'rebuild-materialized', 'write-active', 'cleanup'], legacy }
}

/** Resume any half-done state; `{needsFull:true}` when staging is unusable and a fresh migration should restart. A tampered/invalid ACTIVATE fails closed (`MIGRATION_STAGING_INVALID` + `failClosed`) without moving anything. */
export function resumeActivation(roots: MigrateRoots, legacyPlan: LegacyMove[] | null, opts: ActivateOptions = {}): { needsFull?: boolean; phase: string; result?: ActivateResult } {
  const paths = roots.paths, sp = stagingPaths(paths), st = inspectMigration(paths)
  if (st.homeDbExists) {
    if (st.homeDbError !== null) throw new EvolutionError('HOME_DB_CORRUPT', st.homeDbError)
    if (st.homeDbState === 'active') {
      const cleaned = cleanupResidue(paths); step(opts, 'cleanup')
      return { phase: 'already-active', result: { migrationId: st.migrationId ?? '', fingerprint: st.fingerprint ?? '', rebuild: { written: 0, unknown: [], paths: 0 }, active: { txId: '', rev: 0 }, cleaned, steps: ['cleanup'], legacy: { moved: [], copied: [], skipped: [], conflicts: [] } } }
    }
    if (st.homeDbState === 'ready') return { phase: 'after-rename', result: { ...finishActivation(paths, opts, { migrationId: st.migrationId ?? '', fingerprint: st.fingerprint ?? '' }), steps: ['rebuild-materialized', 'write-active', 'cleanup'], legacy: { moved: [], copied: [], skipped: [], conflicts: [] } } }
    throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: 'illegal-migration-state', state: st.homeDbState })
  }
  if (!st.stagingExists) return { needsFull: true, phase: 'nothing' }
  let marker: ActivateMarker
  if (st.activateExists) {
    const v = validateActivate(paths, roots)
    if (!v.ok || v.marker === null) throw new EvolutionError('MIGRATION_STAGING_INVALID', { reason: `activate-invalid:${v.reason ?? 'unknown'}`, failClosed: true })
    marker = v.marker
    checkpointStaging(sp.stagingDb); removeZeroWal(sp.stagingDb)
  } else {
    if (legacyPlan === null) return { needsFull: true, phase: 'staging-without-manifest' }
    const c = checkpointStaging(sp.stagingDb)
    removeZeroWal(sp.stagingDb)
    marker = { schema: 1, migrationId: c.migrationId, phase: 'ready', manifest: legacyPlan, stagingSha256: sha256File(sp.stagingDb), rev: c.rev, timestamp: new Date().toISOString(), sourceFingerprint: c.fingerprint, legacyRoot: paths.legacyRoot, stagingDb: sp.stagingDb, homeDb: paths.dbFile }
    writeTextAtomic(sp.activate, `${JSON.stringify(marker, null, 2)}\n`)
    step(opts, 'write-ACTIVATE'); crash(opts, 'after-activate')
  }
  const legacy = moveLegacy(marker.manifest, opts)
  renameToHome(paths, opts)
  return { phase: 'from-staging', result: { ...finishActivation(paths, opts, { migrationId: marker.migrationId, fingerprint: marker.sourceFingerprint }), steps: ['move-legacy', 'rename-home-db', 'rebuild-materialized', 'write-active', 'cleanup'], legacy } }
}

export function cleanupMigrationResidue(paths: HomePaths): string[] { return cleanupResidue(paths) }

function pruneEmpty(dir: string): void {
  for (const name of (() => { try { return dirNames(dir) } catch { return [] as string[] } })()) {
    const full = join(dir, name)
    if (statKind(full) !== 'dir') continue
    pruneEmpty(full)
    try { if (readdirSync(full).length === 0) removePath(full) } catch { /* keep */ }
  }
}

/** Roll back a half-done activation BEFORE active (24 R3): clear DB-known materialized files, home.db → staging, restore legacy, remove ACTIVATE. After active it refuses (use backup + old profile). */
export function rollbackPreActive(paths: HomePaths, opts: { manifest?: LegacyMove[] } = {}): RollbackResult {
  const sp = stagingPaths(paths), out: RollbackResult = { ok: true, rolledBack: true, actions: [], restored: [], conflicts: [] }, st = inspectMigration(paths)
  if (st.homeDbExists && st.homeDbState === 'active') return { ok: false, rolledBack: false, reason: 'already-active', actions: [], restored: [], conflicts: [] }
  if (st.homeDbExists && st.homeDbState !== null && st.homeDbState !== 'ready') return { ok: false, rolledBack: false, reason: `state-${st.homeDbState}`, actions: [], restored: [], conflicts: [] }
  let manifest = opts.manifest ?? []
  if (manifest.length === 0 && st.activateExists) { const m = objOf(readTextOrNull(sp.activate)); if (m !== null && Array.isArray(m.manifest)) manifest = m.manifest as LegacyMove[] }
  if (st.homeDbExists) {
    if (st.homeDbError !== null) return { ok: false, rolledBack: false, reason: 'home-db-invalid', actions: [], restored: [], conflicts: [] }
    let db: HomeDb | null = null
    try {
      db = openHomeDb(paths.dbFile)
      let removed = 0
      for (const row of new HomeReader(db.db).listPaths({ includeDeleted: true })) { try { if (removePath(diskPathFor(paths, row.path))) removed += 1 } catch { /* ignore */ } }
      pruneEmpty(paths.skillsRoot); pruneEmpty(paths.memoryRoot); db.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      if (removed > 0) out.actions.push(`clear-materialized:${removed}`)
    } finally { try { db?.close() } catch { /* ignore */ } }
    for (const suffix of ['-wal', '-shm']) { removePath(paths.dbFile + suffix); removePath(sp.stagingDb + suffix) }
    removePath(sp.stagingDb); renameSync(paths.dbFile, sp.stagingDb); out.actions.push('home.db→staging/home.db')
  }
  for (const item of [...manifest].reverse()) {
    if (statKind(item.to) === 'absent') continue
    const r = moveTree(item.to, item.from)
    if (r.conflicts.length > 0) out.conflicts.push(...r.conflicts)
    if (r.moved || r.merged) out.restored.push(item.from)
  }
  if (out.restored.length > 0) out.actions.push('restore-legacy')
  if (out.conflicts.length > 0) return { ok: false, rolledBack: false, reason: 'restore-conflicts', actions: out.actions, restored: out.restored, conflicts: out.conflicts }
  if (existsSync(sp.activate)) { removePath(sp.activate); out.actions.push('delete-ACTIVATE') }
  try {
    if (existsSync(paths.legacyRoot)) {
      pruneEmpty(paths.legacyRoot)
      if (readdirSync(paths.legacyRoot).length === 0) { removePath(paths.legacyRoot); out.actions.push('remove-empty-legacy') }
    }
  } catch { /* ignore */ }
  return out
}

/** Read-only verification of an activated home (`migrate verify`). */
export function verifyMigratedHome(paths: HomePaths): VerifyResult {
  const sp = stagingPaths(paths), checks: CheckEntry[] = [], counts: Record<string, number> = {}
  const add = (name: string, ok: boolean, detail?: string): void => { checks.push({ name, ok, ...(detail === undefined ? {} : { detail }) }) }
  const residue = existsSync(sp.activate) || existsSync(sp.stagingDb)
  add('residue.absent', !residue, residue ? 'ACTIVATE or staging home.db still present' : undefined)
  if (!existsSync(paths.dbFile)) { add('home_db.exists', false, 'home.db missing'); return { ok: false, checks, counts, legacyExists: existsSync(paths.legacyRoot), residue, state: null, fingerprint: null } }
  add('home_db.exists', true)
  let db: HomeDb | null = null, state: string | null = null, fingerprint: string | null = null
  try {
    db = openHomeDb(paths.dbFile)
    const r = new HomeReader(db.db), qc = quickCheck(db.db), fk = foreignKeyCheck(db.db)
    add('db.quick_check', qc.ok, qc.ok ? undefined : qc.rows.join('; ')); add('db.foreign_key_check', fk.length === 0, fk.length === 0 ? undefined : fk.slice(0, 3).join('; '))
    state = r.getMeta('migration.state'); fingerprint = r.getMeta('migration.source_fingerprint')
    add('migration.state.active', state === 'active', `state=${String(state)}`); add('migration.source_fingerprint', typeof fingerprint === 'string' && /^[0-9a-f]{64}$/.test(fingerprint), fingerprint === null ? 'missing' : undefined)
    for (const [name, sql] of [['docs', 'SELECT COUNT(*) AS n FROM content'], ['paths', 'SELECT COUNT(*) AS n FROM path WHERE deleted=0'], ['events', 'SELECT COUNT(*) AS n FROM event'], ['artifacts', 'SELECT COUNT(*) AS n FROM artifact'], ['proposals', 'SELECT COUNT(*) AS n FROM proposal'], ['runs', 'SELECT COUNT(*) AS n FROM run'], ['usage', 'SELECT COUNT(*) AS n FROM usage'], ['tx', 'SELECT COUNT(*) AS n FROM tx'], ['dirty', 'SELECT COUNT(*) AS n FROM dirty']] as const) counts[name] = Number((db.db.prepare(sql).get() as { n?: number } | undefined)?.n ?? 0)
    add('dirty.empty', counts.dirty === 0, `dirty=${counts.dirty}`)
    const revMeta = Number(r.getMeta('revision') ?? '0'), maxRev = Number((db.db.prepare('SELECT COALESCE(MAX(rev),0) AS n FROM tx').get() as { n?: number } | undefined)?.n ?? 0)
    add('revision.matches-max-tx', revMeta === maxRev, `meta.revision=${revMeta}, max(tx.rev)=${maxRev}`)
    const badRefs = Number((db.db.prepare('SELECT COUNT(*) AS n FROM path p LEFT JOIN content c ON c.hash=p.content_hash WHERE p.deleted=0 AND (p.content_hash IS NULL OR c.hash IS NULL)').get() as { n?: number } | undefined)?.n ?? 0)
    add('path.content-refs', badRefs === 0, `${badRefs} path row(s) lack content`)
    const badEvents = (db.db.prepare('SELECT type FROM event').all() as Array<{ type: string }>).filter((e) => !isEventType(e.type))
    add('event.types', badEvents.length === 0, badEvents.length === 0 ? undefined : badEvents.slice(0, 3).map((e) => e.type).join(','))
    const badPlans = (db.db.prepare('SELECT proposal_id, plan_json FROM proposal WHERE plan_json IS NOT NULL').all() as Array<{ proposal_id: string; plan_json: string }>).filter((p) => { try { validatePlanShape(JSON.parse(p.plan_json) as unknown); return false } catch { return true } })
    add('proposal.plan_json-valid', badPlans.length === 0, badPlans.length === 0 ? undefined : badPlans.slice(0, 3).map((p) => p.proposal_id).join(','))
    const live = r.listPaths({ includeDeleted: false }), missing: string[] = [], mismatched: string[] = []
    for (const row of live) {
      const disk = readDiskState(diskPathFor(paths, row.path))
      if (disk.type !== 'file') missing.push(row.path)
      else if (disk.hash !== row.contentHash || row.materializedHash !== row.contentHash) mismatched.push(row.path)
      else counts.materialized = (counts.materialized ?? 0) + 1
    }
    add('materialized.files', missing.length === 0, missing.length === 0 ? undefined : `missing: ${missing.slice(0, 3).join(', ')}`)
    add('materialized.hashes', mismatched.length === 0, mismatched.length === 0 ? undefined : `mismatch: ${mismatched.slice(0, 3).join(', ')}`)
  } catch (e) { add('db.readable', false, e instanceof Error ? e.message : String(e)) } finally { try { db?.close() } catch { /* ignore */ } }
  add('legacy.dir', existsSync(paths.legacyRoot), existsSync(paths.legacyRoot) ? undefined : 'legacy-0.69 missing')
  return { ok: checks.every((c) => c.ok), checks, counts, legacyExists: existsSync(paths.legacyRoot), residue, state, fingerprint }
}

export function purgeLegacy(paths: HomePaths): { removed: boolean; path: string } { return { removed: removePath(paths.legacyRoot), path: paths.legacyRoot } }
