import { existsSync, lstatSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { sha256Hex } from '../shared/content.ts'
import { EvolutionError } from '../shared/errors.ts'
import { newTxId } from './ids.ts'
import { LIMITS } from '../shared/limits.ts'
import {
  archiveSkillIdFromNameFile,
  classifyDiskPath,
  isInternalName,
  isLegacySidecarName,
  materializeTarget,
  parseLogicalPath,
  symlinkEscapeReason,
  type HomePaths,
  type PathKind,
} from '../shared/paths.ts'
import type { Actor, EventDraft } from './plan.ts'
import type { HomeReader, PathRecord } from './read.ts'
import { readDiskState, type DiskState } from '../shared/materialize.ts'

export interface SyncEnv {
  paths: HomePaths
  db: DatabaseSync
  reader: HomeReader
  now: () => number
  notify: (rev: number, txId: string, cls: 'A' | 'B', kind: string) => void
}

export interface SyncOptions {
  paths?: string[]
  scope?: 'paths' | 'all'
  mode?: 'fast' | 'hash'
  waitMs?: number
  skipIfBusy?: boolean
  maxItems?: number
  /** Internal: plan pre-sync probe (apply/propose/decide); skips external-discovery unknown-dir rules. */
  fromPlan?: boolean
}

export interface SyncReport {
  imported: string[]
  deleted: string[]
  repaired: string[]
  issues: Array<{ path: string; issue: string }>
  skipped: string[]
  busy?: boolean
  rev: number
}

interface Candidate {
  logical: string
  diskPath: string
  pathKind?: PathKind
  skillId?: string | null
}

const MAX_WALK_DEPTH = 12
const MAX_WALK_FILES = 5000

function currentRev(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM meta WHERE key='revision'").get() as { value?: string } | undefined
  const n = Number(row?.value ?? 0)
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
}

function setRev(db: DatabaseSync, rev: number): void {
  db.prepare("INSERT INTO meta(key,value) VALUES('revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(rev))
}

function insertEvent(db: DatabaseSync, txId: string, actor: Actor, at: number, e: EventDraft): void {
  db.prepare('INSERT INTO event(tx_id, type, actor_type, actor_id, at, payload_json) VALUES(?,?,?,?,?,?)').run(
    txId, e.type, actor.type, actor.id ?? null, at, JSON.stringify(e.payload),
  )
}

function normalizeUtf8(bytes: Uint8Array): string | null {
  const text = Buffer.from(bytes).toString('utf8')
  return Buffer.from(text, 'utf8').equals(Buffer.from(bytes)) ? text : null
}

function isTextRequiredKind(kind: PathKind): boolean {
  return kind === 'skill' || kind === 'memory'
}

function statFastMatch(row: PathRecord, diskPath: string): DiskState | null {
  if (row.deleted || !row.materializedHash || row.diskSize === null || row.diskMtimeMs === null) return null
  try {
    const st = lstatSync(diskPath)
    if (!st.isFile()) return null
    if (st.size !== row.diskSize) return null
    if (Math.abs(st.mtimeMs - row.diskMtimeMs) > 1.5) return null
    return { exists: true, type: 'file', hash: row.materializedHash, size: st.size, mtimeMs: row.diskMtimeMs }
  } catch {
    return null
  }
}

function scanDisk(env: SyncEnv, scope: 'paths' | 'all', requested?: string[]): { candidates: Candidate[]; issues: Array<{ path: string; issue: string }>; skipped: string[] } {
  const issues: Array<{ path: string; issue: string }> = []
  const skipped: string[] = []
  const candidates = new Map<string, Candidate>()

  const addFile = (logical: string, diskPath: string, pathKind?: PathKind, skillId?: string | null): void => {
    if (!candidates.has(logical)) candidates.set(logical, { logical, diskPath, ...(pathKind ? { pathKind } : {}), ...(skillId ? { skillId } : {}) })
  }

  if (scope === 'paths') {
    for (const raw of requested ?? []) {
      let parsed
      try {
        parsed = parseLogicalPath(raw)
      } catch (e) {
        issues.push({ path: raw, issue: e instanceof EvolutionError ? String(e.params?.reason ?? 'invalid') : 'invalid-logical' })
        continue
      }
      addFile(parsed.path, materializeTarget(env.paths, parsed.path), parsed.kind, parsed.skillId ?? null)
    }
    return { candidates: [...candidates.values()], issues, skipped }
  }

  // scope=all: walk skillsRoot + memoryRoot, classify everything; DB-live paths are unioned in by caller.
  let filesSeen = 0
  const walk = (root: string, logicalRoot: 'skills' | 'memory'): void => {
    const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
    while (stack.length > 0) {
      const { dir, depth } = stack.pop()!
      if (depth > MAX_WALK_DEPTH) continue
      let entries
      try {
        if (!existsSync(dir)) continue
        entries = readdirSync(dir, { withFileTypes: true })
      } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') continue
        issues.push({ path: dir, issue: `unreadable-dir:${(e as NodeJS.ErrnoException)?.code ?? 'error'}` })
        continue
      }
      for (const ent of entries) {
        if (filesSeen >= MAX_WALK_FILES) break
        const full = join(dir, ent.name)
        const rel = full.slice(root.length).replace(/^[\\/]+/, '')
        const logicalGuess = `${logicalRoot}/${rel.split(/[\\/]/).join('/')}`
        if (isInternalName(ent.name) || isLegacySidecarName(ent.name) || ent.name === '.git' || ent.name === 'node_modules') {
          // R19/R36: sync's full discovery is already walking the tree; remove stale kernel temp/trash files it sees.
          if (ent.isFile() && isInternalName(ent.name)) {
            try { unlinkSync(full) } catch { /* best-effort; the next rebuild/prune retries */ }
          }
          skipped.push(logicalGuess)
          continue
        }
        if (ent.isSymbolicLink()) {
          issues.push({ path: logicalGuess, issue: 'symlink' })
          continue
        }
        if (ent.isDirectory()) {
          stack.push({ dir: full, depth: depth + 1 })
          continue
        }
        if (!ent.isFile()) {
          skipped.push(logicalGuess)
          continue
        }
        filesSeen++
        const cls = classifyDiskPath(env.paths, full)
        if (cls.type !== 'logical') {
          if (cls.type === 'unknown') issues.push({ path: logicalGuess, issue: `unknown:${cls.reason}` })
          else skipped.push(logicalGuess)
          continue
        }
        addFile(cls.logical, full, cls.kind, cls.skillId ?? null)
        void logicalGuess
      }
    }
  }
  walk(env.paths.skillsRoot, 'skills')
  walk(env.paths.memoryRoot, 'memory')
  return { candidates: [...candidates.values()], issues, skipped }
}

function archiveSkillId(env: SyncEnv, logical: string): string | null {
  const parsed = parseLogicalPath(logical)
  if (parsed.kind !== 'archive') return parsed.skillId ?? null
  const dir = parsed.parts[1]!
  const existing = env.reader.listPaths({ prefix: `archive/${dir}/`, includeDeleted: true })
  for (const row of existing) if (row.skillId) return row.skillId
  try {
    const nameFile = join(env.paths.skillsRoot, '.archive', dir, '.archive-name')
    const text = readFileSync(nameFile, 'utf8')
    return archiveSkillIdFromNameFile(text) ?? dir
  } catch {
    return dir
  }
}

function pathIdentity(env: SyncEnv, logical: string): { kind: PathKind; skillId: string | null } {
  const parsed = parseLogicalPath(logical)
  const kind = parsed.kind
  const skillId = kind === 'archive' ? archiveSkillId(env, logical) : (parsed.skillId ?? null)
  return { kind, skillId }
}

function writeContentRow(db: DatabaseSync, hash: string, kind: string, text: string | null, bytes: Uint8Array | null, at: number): void {
  const exists = db.prepare('SELECT hash FROM content WHERE hash = ?').get(hash)
  if (exists) return
  db.prepare('INSERT INTO content(hash, kind, text, bytes, size, created_at) VALUES(?,?,?,?,?,?)').run(
    hash, kind, text, bytes ? Buffer.from(bytes) : null, bytes ? bytes.byteLength : Buffer.byteLength(text ?? '', 'utf8'), at,
  )
}

function insertTxA(db: DatabaseSync, kind: string, actor: Actor, at: number, rev: number, summary: Record<string, unknown>): string {
  const txId = newTxId(at)
  db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
    txId, 'A', kind, actor.type, actor.id ?? null, at, rev - 1, rev, JSON.stringify(summary),
  )
  return txId
}

