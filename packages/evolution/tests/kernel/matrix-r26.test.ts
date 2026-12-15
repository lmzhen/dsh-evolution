/**
 * R26 remaining matrix (32 §⑨ / task-40): every rt.fault point, GC run/artifact/tombstone/tx/content,
 * backup→restore→rebuild, schema CHECK/FK negatives, R12 undo --run. The open/ACTIVATE boot matrix is
 * in tests/platform/matrix-r26.test.ts. Only OS temp dirs; no real home; no network; source untouched.
 *
 * Schema gaps found while writing the CHECK/FK matrix (reported to Lead; NOT asserted as passing):
 *  - rowid TEXT PRIMARY KEY lacks NOT NULL: content.hash/meta.key/tx.tx_id/path.path/artifact.id/
 *    proposal.proposal_id/dirty.path accept NULL; `CHECK (length(hash)=64)` passes for NULL hash;
 *    meta.key allows multiple NULL rows.
 *  - content.hash checks length only (64 non-hex chars accepted); content.kind/artifact.kind/run.kind/
 *    tx.kind/proposal.kind are open sets; tx.rev/base_rev/usage.count/run.owner_pid have no sign CHECK.
 */
import assert from 'node:assert/strict'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { HistoryService } from '../../src/domain/history.ts'
import { foreignKeyCheck, openHomeDb, quickCheck } from '../../src/kernel/db.ts'
import { HomeKernel } from '../../src/kernel/home.ts'
import { createInMemoryLockPort } from '../../src/kernel/lock.ts'
import { validatePlanShape, type ContentOp, type TxPlan } from '../../src/kernel/plan.ts'
import { APPLICATION_ID, SCHEMA_VERSION } from '../../src/kernel/schema.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { resolveHomePaths, type HomePaths, type PathKind } from '../../src/shared/paths.ts'

const DAY = 24 * 60 * 60 * 1000
const T0 = 1_700_000_000_000
const ROOT = join(tmpdir(), 'evolution-r26-matrix')
const actor = { type: 'user', id: 'u1' } as const
const SKILL_PATH = 'skills/demo/SKILL.md'

function tempDir(prefix: string): string {
  mkdirSync(ROOT, { recursive: true })
  return mkdtempSync(join(ROOT, `${prefix}-`))
}
function cleanup(dir: string): void {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 }) } catch { /* best effort on Windows handles */ }
}
function freshPaths(prefix: string): { dir: string; paths: HomePaths } {
  const dir = tempDir(prefix)
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  return { dir, paths: resolveHomePaths({ dshHome }) }
}

type FaultFn = (point: string, info?: Record<string, unknown>) => void

function newKernel(paths: HomePaths, opts: { clock?: { value: number }; fault?: FaultFn } = {}): HomeKernel {
  const clock = opts.clock ?? { value: T0 }
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => clock.value, ...(opts.fault ? { fault: opts.fault } : {}) })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  return home
}

interface Fixture { dir: string; paths: HomePaths; clock: { value: number }; home: HomeKernel; setNow: (n: number) => void }

async function makeHome(prefix: string, opts: { fault?: FaultFn } = {}): Promise<Fixture> {
  const { dir, paths } = freshPaths(prefix)
  const clock = { value: T0 }
  const home = newKernel(paths, { clock, ...(opts.fault ? { fault: opts.fault } : {}) })
  await home.open()
  return { dir, paths, clock, home, setNow: (n) => { clock.value = n } }
}

