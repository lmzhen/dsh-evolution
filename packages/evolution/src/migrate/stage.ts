/** Persist the plan into `migration/home.db` as `migration.batch` transactions: class A = content/path/tx/tx_op (no dirty, stat NULL), class B = runs/artifacts/proposals/usage/events/meta. Kernel `openHomeDb` owns schema/app_id/uv/pragmas; ends state='ready'. */
import { readFileSync } from 'node:fs'
import { openHomeDb, quickCheck, foreignKeyCheck, type HomeDb } from '../kernel/db.ts'
import { newTxId } from '../kernel/ids.ts'
import { HomeReader } from '../kernel/read.ts'
import { currentRevision, insertContentInTx, setRevision } from '../kernel/store.ts'
import { sha256Hex } from '../shared/content.ts'
import { EvolutionError } from '../shared/errors.ts'
import { parseLogicalPath } from '../shared/paths.ts'
import { removePath, statKind } from './fsutil.ts'
import { makeProposal, type MigrationPlan, type PlanContent, type PlanMeta, type PlanPath } from './model.ts'

type Db = HomeDb['db']
export interface StagingInfo { stagingDb: string; migrationId: string; state: string; rev: number; quickCheck: boolean; foreignKey: string[]; counts: Record<string, number> }
export interface StagingExtra { backupDir: string | null; reportFile: string; legacyRoot: string; startedAt: string }

function tx(db: Db, cls: 'A' | 'B', at: number, id: string, fn: (txId: string, rev: number) => void): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRevision(db) + 1, txId = newTxId(at)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, migration_ref) VALUES(?,?,?,?,?,?,?,?,?)').run(txId, cls, 'migration.batch', 'migration', 'migration', at, rev - 1, rev, id)
    fn(txId, rev)
    setRevision(db, rev)
    db.exec('COMMIT')
  } catch (e) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw e }
}

function verifyContent(c: PlanContent): void {
  const bytes = c.text !== null ? Buffer.from(c.text, 'utf8') : c.bytes
  if (bytes === null || sha256Hex(bytes) !== c.hash || bytes.byteLength !== c.size) throw new EvolutionError('CONTENT_HASH_MISMATCH', { hash: c.hash })
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

function writePaths(db: Db, plan: MigrationPlan, at: number, id: string): void {
  const byHash = new Map(plan.contents.map((c) => [c.hash, c])), written = new Set<string>()
  const put = (hash: string): void => {
    if (written.has(hash)) return
    const c = byHash.get(hash)
    if (c === undefined) throw new EvolutionError('CONTENT_MISSING', { hash })
    verifyContent(c); insertContentInTx(db, c.hash, c.kind, c.text, c.bytes, c.size, at); written.add(hash)
  }
  for (const chunk of chunks(plan.paths, 200)) tx(db, 'A', at, id, (txId, rev) => {
    for (const row of chunk) put(row.hash)
    chunk.forEach((row: PlanPath, n: number) => {
      parseLogicalPath(row.path)
      db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, materialized_hash, disk_size, disk_mtime_ms, mode, deleted, updated_tx, updated_rev) VALUES(?,?,?,?,NULL,NULL,NULL,?,0,?,?)').run(row.path, row.kind, row.skillId, row.hash, row.mode, txId, rev)
      db.prepare('INSERT INTO tx_op(tx_id, seq, op, path, before_hash, after_hash, before_mode, after_mode) VALUES(?,?,?,?,?,?,?,?)').run(txId, n + 1, 'write', row.path, null, row.hash, null, row.mode)
    })
  })
  for (const chunk of chunks(plan.contents.map((c) => c.hash).filter((h) => !written.has(h)), 400)) tx(db, 'A', at, id, () => { for (const h of chunk) put(h) })
}