function importFile(env: SyncEnv, logical: string, diskPath: string, disk: DiskState, identity: { kind: PathKind; skillId: string | null }, before: PathRecord | null, actor: Actor): { ok: true; hash: string } | { ok: false; issue: string } {
  const db = env.db
  const now = env.now()
  let bytes: Uint8Array
  let mode = 0o644
  try {
    const st = statSync(diskPath)
    bytes = disk.bytes ? new Uint8Array(disk.bytes) : new Uint8Array(readFileSync(diskPath))
    mode = st.mode & 0o777
  } catch (e) {
    return { ok: false, issue: `unreadable:${(e as NodeJS.ErrnoException)?.code ?? 'error'}` }
  }
  if (bytes.byteLength > LIMITS.maxContentBytes) return { ok: false, issue: 'too-large' }
  const text = normalizeUtf8(bytes)
  if (isTextRequiredKind(identity.kind) && text === null) return { ok: false, issue: 'invalid-utf8' }
  const hash = sha256Hex(bytes)
  const contentKind = identity.kind === 'skill' ? 'skill' : identity.kind === 'support' ? 'support' : identity.kind
  const textValue = identity.kind === 'support' && text === null ? null : text
  const bytesValue = textValue === null ? bytes : null
  const beforeHash = before && !before.deleted ? before.contentHash : null
  const diskSize = disk.size ?? bytes.byteLength
  const diskMtime = disk.mtimeMs ?? now
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRev(db) + 1
    const txId = insertTxA(db, 'external.import', actor, now, rev, { path: logical, hash, kind: identity.kind })
    writeContentRow(db, hash, contentKind, textValue, bytesValue, now)
    const existing = db.prepare('SELECT * FROM path WHERE path=?').get(logical) as Record<string, unknown> | undefined
    if (existing) {
      db.prepare('UPDATE path SET kind=?, skill_id=?, content_hash=?, materialized_hash=?, disk_size=?, disk_mtime_ms=?, mode=?, deleted=0, updated_tx=?, updated_rev=? WHERE path=?').run(
        identity.kind, identity.skillId, hash, hash, diskSize, diskMtime, mode, txId, rev, logical,
      )
    } else {
      db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, materialized_hash, disk_size, disk_mtime_ms, mode, deleted, updated_tx, updated_rev) VALUES(?,?,?,?,?,?,?,?,0,?,?)').run(
        logical, identity.kind, identity.skillId, hash, hash, diskSize, diskMtime, mode, txId, rev,
      )
    }
    db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash, before_mode, after_mode) VALUES(?,?,?,?,?,?,?,?)').run(
      txId, 1, 'write', logical, beforeHash, hash, before?.mode ?? null, mode,
    )
    insertEvent(db, txId, actor, now, { type: 'external.import', payload: { path: logical, afterHash: hash, kind: identity.kind, skillId: identity.skillId, source: 'scan' } })
    setRev(db, rev)
    db.exec('COMMIT')
    env.notify(rev, txId, 'A', 'external.import')
    return { ok: true, hash }
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    return { ok: false, issue: `import-failed:${e instanceof Error ? e.message : String(e)}` }
  }
}