function writeOp(path: string, pathKind: PathKind, text: string, before: string | null): ContentOp {
  return { op: 'write', path, pathKind, content: { hash: sha256Hex(text), kind: pathKind, text }, expectedBefore: before }
}
function deleteOp(path: string, pathKind: PathKind, before: string): ContentOp {
  return { op: 'delete', path, pathKind, expectedBefore: before }
}
function plan(ops: ContentOp[], extra: Partial<TxPlan> = {}): TxPlan {
  return validatePlanShape({ kind: 'test', actor, title: 'matrix', rationale: 'r26 matrix', baseRevision: 0, inputs: [], ops, events: [], preview: { files: [] }, policy: { requiresApproval: false }, ...extra })
}
function writePlan(text: string, before: string | null, extra: Partial<TxPlan> = {}): TxPlan {
  return plan([writeOp(SKILL_PATH, 'skill', text, before)], extra)
}
function fileOf(paths: HomePaths, logical: string): string {
  return join(paths.skillsRoot, ...logical.replace(/^skills\//, '').split('/'))
}
function rawFk(paths: HomePaths): string[] {
  const raw = new DatabaseSync(paths.dbFile)
  try { return foreignKeyCheck(raw) } finally { raw.close() }
}
async function flush(): Promise<void> {
  await new Promise<void>((r) => setImmediate(r))
}
/** Fault callback that throws exactly once at `target`, recording every point it sees. */
function faultAt(target: string, hits: string[]): FaultFn {
  let fired = false
  return (point) => {
    hits.push(point)
    if (point === target && !fired) {
      fired = true
      throw new Error(`fault:${point}`)
    }
  }
}

const tightGc = {
  skillVersionKeep: 1, txOpRetentionDays: 10, eventRetentionDays: 10, artifactRetentionDays: 10, contentGraceDays: 1,
  proposalRetentionDays: 10, runRetentionDays: 10, txRetentionDays: 10, tombstoneRetentionDays: 1,
  archiveRetention: 'report' as const,
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2. every rt.fault point (grep: only 4 exist — engine.ts materialize.after-row, finalize.before-commit,
//    apply.before-commit, apply.after-commit; there are no sync.*/run.*/gc.*/backup.*/heal.* points)
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('R26-2a fault inventory: every rt.fault call site in src is a covered literal point (4 total)', () => {
  const srcRoot = resolve(fileURLToPath(new URL('../../src', import.meta.url)))
  const walk = (dir: string): string[] => {
    const out: string[] = []
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name)
      if (ent.isDirectory()) out.push(...walk(full))
      else if (ent.name.endsWith('.ts')) out.push(full)
    }
    return out
  }
  const points: string[] = []
  let dynamic = 0
  for (const file of walk(srcRoot)) {
    const src = readFileSync(file, 'utf8')
    const calls = src.match(/\bfault\?\.\(/g)?.length ?? 0
    const literals = [...src.matchAll(/\bfault\?\.\(\s*'([^']+)'/g)]
    points.push(...literals.map((m) => m[1]!))
    dynamic += calls - literals.length
  }
  assert.equal(dynamic, 0, 'all rt.fault call sites must use literal point names')
  assert.deepEqual([...new Set(points)].sort(), ['apply.after-commit', 'apply.before-commit', 'finalize.before-commit', 'materialize.after-row'])
})

test('R26-2b fault: apply.before-commit rolls back A tx (no tx/content/path/dirty/event/disk/notify); retry succeeds', async () => {
  const hits: string[] = []
  const f = await makeHome('fault-before', { fault: faultAt('apply.before-commit', hits) })
  const notes: Array<{ rev: number; txId: string; class: 'A' | 'B'; kind: string }> = []
  const off = f.home.subscribe((e) => notes.push(e))
  try {
    const rev0 = f.home.revision()
    await assert.rejects(() => f.home.apply(writePlan('v1', null)), /fault:apply\.before-commit/)
    await flush()
    assert.ok(hits.includes('apply.before-commit'))
    assert.deepEqual(notes, [])
    assert.equal(f.home.revision(), rev0)
    assert.equal(f.home.read((r) => r.quickStats()).dirty, 0)
    assert.equal(f.home.read((r) => r.getPath(SKILL_PATH)), null)
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('v1'))), null)
    assert.equal(f.home.read((r) => r.listTx({ limit: 100 })).length, 0)
    assert.equal(f.home.read((r) => r.listEvents()).length, 0)
    assert.equal(existsSync(fileOf(f.paths, SKILL_PATH)), false)
    // retry: the fault is armed once; the same plan now commits normally (A rev + finalize B rev).
    const r = await f.home.apply(writePlan('v1', null))
    assert.equal(r.materialized, 'done')
    assert.equal(r.contentRev, rev0 + 1)
    assert.equal(r.rev, rev0 + 2)
    assert.ok(r.finalizeTxId)
    await flush()
    assert.deepEqual(notes.map((n) => [n.rev, n.class, n.kind]), [[rev0 + 1, 'A', 'test'], [rev0 + 2, 'B', 'materialize.finalize']])
    assert.equal(readFileSync(fileOf(f.paths, SKILL_PATH), 'utf8'), 'v1')
    const row = f.home.read((r) => r.getPath(SKILL_PATH))!
    assert.equal(row.contentHash, sha256Hex('v1'))
    assert.equal(row.materializedHash, row.contentHash)
    assert.equal(f.home.read((r) => r.quickStats()).dirty, 0)
  } finally {
    off()
    await f.home.close()
    cleanup(f.dir)
  }
})

test('R26-2c fault: apply.after-commit keeps committed A tx + dirty + no disk/notify A only; reopen heals once', async () => {
  const hits: string[] = []
  const f = await makeHome('fault-after', { fault: faultAt('apply.after-commit', hits) })
  const notes: Array<{ rev: number; txId: string; class: 'A' | 'B'; kind: string }> = []
  const off = f.home.subscribe((e) => notes.push(e))
  const durable = sha256Hex('durable')
  try {
    const rev0 = f.home.revision()
    await assert.rejects(() => f.home.apply(writePlan('durable', null)), /fault:apply\.after-commit/)
    await flush()
    assert.ok(hits.includes('apply.after-commit'))
    assert.deepEqual(notes.map((n) => [n.rev, n.class, n.kind]), [[rev0 + 1, 'A', 'test']])
    assert.equal(f.home.revision(), rev0 + 1)
    const row = f.home.read((r) => r.getPath(SKILL_PATH))!
    assert.equal(row.contentHash, durable)
    assert.equal(row.materializedHash, null)
    assert.equal(row.diskSize, null)
    assert.equal(f.home.read((r) => r.quickStats()).dirty, 1)
    assert.equal(f.home.read((r) => r.listTx({ limit: 100 })).length, 1) // A only: finalize never ran
    assert.equal(f.home.read((r) => r.listTx({ limit: 100 }))[0]!.class, 'A')
    assert.equal(existsSync(fileOf(f.paths, SKILL_PATH)), false)
    off()
    await f.home.close()
    // Reopen heals the dirty row in one materialize.heal B tx; the A tx is not re-run.
    const home2 = newKernel(f.paths, { clock: f.clock })
    await home2.open()
    try {
      assert.equal(home2.read((r) => r.quickStats()).dirty, 0)
      assert.equal(home2.revision(), rev0 + 2)
      const target = fileOf(f.paths, SKILL_PATH)
      const healed = home2.read((r) => r.getPath(SKILL_PATH))!
      assert.equal(healed.materializedHash, durable)
      assert.equal(readFileSync(target, 'utf8'), 'durable')
      const st = statSync(target)
      assert.equal(healed.diskSize, st.size)
      assert.ok(healed.diskMtimeMs !== null && Math.abs(healed.diskMtimeMs - st.mtimeMs) <= 2)
      const txs = home2.read((r) => r.listTx({ limit: 100 }))
      assert.deepEqual(txs.map((t) => [t.class, t.kind]), [['B', 'materialize.heal'], ['A', 'test']])
      assert.deepEqual(txs[0]!.result, { resolved: 1, conflicts: [], failed: [] })
      assert.equal(home2.read((r) => r.listTx({ class: 'A' })).length, 1)
      await home2.apply(writePlan('next', durable))
      assert.equal(readFileSync(target, 'utf8'), 'next')
    } finally {
      await home2.close()
    }
  } finally {
    off()
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

test('R26-2d fault: materialize.after-row throws after disk write before finalize B tx; same-session heal completes', async () => {
  const hits: string[] = []
  const f = await makeHome('fault-mat', { fault: faultAt('materialize.after-row', hits) })
  const notes: Array<{ rev: number; txId: string; class: 'A' | 'B'; kind: string }> = []
  const off = f.home.subscribe((e) => notes.push(e))
  const target = fileOf(f.paths, SKILL_PATH)
  try {
    const rev0 = f.home.revision()
    await assert.rejects(() => f.home.apply(writePlan('v1', null)), /fault:materialize\.after-row/)
    await flush()
    assert.ok(hits.includes('materialize.after-row'))
    assert.deepEqual(notes.map((n) => [n.rev, n.class, n.kind]), [[rev0 + 1, 'A', 'test']])
    // A tx committed; the disk row was materialized; finalize B never ran (dirty kept, stat NULL).
    assert.equal(f.home.revision(), rev0 + 1)
    const row = f.home.read((r) => r.getPath(SKILL_PATH))!
    assert.equal(row.contentHash, sha256Hex('v1'))
    assert.equal(row.materializedHash, null)
    assert.equal(row.diskSize, null)
    assert.equal(f.home.read((r) => r.quickStats()).dirty, 1)
    assert.equal(f.home.read((r) => r.listTx({ limit: 100 })).length, 1)
    assert.equal(readFileSync(target, 'utf8'), 'v1')
    // heal sees disk == after -> success in a B materialize.heal tx; no A re-run, no conflict.
    const healed = await f.home.heal()
    assert.equal(healed.resolved, 1)
    assert.deepEqual(healed.conflicts, [])
    assert.deepEqual(healed.failed, [])
    assert.deepEqual(healed.pendingPaths, [])
    assert.equal(healed.rev, rev0 + 2)
    await flush()
    assert.deepEqual(notes.map((n) => [n.rev, n.class, n.kind]), [[rev0 + 1, 'A', 'test'], [rev0 + 2, 'B', 'materialize.heal']])
    const after = f.home.read((r) => r.getPath(SKILL_PATH))!
    assert.equal(after.materializedHash, sha256Hex('v1'))
    assert.equal(after.diskSize, statSync(target).size)
    assert.equal(f.home.read((r) => r.quickStats()).dirty, 0)
    const txs = f.home.read((r) => r.listTx({ limit: 100 }))
    assert.deepEqual(txs.map((t) => [t.class, t.kind]), [['B', 'materialize.heal'], ['A', 'test']])
    assert.equal(readFileSync(target, 'utf8'), 'v1')
    await f.home.apply(writePlan('v2', sha256Hex('v1')))
    assert.equal(readFileSync(target, 'utf8'), 'v2')
  } finally {
    off()
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

test('R26-2e fault: finalize.before-commit rolls back finalize B -> partial receipt + MATERIALIZE_PENDING; dirty kept; reopen heals', async () => {
  const hits: string[] = []
  const f = await makeHome('fault-finalize', { fault: faultAt('finalize.before-commit', hits) })
  const notes: Array<{ rev: number; txId: string; class: 'A' | 'B'; kind: string }> = []
  const off = f.home.subscribe((e) => notes.push(e))
  const target = fileOf(f.paths, SKILL_PATH)
  try {
    const rev0 = f.home.revision()
    const r = await f.home.apply(writePlan('v1', null))
    assert.equal(r.materialized, 'partial')
    assert.equal(r.warnings.length, 1)
    assert.equal(r.warnings[0]!.code, 'MATERIALIZE_PENDING')
    assert.deepEqual(r.warnings[0]!.params, { reason: 'finalize-failed', txId: r.txId })
    assert.equal(r.finalizeTxId, undefined)
    assert.equal(r.rev, rev0 + 1)
    await flush()
    assert.ok(hits.includes('finalize.before-commit'))
    assert.deepEqual(notes.map((n) => [n.rev, n.class, n.kind]), [[rev0 + 1, 'A', 'test']])
    // Rolled back: no finalize tx, dirty kept, path stat NULL, but disk was already written before the B tx.
    const txs = f.home.read((rd) => rd.listTx({ limit: 100 }))
    assert.equal(txs.length, 1)
    assert.equal(txs[0]!.txId, r.txId)
    assert.equal(f.home.revision(), rev0 + 1)
    const row = f.home.read((rd) => rd.getPath(SKILL_PATH))!
    assert.equal(row.contentHash, sha256Hex('v1'))
    assert.equal(row.materializedHash, null)
    assert.equal(row.diskSize, null)
    assert.equal(f.home.read((rd) => rd.quickStats()).dirty, 1)
    assert.equal(readFileSync(target, 'utf8'), 'v1')
    assert.equal(f.home.read((rd) => rd.listEvents()).length, 0)
    off()
    await f.home.close()
    // Reopen runs heal (no fault in the new kernel); A tx not re-run.
    const home2 = newKernel(f.paths, { clock: f.clock })
    await home2.open()
    try {
      assert.equal(home2.read((rd) => rd.quickStats()).dirty, 0)
      assert.equal(home2.revision(), rev0 + 2)
      const healed = home2.read((rd) => rd.getPath(SKILL_PATH))!
      assert.equal(healed.materializedHash, sha256Hex('v1'))
      assert.equal(healed.diskSize, statSync(target).size)
      const after = home2.read((rd) => rd.listTx({ limit: 100 }))
      assert.deepEqual(after.map((t) => [t.class, t.kind]), [['B', 'materialize.heal'], ['A', 'test']])
      assert.equal(after[0]!.result?.resolved, 1)
      assert.equal(home2.read((rd) => rd.listTx({ class: 'A' })).length, 1)
      assert.equal(readFileSync(target, 'utf8'), 'v1')
    } finally {
      await home2.close()
    }
  } finally {
    off()
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3. GC: artifacts, events, pending proposals, runs, tombstones, tx, content
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('R26-3a gc: artifact kept by retained event or pending proposal; run kept by pending proposal; old terminal run/artifact with expired event deleted', async () => {
  const f = await makeHome('gc-artifacts')
  try {
    await f.home.state({ kind: 'artifact.put', actor, artifacts: [
      { id: 'art_event', kind: 'report', content: { text: 'event report' } },
      { id: 'art_prop', kind: 'report', content: { text: 'prop report' } },
      { id: 'art_expired', kind: 'report', content: { text: 'expired report' } },
    ] })
    const owner = { instanceId: f.home.instanceId, pid: process.pid }
    const r1 = await f.home.run.claim({ kind: 'maintain', key: 'r1', owner, ttlMs: 60_000 })
    assert.equal(r1.claimed, true)
    // Pending proposal P1 references run r1 (plan.meta.runId) and, after the raw fixture below, artifact art_prop.
    const p1 = await f.home.propose(plan([writeOp(SKILL_PATH, 'skill', 'v2', null)], { meta: { runId: r1.runId } }))
    await f.home.run.finish(r1.runId!, owner, 'succeeded', { txId: 'x' })
    // Terminal run r2 without a pending proposal; running run r3 (never GC'd).
    const r2 = await f.home.run.claim({ kind: 'maintain', key: 'r2', owner, ttlMs: 60_000 })
    await f.home.run.finish(r2.runId!, owner, 'succeeded')
    const r3 = await f.home.run.claim({ kind: 'maintain', key: 'r3', owner, ttlMs: 60_000 })
    // Old terminal proposal P2 (rejected) is deleted by GC.
    const p2 = await f.home.propose(plan([writeOp(SKILL_PATH, 'skill', 'v3', null)]))
    await f.home.decide(p2.proposalId, 'reject', actor)
    await f.home.close()
    // No public kernel API sets proposal.report_artifact_id (owner-gap rows come from G2 migration per 22 §9);
    // seed the link on the closed DB, mirroring the schema-valid pending/report_artifact_id shape.
    const raw = new DatabaseSync(f.paths.dbFile)
    raw.prepare('UPDATE proposal SET report_artifact_id=? WHERE proposal_id=?').run('art_prop', p1.proposalId)
    assert.equal((raw.prepare('SELECT report_artifact_id AS a FROM proposal WHERE proposal_id=?').get(p1.proposalId) as { a?: string }).a, 'art_prop')
    raw.close()
    // T1 = T0+5d: retained event references the old art_event; artifact retention is max(10, event+1)=11d.
    f.setNow(T0 + 5 * DAY)
    const home = newKernel(f.paths, { clock: f.clock })
    await home.open()
    try {
      await home.state({ kind: 'report.put', actor, events: [{ type: 'maintenance.report', payload: { artifactId: 'art_event' } }] })
      // GC1 at T0+12d: cutoffs artifact T0+1d, event T0+2d, run T0+2d, proposal T0+2d, content T0+11d, tx T0+2d.
      f.setNow(T0 + 12 * DAY)
      const gc1 = await home.gc(tightGc)
      assert.equal(gc1.deletedArtifacts, 1) // art_expired
      assert.equal(gc1.deletedRuns, 1) // r2 only
      assert.equal(gc1.deletedProposals, 1) // p2 only
      assert.equal(gc1.deletedContent, 1) // content of art_expired
      // artifact protected by a retained event (its own artifact window already expired) and by the pending proposal.
      assert.ok(home.read((r) => r.getArtifact('art_event')))
      assert.ok(home.read((r) => r.getArtifact('art_prop')))
      assert.equal(home.read((r) => r.getArtifact('art_expired')), null)
      assert.equal(home.read((r) => r.getContent(sha256Hex('event report'))) !== null, true)
      assert.equal(home.read((r) => r.getContent(sha256Hex('expired report'))), null)
      const events1 = home.read((r) => r.listEvents({ types: ['maintenance.report'] }))
      assert.equal(events1.length, 1)
      assert.equal((events1[0]!.payload as Record<string, unknown>).artifactId, 'art_event')
      // run r1 kept by pending P1; terminal r2 deleted; running r3 never deleted.
      assert.equal(home.read((r) => r.getRun(r1.runId!))?.status, 'succeeded')
      assert.equal(home.read((r) => r.getRun(r2.runId!)), null)
      assert.equal(home.read((r) => r.getRun(r3.runId!))?.status, 'running')
      const p1v = home.read((r) => r.getProposal(p1.proposalId))!
      assert.equal(p1v.status, 'pending')
      assert.equal(p1v.runId, r1.runId)
      assert.equal(p1v.reportArtifactId, 'art_prop')
      assert.equal(home.read((r) => r.getProposal(p2.proposalId)), null)
      // GC2 at T0+20d: event at T0+5d is now past the 10d event window -> art_event loses its event reference
      // and is deleted; art_prop stays protected by pending P1; r1 stays protected by pending P1.
      f.setNow(T0 + 20 * DAY)
      const gc2 = await home.gc(tightGc)
      assert.equal(gc2.deletedEvents, 1)
      assert.equal(gc2.deletedArtifacts, 1)
      assert.equal(gc2.deletedContent, 1)
      assert.equal(home.read((r) => r.getArtifact('art_event')), null)
      assert.equal(home.read((r) => r.getContent(sha256Hex('event report'))), null)
      assert.ok(home.read((r) => r.getArtifact('art_prop')))
      assert.equal(home.read((r) => r.getContent(sha256Hex('prop report'))) !== null, true)
      assert.deepEqual(home.read((r) => r.listEvents({ types: ['maintenance.report'] })), [])
      assert.equal(home.read((r) => r.getRun(r1.runId!))?.status, 'succeeded')
      assert.equal(home.read((r) => r.getRun(r3.runId!))?.status, 'running')
      assert.equal(home.read((r) => r.getProposal(p1.proposalId))?.status, 'pending')
      assert.equal(home.read((r) => r.getProposal(p2.proposalId)), null)
      assert.deepEqual(rawFk(f.paths), [])
      await home.close()
      const reopened = newKernel(f.paths, { clock: f.clock })
      await reopened.open()
      try {
        assert.equal(reopened.revision(), gc2.rev)
        assert.deepEqual(reopened.read((r) => r.listArtifacts().map((a) => a.id)), ['art_prop'])
      } finally {
        await reopened.close()
      }
    } finally {
      await home.close().catch(() => {})
    }
  } finally {
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

test('R26-3b gc: artifact window is widened to eventRetentionDays+1 (max(artifactDays, eventDays+1)); no events needed', async () => {
  const f = await makeHome('gc-artifact-window')
  try {
    await f.home.state({ kind: 'artifact.put', actor, artifacts: [{ id: 'art_old', kind: 'report', content: { text: 'old-report' } }] })
    f.setNow(T0 + 15 * DAY)
    await f.home.state({ kind: 'artifact.put', actor, artifacts: [{ id: 'art_new', kind: 'report', content: { text: 'new-report' } }] })
    // eventRetentionDays=30, artifactRetentionDays=1 -> artifactDays = max(1, 31) = 31.
    const policy = { ...tightGc, txOpRetentionDays: 1, eventRetentionDays: 30, artifactRetentionDays: 1, runRetentionDays: 1, txRetentionDays: 1, proposalRetentionDays: 1, tombstoneRetentionDays: 1 }
    // At T0+20d a plain 1-day artifact window would have expired art_old (cutoff T0+19d); the extended cutoff T0-11d keeps both.
    f.setNow(T0 + 20 * DAY)
    const gc1 = await f.home.gc(policy)
    assert.equal(gc1.deletedArtifacts, 0)
    assert.ok(f.home.read((r) => r.getArtifact('art_old')))
    assert.ok(f.home.read((r) => r.getArtifact('art_new')))
    // At T0+40d artifactCutoff=T0+9d: art_old (T0) expires; art_new (T0+15d) remains; art_old content has no other ref.
    f.setNow(T0 + 40 * DAY)
    const gc2 = await f.home.gc(policy)
    assert.equal(gc2.deletedArtifacts, 1)
    assert.equal(gc2.deletedContent, 1)
    assert.equal(f.home.read((r) => r.getArtifact('art_old')), null)
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('old-report'))), null)
    assert.ok(f.home.read((r) => r.getArtifact('art_new')))
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('new-report'))) !== null, true)
  } finally {
    await f.home.close()
    cleanup(f.dir)
  }
})

test('R26-3c gc: tombstone kept while a tx_op references it, old unreferenced tombstone deleted; tx kept by undo_of, empty old tx deleted; content refs', async () => {
  const f = await makeHome('gc-tomb-tx')
  const history = new HistoryService(f.home)
  try {
    // keep: skill tombstone whose delete tx_op survives skillVersionKeep=1 (unit 2 of 2 kept).
    const tK1 = await f.home.apply(plan([writeOp('skills/keep/SKILL.md', 'skill', 'k1', null)]))
    const tKD = await f.home.apply(plan([deleteOp('skills/keep/SKILL.md', 'skill', sha256Hex('k1'))]))
    // gone: marker tombstone; marker ops are non-skill -> pruned by txOpRetentionDays=10.
    const tM1 = await f.home.apply(plan([writeOp('markers/gone/.pinned', 'marker', '1', null)]))
    const tMD = await f.home.apply(plan([deleteOp('markers/gone/.pinned', 'marker', sha256Hex('1'))]))
    // chain: run root tx T1 (support) + newer body write + undo U; keep=1 prunes T1's tx_op but U.undo_of keeps T1.
    const owner = { instanceId: f.home.instanceId, pid: process.pid }
    const run = await f.home.run.claim({ kind: 'maintain', key: 'r', owner, ttlMs: 60_000 })
    const tRoot = await f.home.apply(plan([writeOp('skills/chain/references/r.md', 'support', 'r1', null)]), { runId: run.runId })
    const tBody = await f.home.apply(plan([writeOp('skills/chain/SKILL.md', 'skill', 'c1', null)]))
    const up = history.buildUndoPlan({ txId: tRoot.txId, actor })
    assert.equal(up.kind, 'plan')
    const u = await f.home.apply(up.plan!)
    await f.home.run.finish(run.runId!, owner, 'succeeded', { txId: tRoot.txId })
    // Explicit empty old B tx (no event/tx_op/dirty) and a B tx whose event ages out.
    const stEmpty = await f.home.state({ kind: 'meta.set', actor, meta: [{ key: 'review_state:x', value: '1' }] })
    const stEv = await f.home.state({
      kind: 'report.put', actor, meta: [{ key: 'review_state:y', value: '1' }],
      events: [{ type: 'maintenance.report', payload: { note: 'x' } }],
    })
    assert.equal(f.home.read((r) => r.getTx(u.txId))?.undoOf, tRoot.txId)
    f.setNow(T0 + 100 * DAY)
    const gc = await f.home.gc(tightGc)
    // keep: 2 units -> 1 pruned; chain: 3 units -> 2 pruned; marker ops: 2 non-skill old -> 5 tx_op deleted total.
    assert.equal(gc.prunedSkillUnits, 3)
    assert.equal(gc.deletedTxOp, 5)
    assert.equal(gc.deletedEvents, 4) // run.started, run.finished, skill.changed(undo), maintenance.report
    assert.equal(gc.deletedTombstones, 1) // markers/gone/.pinned only
    assert.equal(gc.deletedRuns, 1) // terminal run r
    assert.equal(gc.deletedContent, 1) // marker content '1' only
    assert.equal(gc.deletedTx, 15)
    // Tombstone with retained tx_op stays; its content is kept through tx_op.before_hash.
    const keep = f.home.read((r) => r.getPath('skills/keep/SKILL.md'))!
    assert.equal(keep.deleted, true)
    assert.equal(keep.contentHash, null)
    assert.equal(keep.updatedTx, tKD.txId)
    assert.equal(f.home.read((r) => r.listTxOps(tKD.txId)).length, 1)
    assert.equal(f.home.read((r) => r.listTxOps(tK1.txId)).length, 0)
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('k1'))) !== null, true)
    // Old unreferenced tombstone (and its empty ops/txs) is gone.
    assert.equal(f.home.read((r) => r.getPath('markers/gone/.pinned')), null)
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('1'))), null)
    // Root run tx has no tx_op/event/run left, kept only by u.undo_of; the run row itself was GC'd (tx.run_id SET NULL).
    const root = f.home.read((r) => r.getTx(tRoot.txId))
    assert.ok(root)
    assert.equal(root.runId, null)
    assert.equal(f.home.read((r) => r.listTxOps(tRoot.txId)).length, 0)
    assert.equal(f.home.read((r) => r.getRun(run.runId!)), null)
    const undo = f.home.read((r) => r.getTx(u.txId))
    assert.equal(undo?.undoOf, tRoot.txId)
    assert.equal(f.home.read((r) => r.listTxOps(u.txId)).length, 1)
    // Empty old B txs (incl. stEmpty/stEv) are deleted; op/undo_of-bearing txs and the gc B tx survive.
    assert.deepEqual([tK1.txId, tM1.txId, tMD.txId, tBody.txId, stEmpty.txId, stEv.txId].map((id) => f.home.read((r) => r.getTx(id))), [null, null, null, null, null, null])
    assert.deepEqual(f.home.read((r) => r.listEvents()), [])
    assert.equal(f.home.read((r) => r.getTx(gc.txId))?.class, 'B')
    // Live body path keeps its content although the old tx_op was pruned.
    assert.equal(f.home.read((r) => r.getPath('skills/chain/SKILL.md'))?.contentHash, sha256Hex('c1'))
    assert.deepEqual(rawFk(f.paths), [])
    // Post-GC writes still work; read/open stay clean.
    await f.home.apply(plan([writeOp('skills/after/SKILL.md', 'skill', 'ok', null)]))
    assert.equal(readFileSync(fileOf(f.paths, 'skills/after/SKILL.md'), 'utf8'), 'ok')
    await f.home.close()
    const reopened = newKernel(f.paths, { clock: f.clock })
    await reopened.open()
    try {
      assert.equal(reopened.read((r) => r.getPath('skills/after/SKILL.md'))?.contentHash, sha256Hex('ok'))
      assert.equal(reopened.read((r) => r.getPath('skills/keep/SKILL.md'))?.deleted, true)
    } finally {
      await reopened.close()
    }
  } finally {
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

test('R26-3d gc: content kept by path / tx_op / artifact references; unreferenced old content deleted', async () => {
  const f = await makeHome('gc-content')
  try {
    // mix: body b1 written first, support s1 second; keep=1 prunes the body tx_op -> b1 kept by path only.
    const tMix1 = await f.home.apply(plan([writeOp('skills/mix/SKILL.md', 'skill', 'b1', null)]))
    const tMix2 = await f.home.apply(plan([writeOp('skills/mix/references/s.md', 'support', 's1', null)]))
    // ops: o1, o2, o3; keep=1 retains only the last tx_op (before=o2, after=o3) -> o2 kept by tx_op only, o1 dropped.
    const tOps1 = await f.home.apply(plan([writeOp('skills/ops/SKILL.md', 'skill', 'o1', null)]))
    const tOps2 = await f.home.apply(plan([writeOp('skills/ops/SKILL.md', 'skill', 'o2', sha256Hex('o1'))]))
    const tOps3 = await f.home.apply(plan([writeOp('skills/ops/SKILL.md', 'skill', 'o3', sha256Hex('o2'))]))
    // artifact body: kept only through artifact.content_hash (artifact window 365d > 100d clock).
    await f.home.state({ kind: 'artifact.put', actor, artifacts: [{ id: 'art_keep', kind: 'report', content: { text: 'artifact-body' } }] })
    f.setNow(T0 + 100 * DAY)
    const gc = await f.home.gc({ ...tightGc, skillVersionKeep: 1, artifactRetentionDays: 365 })
    assert.equal(gc.prunedSkillUnits, 3) // mix: 1 of 2; ops: 2 of 3
    assert.equal(gc.deletedTxOp, 3)
    assert.equal(gc.deletedContent, 1) // o1 only
    // Path-only reference: b1's tx_op was pruned; the live path row still pins the content.
    assert.equal(f.home.read((r) => r.listTxOps(tMix1.txId)).length, 0)
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('b1')) !== null), true)
    assert.equal(f.home.read((r) => r.getTx(tMix1.txId)), null) // pruned op + no event -> childless old tx
    assert.equal(f.home.read((r) => r.getPath('skills/mix/SKILL.md'))?.contentHash, sha256Hex('b1'))
    // tx_op-only reference: o2 is not current (o3 is) nor in an artifact; retained as before_hash of the kept op.
    const ops = f.home.read((r) => r.listTxOps(tOps3.txId))
    assert.deepEqual(ops.map((o) => [o.op, o.beforeHash, o.afterHash]), [['write', sha256Hex('o2'), sha256Hex('o3')]])
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('o2'))) !== null, true)
    assert.equal(f.home.read((r) => r.getPath('skills/ops/SKILL.md'))?.contentHash, sha256Hex('o3'))
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('o3'))) !== null, true)
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('o1'))), null)
    // Artifact-only reference: content is old (T0 < contentCutoff T0+99d) but the kept artifact pins it.
    assert.ok(f.home.read((r) => r.getArtifact('art_keep')))
    assert.equal(f.home.read((r) => r.getContent(sha256Hex('artifact-body'))) !== null, true)
    assert.deepEqual(rawFk(f.paths), [])
    await f.home.close()
    const reopened = newKernel(f.paths, { clock: f.clock })
    await reopened.open()
    try {
      assert.equal(reopened.read((r) => r.getContent(sha256Hex('b1'))) !== null, true)
      assert.equal(reopened.read((r) => r.getContent(sha256Hex('o2'))) !== null, true)
      assert.equal(reopened.read((r) => r.getContent(sha256Hex('o1'))), null)
    } finally {
      await reopened.close()
    }
  } finally {
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

test('R26-3e gc: unresolved dirty blocks GC (HOME_DIRTY_UNRESOLVED gc-dirty); dirty/content/tx_op untouched; heals then GC succeeds', async () => {
  const hits: string[] = []
  const f = await makeHome('gc-dirty', { fault: faultAt('apply.after-commit', hits) })
  const target = fileOf(f.paths, SKILL_PATH)
  try {
    const durable = sha256Hex('durable')
    await assert.rejects(() => f.home.apply(writePlan('durable', null)), /fault:apply\.after-commit/)
    await flush()
    // Make the dirty target unhealable: a directory at the file path -> materializeDirtyRow fails, dirty kept.
    mkdirSync(target, { recursive: true })
    const revBefore = f.home.revision()
    const aTxId = f.home.read((r) => r.listTx({ class: 'A' }))[0]!.txId
    await assert.rejects(
      () => f.home.gc(tightGc),
      (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'HOME_DIRTY_UNRESOLVED' && e.params?.reason === 'gc-dirty',
    )
    // GC never ran: only the failed heal attempt (B materialize.heal) bumped rev; no gc tx; dirty + refs intact.
    assert.equal(f.home.read((r) => r.quickStats()).dirty, 1)
    assert.equal(f.home.read((r) => r.listTx({ kind: 'gc' })).length, 0)
    assert.equal(f.home.revision(), revBefore + 1)
    assert.equal(f.home.read((r) => r.getContent(durable)) !== null, true)
    assert.equal(f.home.read((r) => r.getPath(SKILL_PATH))?.contentHash, durable)
    assert.equal(f.home.read((r) => r.getPath(SKILL_PATH))?.materializedHash, null)
    assert.equal(f.home.read((r) => r.listTxOps(aTxId)).length, 1)
    assert.equal(statSync(target).isDirectory(), true)
    // Remove the blocker; heal materializes; GC then runs cleanly and content stays pinned by path.
    rmSync(target, { recursive: true, force: true })
    const healed = await f.home.heal()
    assert.equal(healed.resolved, 1)
    assert.deepEqual(healed.failed, [])
    assert.deepEqual(healed.conflicts, [])
    assert.equal(f.home.read((r) => r.quickStats()).dirty, 0)
    assert.equal(readFileSync(target, 'utf8'), 'durable')
    assert.equal(f.home.read((r) => r.getPath(SKILL_PATH))?.materializedHash, durable)
    const gc = await f.home.gc(tightGc)
    assert.ok(gc.txId)
    assert.equal(f.home.read((r) => r.getContent(durable)) !== null, true)
    assert.deepEqual(rawFk(f.paths), [])
    await f.home.apply(writePlan('next', durable))
    assert.equal(readFileSync(target, 'utf8'), 'next')
  } finally {
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 4. backup -> restore -> rebuild
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('R26-4 backup→restore→rebuild: backup outside managed roots, copy home.db to fresh home, rebuild missing repairs/conflicts, hashes stay consistent', async () => {
  const f = await makeHome('backup-src')
  const supportPath = 'skills/demo/references/r.md'
  try {
    await f.home.apply(writePlan('v1\n', null))
    await f.home.apply(plan([writeOp(supportPath, 'support', 'ref\n', null)]))
    const srcRev = f.home.revision()
    // Backup must never land inside managed roots (home covers stage/legacy/migration too).
    // backupTo checks home -> skills -> memory in order; the default skillsRoot lives under homeDir,
    // so home/skills/dbFile targets are all rejected under root 'home' and only memoryRoot is 'memory'.
    for (const [rootName, target] of [
      ['home', join(f.paths.homeDir, 'b.db')],
      ['home', join(f.paths.skillsRoot, 'demo', 'b.db')],
      ['memory', join(f.paths.memoryRoot, 'b.db')],
      ['home', f.paths.dbFile],
    ] as const) {
      const bad = (e: { code?: string; params?: Record<string, unknown> }): boolean => e.code === 'PLAN_INVALID' && e.params?.reason === 'backup-inside-managed' && e.params?.root === rootName
      await assert.rejects(() => f.home.backupTo(target), bad, rootName)
      if (target !== f.paths.dbFile) assert.equal(existsSync(target), false, rootName)
    }
    const backup = join(f.dir, 'backups', 'home.db')
    const b = await f.home.backupTo(backup)
    assert.equal(b.file, resolve(backup))
    assert.equal(b.bytes, statSync(backup).size)
    assert.equal(b.rev, srcRev)
    assert.equal(b.quickCheck, true)
    assert.deepEqual(readdirSync(dirname(backup)), ['home.db']) // no wal/shm left beside the backup
    // The backup file itself passes integrity + FK checks and carries app id/schema/rows.
    const braw = new DatabaseSync(backup)
    try {
      assert.deepEqual(quickCheck(braw), { ok: true, rows: ['ok'] })
      assert.deepEqual(foreignKeyCheck(braw), [])
      assert.equal(Number((braw.prepare('PRAGMA application_id').get() as { application_id: number }).application_id) >>> 0, APPLICATION_ID)
      assert.equal(Number((braw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), SCHEMA_VERSION)
    } finally {
      braw.close()
    }
    await f.home.close()
    // Restore: a brand-new home directory whose only content is the copied home.db (no -wal/-shm).
    const dshHome2 = join(f.dir, 'restore-dsh')
    mkdirSync(dshHome2, { recursive: true })
    const paths2 = resolveHomePaths({ dshHome: dshHome2 })
    mkdirSync(paths2.homeDir, { recursive: true })
    copyFileSync(backup, paths2.dbFile)
    assert.deepEqual(readdirSync(paths2.homeDir), ['home.db'])
    const skillTarget = fileOf(paths2, SKILL_PATH)
    const supportTarget = fileOf(paths2, supportPath)
    assert.deepEqual([existsSync(skillTarget), existsSync(supportTarget)], [false, false]) // materialized files are not in the DB backup
    const home2 = newKernel(paths2, { clock: { value: T0 } })
    await home2.open()
    try {
      assert.equal(home2.isOpen, true)
      assert.equal(home2.revision(), srcRev)
      assert.deepEqual(home2.read((r) => r.listPaths().map((p) => p.path)), [SKILL_PATH, supportPath])
      assert.equal(home2.read((r) => r.getPath(SKILL_PATH))?.contentHash, sha256Hex('v1\n'))
      // rebuild missing: writes both missing files and records materialized_hash + disk stat.
      const rb = await home2.rebuildMaterialized({ mode: 'missing' })
      assert.equal(rb.written, 2)
      assert.equal(rb.unchanged, 0)
      assert.deepEqual(rb.conflicts, [])
      assert.deepEqual(rb.failed, [])
      assert.equal(rb.rev, srcRev + 1)
      assert.equal(readFileSync(skillTarget, 'utf8'), 'v1\n')
      assert.equal(readFileSync(supportTarget, 'utf8'), 'ref\n')
      for (const [logical, target, text] of [[SKILL_PATH, skillTarget, 'v1\n'], [supportPath, supportTarget, 'ref\n']] as const) {
        const row = home2.read((r) => r.getPath(logical))!
        const st = statSync(target)
        assert.equal(row.contentHash, sha256Hex(text), logical)
        assert.equal(row.materializedHash, row.contentHash, logical)
        assert.equal(row.diskSize, st.size, logical)
        assert.ok(row.diskMtimeMs !== null && Math.abs(row.diskMtimeMs - st.mtimeMs) <= 2, logical)
      }
      // Matching file with stale DB stat is repaired in place (unchanged, not rewritten).
      const old = new Date('2000-01-01T00:00:00Z')
      utimesSync(skillTarget, old, old)
      const stTampered = statSync(skillTarget)
      assert.ok(Math.abs(home2.read((r) => r.getPath(SKILL_PATH))!.diskMtimeMs! - stTampered.mtimeMs) > 1000)
      const rbStat = await home2.rebuildMaterialized({ mode: 'missing' })
      assert.equal(rbStat.written, 0)
      assert.equal(rbStat.unchanged, 2)
      assert.deepEqual(rbStat.conflicts, [])
      assert.equal(rbStat.rev, rb.rev + 1)
      const rowAfterStat = home2.read((r) => r.getPath(SKILL_PATH))!
      assert.equal(rowAfterStat.contentHash, sha256Hex('v1\n'))
      assert.equal(rowAfterStat.materializedHash, sha256Hex('v1\n'))
      assert.ok(rowAfterStat.diskMtimeMs !== null && Math.abs(rowAfterStat.diskMtimeMs - statSync(skillTarget).mtimeMs) <= 2)
      assert.equal(readFileSync(skillTarget, 'utf8'), 'v1\n')
      // External edit + missing file: missing mode restores the missing one and preserves the conflicting edit
      // (reported in conflicts; DB content/materialized_hash untouched, no overwrite).
      writeFileSync(supportTarget, 'external-edit')
      unlinkSync(skillTarget)
      const rb2 = await home2.rebuildMaterialized({ mode: 'missing' })
      assert.equal(rb2.written, 1)
      assert.equal(rb2.unchanged, 0)
      assert.deepEqual(rb2.conflicts, [supportPath])
      assert.deepEqual(rb2.failed, [])
      assert.equal(rb2.rev, rbStat.rev + 1)
      assert.equal(readFileSync(skillTarget, 'utf8'), 'v1\n')
      assert.equal(readFileSync(supportTarget, 'utf8'), 'external-edit')
      const supportRow = home2.read((r) => r.getPath(supportPath))!
      assert.equal(supportRow.contentHash, sha256Hex('ref\n'))
      assert.equal(supportRow.materializedHash, sha256Hex('ref\n'))
      // External sync then imports the preserved edit without conflict; both paths stay consistent.
      const sync = await home2.syncExternal({ scope: 'paths', paths: [supportPath], mode: 'hash' })
      assert.deepEqual(sync.imported, [supportPath])
      const imported = home2.read((r) => r.getPath(supportPath))!
      assert.equal(imported.contentHash, sha256Hex('external-edit'))
      assert.equal(imported.materializedHash, sha256Hex('external-edit'))
      assert.equal(readFileSync(supportTarget, 'utf8'), 'external-edit')
      assert.deepEqual(rawFk(paths2), [])
    } finally {
      await home2.close()
    }
  } finally {
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5. schema CHECK / FK negatives (raw node:sqlite on the closed DB; foreign_keys=ON like applyPragmas)
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('R26-5 schema CHECK/FK negatives: illegal values rejected by SQLite; FK actions; DB still opens afterwards', async () => {
  const f = await makeHome('schema')
  const supportPath = 'skills/demo/references/r.md'
  let h1 = ''
  let tA = ''
  let artHash = ''
  let rDone = ''
  try {
    const r = await f.home.apply(writePlan('v1', null, { events: [{ type: 'skill.changed', payload: { action: 'created', skillId: 'demo' } }] }))
    tA = r.txId
    h1 = sha256Hex('v1')
    await f.home.apply(plan([writeOp(supportPath, 'support', 'ref', null)]))
    await f.home.state({
      kind: 'artifact.put', actor,
      artifacts: [{ id: 'art_1', kind: 'report', content: { text: 'report' } }],
      usage: [{ key: 'skill:demo', count: 1 }],
      meta: [{ key: 'review_state:s1', value: '{}' }],
    })
    artHash = sha256Hex('report')
    const owner = { instanceId: f.home.instanceId, pid: process.pid }
    const done = await f.home.run.claim({ kind: 'maintain', key: 'k-done', owner, ttlMs: 60_000 })
    rDone = done.runId!
    await f.home.run.finish(rDone, owner, 'succeeded')
    const running = await f.home.run.claim({ kind: 'maintain', key: 'k-running', owner, ttlMs: 60_000 })
    assert.equal(running.claimed, true)
    await f.home.close()
    // Raw connection on the closed DB; enable FK enforcement explicitly (kernel applyPragmas sets it too;
    // SQLite's default is OFF, so FK cases below only make sense with it ON).
    const raw = new DatabaseSync(f.paths.dbFile)
    try {
      raw.exec('PRAGMA foreign_keys = ON')
      assert.equal(Number((raw.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys), 1)
      const reject = (label: string, sql: string, params: Array<string | number | null>, pattern: RegExp): void => {
        assert.throws(() => raw.prepare(sql).run(...params), pattern, label)
      }
      const insertRow = (row: [string, Array<string | number | null>]): void => {
        raw.prepare(row[0]).run(...row[1])
      }
      const delRow = (sql: string, params: Array<string | number | null>): void => {
        raw.prepare(sql).run(...params)
      }
      const CHECK = /CHECK constraint failed/
      const FK = /FOREIGN KEY constraint failed/
      const UNIQUE = /UNIQUE constraint failed/
      const NOTNULL = /NOT NULL constraint failed/
      const z64 = '0'.repeat(64)
      const hex = (c: string): string => c.repeat(64)

      // content: text/bytes exclusivity, hash length, size >= 0, PK.
      reject('content both text+bytes', 'INSERT INTO content(hash,kind,text,bytes,size,created_at) VALUES(?,?,?,?,?,?)', [hex('a'), 'skill', 't', 'b', 1, 1], CHECK)
      reject('content neither text nor bytes', 'INSERT INTO content(hash,kind,text,bytes,size,created_at) VALUES(?,?,NULL,NULL,1,1)', [hex('b'), 'skill'], CHECK)
      reject('content hash length 63', 'INSERT INTO content(hash,kind,text,size,created_at) VALUES(?,?,?,?,?)', [hex('c').slice(1), 'skill', 't', 1, 1], CHECK)
      reject('content size -1', 'INSERT INTO content(hash,kind,text,size,created_at) VALUES(?,?,?,?,?)', [hex('d'), 'skill', 't', -1, 1], CHECK)
      reject('content duplicate hash', 'INSERT INTO content(hash,kind,text,size,created_at) VALUES(?,?,?,?,?)', [h1, 'skill', 'dup', 1, 1], UNIQUE)

      // path: kind, deleted, deleted/content quadrant, FK content_hash/updated_tx.
      const pathRow = (p: string, kind: string, ch: string | null, deleted: number, utx: string | null = tA): [string, Array<string | number | null>] => [
        'INSERT INTO path(path,kind,skill_id,content_hash,materialized_hash,disk_size,disk_mtime_ms,mode,deleted,updated_tx,updated_rev) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [p, kind, null, ch, null, null, null, 420, deleted, utx, 1],
      ]
      reject('path kind bogus', ...pathRow('skills/x1/SKILL.md', 'bogus', h1, 0), CHECK)
      reject('path deleted=2', ...pathRow('skills/x2/SKILL.md', 'skill', h1, 2), CHECK)
      reject('path deleted=1 with content', ...pathRow('skills/x3/SKILL.md', 'skill', h1, 1), CHECK)
      reject('path deleted=0 without content', ...pathRow('skills/x4/SKILL.md', 'skill', null, 0), CHECK)
      reject('path content_hash missing FK', ...pathRow('skills/x5/SKILL.md', 'skill', z64, 0), FK)
      reject('path updated_tx missing FK', ...pathRow('skills/x6/SKILL.md', 'skill', h1, 0, 'tx_missing'), FK)

      // tx: class, rev UNIQUE, FKs (proposal/run/undo_of).
      const txRow = (id: string, cls: string, rev: number, extra: { proposal?: string; run?: string; undo?: string } = {}): [string, Array<string | number | null>] => [
        'INSERT INTO tx(tx_id,"class",kind,actor_type,actor_id,at,base_rev,rev,result_json,proposal_id,run_id,undo_of) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, cls, 'probe', 'user', null, 1, 0, rev, null, extra.proposal ?? null, extra.run ?? null, extra.undo ?? null],
      ]
      reject('tx class C', ...txRow('tx_p1', 'C', 9001), CHECK)
      reject('tx duplicate rev', ...txRow('tx_p2', 'B', r.contentRev), UNIQUE)
      reject('tx proposal_id missing FK', ...txRow('tx_p3', 'B', 9002, { proposal: 'prop_missing' }), FK)
      reject('tx run_id missing FK', ...txRow('tx_p4', 'B', 9003, { run: 'run_missing' }), FK)
      reject('tx undo_of missing FK', ...txRow('tx_p5', 'B', 9004, { undo: 'tx_missing' }), FK)

      // tx_op: op CHECK, write/delete quadrants, content/tx FKs, PK.
      const opRow = (txId: string, seq: number, op: string, before: string | null, after: string | null): [string, Array<string | number | null>] => [
        'INSERT INTO tx_op(tx_id,seq,op,path,before_hash,after_hash,before_mode,after_mode) VALUES(?,?,?,?,?,?,?,?)',
        [txId, seq, op, 'skills/demo/SKILL.md', before, after, null, null],
      ]
      reject('tx_op tx missing FK', ...opRow('tx_missing', 1, 'write', null, h1), FK)
      reject('tx_op op bogus', ...opRow(tA, 901, 'move', null, h1), CHECK)
      reject('tx_op write after NULL', ...opRow(tA, 902, 'write', h1, null), CHECK)
      reject('tx_op delete before NULL', ...opRow(tA, 903, 'delete', null, null), CHECK)
      reject('tx_op delete after non-null', ...opRow(tA, 904, 'delete', h1, h1), CHECK)
      reject('tx_op before_hash missing FK', ...opRow(tA, 905, 'write', z64, h1), FK)
      reject('tx_op after_hash missing FK', ...opRow(tA, 906, 'write', null, z64), FK)
      reject('tx_op duplicate PK', ...opRow(tA, 1, 'write', null, h1), UNIQUE)
      insertRow(opRow(tA, 9001, 'write', null, h1))
      delRow('DELETE FROM tx_op WHERE tx_id=? AND seq=?', [tA, 9001])

      // event: type CHECK (22 frozen types), tx FK, payload NOT NULL.
      const evRow = (txId: string, type: string, payload: string | null): [string, Array<string | number | null>] => [
        'INSERT INTO event(tx_id,type,actor_type,actor_id,at,payload_json) VALUES(?,?,?,?,?,?)',
        [txId, type, 'user', null, 1111, payload],
      ]
      reject('event tx missing FK', ...evRow('tx_missing', 'skill.changed', '{}'), FK)
      reject('event unknown type', ...evRow(tA, 'bogus.event', '{}'), CHECK)
      reject('event payload NULL', ...evRow(tA, 'skill.changed', null), NOTNULL)

      // proposal: status/applicable CHECK, three cross-field CHECKs, artifact/run/applied_tx FKs.
      const propRow = (id: string, status: string, applicable: number, planJson: string | null, art: string | null, run: string | null, applied: string | null): [string, Array<string | number | null>] => [
        'INSERT INTO proposal(proposal_id,kind,plan_json,base_rev,applicable,report_artifact_id,run_id,status,created_by_type,created_by_id,created_at,applied_tx) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, 'test', planJson, 0, applicable, art, run, status, 'user', null, 1, applied],
      ]
      reject('proposal status bogus', ...propRow('prop_p1', 'bogus', 1, '{}', null, null, null), CHECK)
      reject('proposal applicable=2', ...propRow('prop_p2', 'pending', 2, '{}', null, null, null), CHECK)
      reject('proposal pending+applicable=1+plan NULL', ...propRow('prop_p3', 'pending', 1, null, null, null, null), CHECK)
      reject('proposal applicable=0+plan non-null', ...propRow('prop_p4', 'rejected', 0, '{}', 'art_1', null, null), CHECK)
      reject('proposal applicable=0 pending no report', ...propRow('prop_p5', 'pending', 0, null, null, null, null), CHECK)
      reject('proposal applicable=0 applied no report', ...propRow('prop_p6', 'applied', 0, null, null, null, null), CHECK)
      reject('proposal report_artifact_id missing FK', ...propRow('prop_p7', 'rejected', 0, null, 'art_missing', null, null), FK)
      reject('proposal run_id missing FK', ...propRow('prop_p8', 'pending', 1, '{}', null, 'run_missing', null), FK)
      reject('proposal applied_tx missing FK', ...propRow('prop_p9', 'applied', 1, null, null, null, 'tx_missing'), FK)
      // Schema-valid owner-gap shape (applicable=0 pending + report_artifact_id) and terminal rejected shape.
      insertRow(propRow('prop_probe', 'pending', 0, null, 'art_1', null, null))
      delRow('DELETE FROM proposal WHERE proposal_id=?', ['prop_probe'])

      // run: status CHECK, unique running (kind,key) partial index, terminal duplicate allowed, owner_pid NOT NULL.
      const runRow = (id: string, key: string, status: string, pid: number | null): [string, Array<string | number | null>] => [
        'INSERT INTO run(run_id,kind,key,owner_instance,owner_pid,status,lease_expires_at,stage_dir,result_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [id, 'maintain', key, 'i', pid, status, 1, null, null, 1, 1],
      ]
      reject('run status bogus', ...runRow('run_p1', 'k-x', 'bogus', 1), CHECK)
      reject('run duplicate running (kind,key)', ...runRow('run_p2', 'k-running', 'running', 1), UNIQUE)
      reject('run owner_pid NULL', ...runRow('run_p3', 'k-nullpid', 'succeeded', null), NOTNULL)
      insertRow(runRow('run_probe', 'k-running', 'succeeded', 1))
      delRow('DELETE FROM run WHERE run_id=?', ['run_probe'])

      // usage: updated_tx FK, composite PK, key NOT NULL.
      reject('usage updated_tx missing FK', 'INSERT INTO usage(key,window,count,meta_json,updated_tx,updated_rev) VALUES(?,?,?,?,?,?)', ['u:x', 'all', 1, null, 'tx_missing', 1], FK)
      reject('usage duplicate (key,window)', 'INSERT INTO usage(key,window,count,meta_json,updated_tx,updated_rev) VALUES(?,?,?,?,?,?)', ['skill:demo', 'all', 1, null, null, null], UNIQUE)
      reject('usage key NULL', 'INSERT INTO usage(key,window,count,meta_json,updated_tx,updated_rev) VALUES(?,?,?,?,?,?)', [null, 'all', 1, null, null, null], NOTNULL)

      // artifact: content_hash FK/NOT NULL, PK.
      reject('artifact content_hash missing FK', 'INSERT INTO artifact(id,kind,content_hash,created_at,meta_json) VALUES(?,?,?,?,?)', ['art_p1', 'report', z64, 1, null], FK)
      reject('artifact content_hash NULL', 'INSERT INTO artifact(id,kind,content_hash,created_at,meta_json) VALUES(?,?,?,?,?)', ['art_p2', 'report', null, 1, null], NOTNULL)
      reject('artifact duplicate id', 'INSERT INTO artifact(id,kind,content_hash,created_at,meta_json) VALUES(?,?,?,?,?)', ['art_1', 'report', h1, 1, null], UNIQUE)

      // dirty: op CHECK, quadrants, FKs, PK.
      const dirtyRow = (p: string, before: string | null, after: string | null, op: string, txId: string | null = tA): [string, Array<string | number | null>] => [
        'INSERT INTO dirty(path,before_hash,after_hash,op,mode,tx_id,created_at) VALUES(?,?,?,?,?,?,?)',
        [p, before, after, op, null, txId, 1],
      ]
      reject('dirty op bogus', ...dirtyRow('skills/d1/SKILL.md', null, h1, 'bogus'), CHECK)
      reject('dirty write after NULL', ...dirtyRow('skills/d2/SKILL.md', null, null, 'write'), CHECK)
      reject('dirty delete before NULL', ...dirtyRow('skills/d3/SKILL.md', null, null, 'delete'), CHECK)
      reject('dirty delete after non-null', ...dirtyRow('skills/d4/SKILL.md', h1, h1, 'delete'), CHECK)
      reject('dirty tx_id missing FK', ...dirtyRow('skills/d5/SKILL.md', null, h1, 'write', 'tx_missing'), FK)
      reject('dirty before_hash missing FK', ...dirtyRow('skills/d6/SKILL.md', z64, h1, 'write'), FK)
      reject('dirty after_hash missing FK', ...dirtyRow('skills/d7/SKILL.md', null, z64, 'write'), FK)
      insertRow(dirtyRow('skills/probe-d/SKILL.md', null, h1, 'write'))
      reject('dirty duplicate path', ...dirtyRow('skills/probe-d/SKILL.md', null, h1, 'write'), UNIQUE)
      delRow('DELETE FROM dirty WHERE path=?', ['skills/probe-d/SKILL.md'])

      // meta: value NOT NULL, PK uniqueness.
      reject('meta value NULL', 'INSERT INTO meta(key,value) VALUES(?,?)', ['k_null', null], NOTNULL)
      reject('meta duplicate key', 'INSERT INTO meta(key,value) VALUES(?,?)', ['revision', '0'], UNIQUE)

      // FK actions: RESTRICT keeps referenced content/tx rows alive; deleting a run SET NULLs tx.run_id.
      reject('content restricted by path/tx_op/artifact', 'DELETE FROM content WHERE hash=?', [h1], FK)
      reject('tx restricted by tx_op/event', 'DELETE FROM tx WHERE tx_id=?', [tA], FK)
      const finishTx = raw.prepare("SELECT tx_id FROM tx WHERE kind='run.finish' AND run_id=?").get(rDone) as { tx_id?: string } | undefined
      assert.ok(finishTx?.tx_id)
      raw.prepare('DELETE FROM run WHERE run_id=?').run(rDone)
      assert.equal((raw.prepare('SELECT run_id FROM tx WHERE tx_id=?').get(finishTx.tx_id!) as { run_id?: string | null }).run_id, null)
      assert.deepEqual(foreignKeyCheck(raw), [])
      // Schema gaps (NOT asserted as pass; reported to Lead): NULL PKs are accepted by SQLite rowid tables
      // (content.hash, meta.key, tx.tx_id, path.path, artifact.id, proposal.proposal_id, dirty.path),
      // `CHECK (length(hash)=64)` passes for NULL hash, a 64-char non-hex hash is accepted, and
      // tx.rev/base_rev, usage.count, run.owner_pid have no sign CHECK.
    } finally {
      raw.close()
    }
    // The DB is still valid: openHomeDb and HomeKernel.open both succeed and read the seeded rows.
    const opened = openHomeDb(f.paths.dbFile)
    try {
      assert.equal(opened.header.applicationId, APPLICATION_ID)
      assert.equal(opened.header.userVersion, SCHEMA_VERSION)
      assert.deepEqual(foreignKeyCheck(opened.db), [])
      assert.equal((opened.db.prepare('SELECT COUNT(*) AS n FROM path').get() as { n: number }).n, 2)
    } finally {
      opened.close()
    }
    const home2 = newKernel(f.paths)
    await home2.open()
    try {
      assert.equal(home2.isOpen, true)
      assert.equal(home2.read((r) => r.getPath(SKILL_PATH))?.contentHash, h1)
      assert.equal(home2.read((r) => r.getContent(artHash))?.text, 'report')
      assert.equal(home2.read((r) => r.getRun(rDone)), null)
      assert.equal(home2.read((r) => r.listRuns({ kind: 'maintain', key: 'k-running', status: 'running' })).length, 1)
      assert.deepEqual(rawFk(f.paths), [])
    } finally {
      await home2.close()
    }
  } finally {
    await f.home.close().catch(() => {})
    cleanup(f.dir)
  }
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 6. R12: undo --run after skillVersionKeep pruned the run root tx_op -> UNDO_UNAVAILABLE tx-has-no-ops
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('R26-6 R12: gc prunes run-root support tx_op but keeps tx via undo_of; buildUndoPlan({runId}) throws UNDO_UNAVAILABLE tx-has-no-ops', async () => {
  const f = await makeHome('r12')
  const history = new HistoryService(f.home)
  try {
    const owner = { instanceId: f.home.instanceId, pid: process.pid }
    const claim = await f.home.run.claim({ kind: 'merge.author', key: 'r', owner, ttlMs: 60_000 })
    // Run root tx T1 writes a support file; 21 body edits push T1 (and the 2 oldest body units) out of keep=20.
    const t1 = await f.home.apply(plan([writeOp('skills/demo/references/r.md', 'support', 'ref1', null)]), { runId: claim.runId })
    let prev: string | null = null
    for (let i = 0; i < 21; i++) {
      const text = `body-${i}`
      await f.home.apply(writePlan(text, prev))
      prev = sha256Hex(text)
    }
    const up = history.buildUndoPlan({ txId: t1.txId, actor })
    assert.equal(up.kind, 'plan')
    const u = await f.home.apply(up.plan!)
    assert.equal(f.home.read((r) => r.getTx(u.txId))?.undoOf, t1.txId)
    // 100 days later: txOp/event/tx/run windows are 90d; skill units for demo = 23, keep=20 -> oldest 3 pruned.
    f.setNow(T0 + 100 * DAY)
    const gc = await f.home.gc({ skillVersionKeep: 20, txOpRetentionDays: 90, eventRetentionDays: 90, txRetentionDays: 90, runRetentionDays: 90 })
    assert.equal(gc.prunedSkillUnits, 3) // T1 + body-0 + body-1
    assert.equal(gc.deletedTxOp, 3)
    assert.equal(gc.deletedContent, 1) // body-0 becomes unreferenced; body-1 is retained as before_hash of body-2
    // Root tx row survives only because the retained undo tx references it via undo_of.
    const root = f.home.read((r) => r.getTx(t1.txId))
    assert.ok(root)
    assert.equal(f.home.read((r) => r.listTxOps(t1.txId)).length, 0)
    const undo = f.home.read((r) => r.getTx(u.txId))
    assert.equal(undo?.undoOf, t1.txId)
    assert.equal(f.home.read((r) => r.listTxOps(u.txId)).length, 1)
    // history({runId}) = run A txs U undo_of closure; only the undo tx still has an op -> 1 item.
    const hist = history.history({ runId: claim.runId! })
    assert.equal(hist.items.length, 1)
    assert.deepEqual([hist.items[0]!.txId, hist.items[0]!.action, hist.items[0]!.path], [u.txId, 'undo', 'skills/demo/references/r.md'])
    // R12: the run root tx now has no ops, so buildUndoPlan({runId}) fails closed with tx-has-no-ops.
    const noOps = (e: { code?: string; params?: Record<string, unknown> }): boolean => e.code === 'UNDO_UNAVAILABLE' && e.params?.reason === 'tx-has-no-ops' && e.params?.txId === t1.txId
    assert.throws(() => history.buildUndoPlan({ runId: claim.runId!, actor }), noOps)
    assert.throws(() => history.buildUndoPlan({ txId: t1.txId, actor }), noOps)
    // The retained undo tx itself is still undoable (only the pruned root is unavailable).
    assert.equal(history.buildUndoPlan({ txId: u.txId, actor }).kind, 'plan')
    assert.deepEqual(rawFk(f.paths), [])
  } finally {
    await f.home.close()
    cleanup(f.dir)
  }
})