function writeRuns(db: Db, plan: MigrationPlan, at: number, id: string): void {
  for (const chunk of chunks(plan.runs, 100)) tx(db, 'B', at, id, () => {
    for (const r of chunk) db.prepare('INSERT INTO run(run_id, kind, key, owner_instance, owner_pid, status, lease_expires_at, stage_dir, result_json, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(r.runId, r.kind, r.key, r.ownerInstance, r.ownerPid, r.status, r.leaseExpiresAt, r.stageDir, r.result === null ? null : JSON.stringify(r.result), r.createdAt, r.updatedAt)
  })
}

function writeArtifacts(db: Db, plan: MigrationPlan, at: number, id: string): void {
  const byHash = new Map(plan.contents.map((c) => [c.hash, c]))
  for (const chunk of chunks(plan.artifacts, 100)) tx(db, 'B', at, id, () => {
    for (const a of chunk) {
      const c = byHash.get(a.hash)
      if (c === undefined) throw new EvolutionError('CONTENT_MISSING', { hash: a.hash })
      verifyContent(c); insertContentInTx(db, c.hash, c.kind, c.text, c.bytes, c.size, a.createdAt)
      db.prepare('INSERT INTO artifact(id, kind, content_hash, created_at, meta_json) VALUES(?,?,?,?,?)').run(a.id, a.kind, a.hash, a.createdAt, JSON.stringify(a.meta))
    }
  })
}

function writeProposals(db: Db, plan: MigrationPlan, at: number, id: string): void {
  for (const chunk of chunks(plan.proposals, 100)) tx(db, 'B', at, id, () => {
    for (const raw of chunk) {
      const p = makeProposal({ proposalId: raw.proposalId, kind: raw.kind, planJson: raw.planJson, applicable: raw.applicable, reportArtifactId: raw.reportArtifactId, status: raw.status, createdAt: raw.createdAt, reason: raw.reason })
      db.prepare('INSERT INTO proposal(proposal_id, kind, plan_json, base_rev, applicable, report_artifact_id, run_id, status, created_by_type, created_by_id, created_at, decided_by_type, decided_by_id, decided_at, applied_tx, reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(p.proposalId, p.kind, p.planJson, 0, p.applicable ? 1 : 0, p.reportArtifactId, null, p.status, 'migration', 'migration', p.createdAt, null, null, null, null, p.reason)
    }
  })
}

function writeUsage(db: Db, plan: MigrationPlan, at: number, id: string): void {
  for (const chunk of chunks(plan.usages, 100)) tx(db, 'B', at, id, (txId, rev) => {
    for (const u of chunk) db.prepare('INSERT INTO usage(key, window, count, meta_json, updated_tx, updated_rev) VALUES(?,?,?,?,?,?) ON CONFLICT(key, window) DO UPDATE SET count=excluded.count, meta_json=excluded.meta_json, updated_tx=excluded.updated_tx, updated_rev=excluded.updated_rev').run(u.key, u.window, u.count, JSON.stringify(u.meta ?? null), txId, rev)
  })
}

function assignSeqs(plan: MigrationPlan): number[] {
  const pref: number[] = [], rest: number[] = []
  plan.events.forEach((e, i) => { if (typeof e.preferredSeq === 'number' && Number.isInteger(e.preferredSeq) && e.preferredSeq > 0) pref.push(i); else rest.push(i) })
  const seqs = new Array<number>(plan.events.length).fill(0), used = new Set<number>()
  let last = 0
  for (const i of [...pref, ...rest]) {
    const want = plan.events[i]!.preferredSeq
    seqs[i] = typeof want === 'number' && want > last && !used.has(want) ? want : last + 1
    used.add(seqs[i]!); last = Math.max(last, seqs[i]!)
  }
  return seqs
}

function writeEvents(db: Db, plan: MigrationPlan, at: number, id: string): number {
  const seqs = assignSeqs(plan), order = plan.events.map((_, i) => i).sort((a, c) => seqs[a]! - seqs[c]!)
  for (const chunk of chunks(order, 250)) tx(db, 'B', at, id, (txId) => {
    for (const idx of chunk) { const e = plan.events[idx]!; db.prepare('INSERT INTO event(seq, tx_id, type, actor_type, actor_id, at, payload_json) VALUES(?,?,?,?,?,?,?)').run(seqs[idx]!, txId, e.type, 'migration', 'migration', e.at, JSON.stringify(e.payload)) }
  })
  return order.length
}

function writeMetas(db: Db, metas: PlanMeta[], at: number, id: string): void {
  for (const chunk of chunks(metas, 100)) tx(db, 'B', at, id, () => { for (const m of chunk) db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(m.key, m.value) })
}

/** Write a fresh staging DB for `plan`; ends `migration.state='ready'`, checkpointed (no non-empty WAL). */
export function writeStaging(stagingDb: string, plan: MigrationPlan, extra: StagingExtra, now: () => number): StagingInfo {
  for (const suffix of ['', '-wal', '-shm']) removePath(`${stagingDb}${suffix}`)
  const home = openHomeDb(stagingDb), db = home.db, at = now(), id = String(plan.source.migrationId ?? '')
  if (id === '') throw new EvolutionError('PLAN_INVALID', { reason: 'plan-missing-migration-id' })
  try {
    writePaths(db, plan, at, id); writeRuns(db, plan, at, id); writeArtifacts(db, plan, at, id); writeProposals(db, plan, at, id); writeUsage(db, plan, at, id)
    const events = writeEvents(db, plan, at, id)
    const pre = plan.metas.filter((m) => !['migration.state', 'migration.info', 'migration.id', 'migration.source_fingerprint'].includes(m.key))
    writeMetas(db, pre, at, id)
    const pathsDigest = sha256Hex((db.prepare('SELECT path, kind, skill_id, content_hash, mode FROM path WHERE deleted=0 ORDER BY path').all() as Array<Record<string, unknown>>).map((r) => `${String(r.path)}|${String(r.kind)}|${String(r.skill_id ?? '')}|${String(r.content_hash)}|${String(r.mode)}`).join('\n'))
    const info = { migrationId: id, tool: 'dsh-evolution-migrate', toolVersion: '0.70.1', startedAt: extra.startedAt, writtenAt: new Date(at).toISOString(), sourceFingerprint: plan.source.sourceFingerprint ?? '', generation: plan.source.generation ?? '', source: plan.source, backup: extra.backupDir === null ? null : { dir: extra.backupDir }, reportFile: extra.reportFile, legacyRoot: extra.legacyRoot, pathsDigest, counts: { paths: plan.paths.length, content: plan.contents.length, events, artifacts: plan.artifacts.length, proposals: plan.proposals.length, runs: plan.runs.length, usage: plan.usages.length } }
    writeMetas(db, [{ key: 'migration.id', value: id }, { key: 'migration.source_fingerprint', value: String(plan.source.sourceFingerprint ?? '') }, { key: 'migration.info', value: JSON.stringify(info) }, { key: 'migration.state', value: 'ready' }], at, id)
    const qc = quickCheck(db), fk = foreignKeyCheck(db), revision = new HomeReader(db).revision()
    const n = (sql: string): number => Number((db.prepare(sql).get() as Record<string, unknown> | undefined)?.n ?? 0)
    const counts = { tx: n('SELECT COUNT(*) AS n FROM tx'), txOp: n('SELECT COUNT(*) AS n FROM tx_op'), content: n('SELECT COUNT(*) AS n FROM content'), path: n('SELECT COUNT(*) AS n FROM path'), event: n('SELECT COUNT(*) AS n FROM event'), artifact: n('SELECT COUNT(*) AS n FROM artifact'), proposal: n('SELECT COUNT(*) AS n FROM proposal'), run: n('SELECT COUNT(*) AS n FROM run'), usage: n('SELECT COUNT(*) AS n FROM usage'), meta: n('SELECT COUNT(*) AS n FROM meta'), dirty: n('SELECT COUNT(*) AS n FROM dirty') }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    home.close()
    for (const suffix of ['-wal', '-shm']) { const p = `${stagingDb}${suffix}`; if (statKind(p) === 'file') { try { if (readFileSync(p).byteLength === 0) removePath(p) } catch { /* ignore */ } } }
    return { stagingDb, migrationId: id, state: 'ready', rev: revision, quickCheck: qc.ok, foreignKey: fk, counts }
  } catch (e) { try { home.close() } catch { /* ignore */ } throw e }
}