function deleteExternal(env: SyncEnv, row: PathRecord, actor: Actor): boolean {
  const db = env.db
  const now = env.now()
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRev(db) + 1
    const txId = insertTxA(db, 'external.delete', actor, now, rev, { path: row.path, beforeHash: row.contentHash })
    db.prepare('UPDATE path SET deleted=1, content_hash=NULL, materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL, updated_tx=?, updated_rev=? WHERE path=?').run(txId, rev, row.path)
    db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash, before_mode, after_mode) VALUES(?,?,?,?,?,?,?,?)').run(
      txId, 1, 'delete', row.path, row.contentHash, null, row.mode, null,
    )
    insertEvent(db, txId, actor, now, { type: 'external.delete', payload: { path: row.path, beforeHash: row.contentHash } })
    setRev(db, rev)
    db.exec('COMMIT')
    env.notify(rev, txId, 'A', 'external.delete')
    return true
  } catch {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    return false
  }
}

function repairMaterialized(env: SyncEnv, row: PathRecord, disk: DiskState, actor: Actor): boolean {
  if (!row.contentHash || !disk.hash) return false
  const db = env.db
  const now = env.now()
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRev(db) + 1
    const txId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', 'materialize.repair', actor.type, actor.id ?? null, now, rev - 1, rev, JSON.stringify({ path: row.path }),
    )
    db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(disk.hash, disk.size, disk.mtimeMs, row.path)
    setRev(db, rev)
    db.exec('COMMIT')
    env.notify(rev, txId, 'B', 'materialize.repair')
    return true
  } catch {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    return false
  }
}

function flushIssues(env: SyncEnv, issues: Array<{ path: string; issue: string }>, actor: Actor): void {
  if (issues.length === 0) return
  const db = env.db
  for (let i = 0; i < issues.length; i += LIMITS.maxEventsPerTx) {
    const batch = issues.slice(i, i + LIMITS.maxEventsPerTx)
    const now = env.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      const rev = currentRev(db) + 1
      const txId = newTxId(now)
      db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
        txId, 'B', 'external.issues', actor.type, actor.id ?? null, now, rev - 1, rev, JSON.stringify({ count: batch.length }),
      )
      for (const it of batch) insertEvent(db, txId, actor, now, { type: 'external.issue', payload: { path: it.path, issue: it.issue } })
      setRev(db, rev)
      db.exec('COMMIT')
      env.notify(rev, txId, 'B', 'external.issues')
    } catch {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      break
    }
  }
}

/** External sync; caller holds HomeLock and has already healed dirty rows. Never overwrites external files. */
function discoveryIssue(logical: string, knownSkills: ReadonlySet<string>, fromPlan: boolean | undefined): string | null {
  if (fromPlan) return null
  const supportM = /^skills\/([^/]+)\/(.+)$/.exec(logical)
  if (supportM && supportM[2] !== 'SKILL.md' && !knownSkills.has(supportM[1]!)) return 'unknown:no-skill'
  const markerM = /^markers\/([^/]+)\//.exec(logical)
  if (markerM && !knownSkills.has(markerM[1]!)) return 'unknown:orphan-marker'
  return null
}

function collectKnownSkills(allRows: PathRecord[], byLogical: ReadonlyMap<string, Candidate>): Set<string> {
  const known = new Set<string>()
  for (const r of allRows) {
    if (r.deleted) continue
    const m = /^skills\/([^/]+)\//.exec(r.path)
    if (m) known.add(m[1]!)
  }
  for (const logical of byLogical.keys()) {
    const m = /^skills\/([^/]+)\/SKILL\.md$/.exec(logical)
    if (m) known.add(m[1]!)
  }
  return known
}

export function runSync(env: SyncEnv, opts: SyncOptions = {}): SyncReport {
  const scope = opts.scope ?? (opts.paths ? 'paths' : 'all')
  const mode = opts.mode ?? 'fast'
  // scope=all processes the whole discovery (bounded by walk limits); maxItems only bounds explicit path lists.
  const maxItems = scope === 'all' ? Math.max(0, opts.maxItems ?? Number.MAX_SAFE_INTEGER) : Math.max(0, Math.min(LIMITS.maxItemsPerSync, opts.maxItems ?? LIMITS.maxItemsPerSync))
  const actor: Actor = { type: 'external', id: 'sync' }
  const { candidates, issues, skipped } = scanDisk(env, scope, opts.paths)
  const dirty = new Set((env.db.prepare('SELECT path FROM dirty').all() as Array<{ path: string }>).map((r) => r.path))
  const report: SyncReport = { imported: [], deleted: [], repaired: [], issues, skipped, rev: env.reader.revision() }
  // One read of the DB path map for the whole sync (avoids 1k+ per-path SQL lookups during scope=all).
  const allRows = env.reader.listPaths({ includeDeleted: true })
  const rowByPath = new Map(allRows.map((r) => [r.path, r]))

  // scope=all must also notice DB-live paths whose disk file disappeared. Add them as candidates (deduped).
  const byLogical = new Map<string, Candidate>()
  for (const c of candidates) byLogical.set(c.logical, c)
  if (scope === 'all') {
    for (const row of allRows) {
      if (row.deleted) continue
      if (!byLogical.has(row.path)) byLogical.set(row.path, { logical: row.path, diskPath: materializeTarget(env.paths, row.path) })
    }
  }
  const knownSkills = collectKnownSkills(allRows, byLogical)

  let processed = 0
  for (const cand of byLogical.values()) {
    if (processed >= maxItems) {
      report.skipped.push(cand.logical)
      continue
    }
    if (dirty.has(cand.logical)) {
      report.skipped.push(cand.logical)
      continue
    }
    // R4 (external discovery only): never import support/markers for an unknown skill directory.
    const disc = discoveryIssue(cand.logical, knownSkills, opts.fromPlan)
    if (disc !== null) { report.issues.push({ path: cand.logical, issue: disc }); continue }
    processed++
    const row = rowByPath.get(cand.logical) ?? null
    const diskPath = cand.diskPath
    const escape = symlinkEscapeReason(env.paths, cand.logical, diskPath)
    if (escape !== null) { issues.push({ path: cand.logical, issue: `unsafe-symlink:${escape}` }); continue }
    let disk: DiskState
    if (mode === 'fast' && row) {
      const fast = statFastMatch(row, diskPath)
      disk = fast ?? readDiskState(diskPath)
    } else {
      disk = readDiskState(diskPath)
    }
    if (disk.tooLarge) {
      report.issues.push({ path: cand.logical, issue: 'too-large' })
      continue
    }
    if (disk.type === 'missing') {
      if (row && !row.deleted) {
        if (deleteExternal(env, row, actor)) report.deleted.push(cand.logical)
        else report.issues.push({ path: cand.logical, issue: 'delete-failed' })
      }
      continue
    }
    if (disk.type === 'dir' || disk.type === 'symlink' || disk.type === 'unreadable') {
      report.issues.push({ path: cand.logical, issue: `disk-${disk.type}` })
      continue
    }
    let identity: { kind: PathKind; skillId: string | null }
    try {
      identity = row ? { kind: row.kind, skillId: row.skillId } : pathIdentity(env, cand.logical)
    } catch {
      report.issues.push({ path: cand.logical, issue: 'invalid-identity' })
      continue
    }
    if (row && !row.deleted) {
      const hash = disk.hash
      if (!hash) {
        report.issues.push({ path: cand.logical, issue: 'hash-unavailable' })
        continue
      }
      if (row.materializedHash !== null && hash === row.materializedHash) {
        continue
      }
      if (hash === row.contentHash) {
        if (repairMaterialized(env, row, disk, actor)) report.repaired.push(cand.logical)
        continue
      }
      const imp = importFile(env, cand.logical, diskPath, disk, identity, row, actor)
      if (imp.ok) report.imported.push(cand.logical)
      else report.issues.push({ path: cand.logical, issue: imp.issue })
      continue
    }
    // absent or deleted tombstone: external create/revive
    const imp = importFile(env, cand.logical, diskPath, disk, identity, row, actor)
    if (imp.ok) report.imported.push(cand.logical)
    else report.issues.push({ path: cand.logical, issue: imp.issue })
  }
  flushIssues(env, report.issues, actor)
  report.rev = env.reader.revision()
  return report
}
