import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { HomeKernel } from '../../src/kernel/home.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { createInMemoryLockPort, LockReleaseError, type LockPort } from '../../src/kernel/lock.ts'
import { resolveHomePaths } from '../../src/shared/paths.ts'
import { validatePlanShape, type TxPlan } from '../../src/kernel/plan.ts'
import { HistoryService } from '../../src/domain/history.ts'

const ROOT = join(tmpdir(), 'evolution-g1a-tests')

function tempDir(prefix: string): string {
  mkdirSync(ROOT, { recursive: true })
  return mkdtempSync(join(ROOT, `${prefix}-`))
}

function cleanup(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    // best effort
  }
}

interface Fixture {
  dir: string
  home: HomeKernel
  history: HistoryService
  paths: ReturnType<typeof resolveHomePaths>
  now: () => number
  setNow: (n: number) => void
  close: () => Promise<void>
}

async function makeHome(prefix = 'home', lock: LockPort = createInMemoryLockPort()): Promise<Fixture> {
  const dir = tempDir(prefix)
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const now = () => ++clock
  const home = new HomeKernel({ paths, lock, now })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  await home.open()
  const history = new HistoryService(home)
  return { dir, home, history, paths, now, setNow: (n) => (clock = n), close: async () => { await home.close(); cleanup(dir) } }
}

function writePlan(text: string, expectedBefore: string | null, extra: Partial<TxPlan> = {}): TxPlan {
  return validatePlanShape({
    kind: 'test',
    actor: { type: 'user', id: 'u1' },
    title: 'write',
    rationale: 'test',
    baseRevision: 0,
    inputs: [],
    ops: [{ op: 'write', path: 'skills/demo/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex(text), kind: 'skill', text }, expectedBefore }],
    events: [{ type: 'skill.changed', payload: { action: 'updated', skillId: 'demo' } }],
    preview: { files: [] },
    policy: { requiresApproval: false },
    ...extra,
  })
}

test('open fresh, apply, finalize and reopen keep DB/files consistent', async () => {
  const f = await makeHome('basic')
  try {
    const r = await f.home.apply(writePlan('v1\n', null))
    assert.equal(r.materialized, 'done')
    assert.equal(r.warnings.length, 0)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'v1\n')
    const row = f.home.read((rd) => rd.getPath('skills/demo/SKILL.md'))!
    assert.equal(row.contentHash, sha256Hex('v1\n'))
    assert.equal(row.materializedHash, row.contentHash)
    assert.notEqual(row.updatedTx, null)
    assert.equal(f.home.revision(), r.rev)
    assert.equal(f.home.read((rd) => rd.quickStats()).dirty, 0)
    await f.home.close()
    const home2 = new HomeKernel({ paths: f.paths, lock: createInMemoryLockPort(), now: f.now })
    await home2.open()
    assert.equal(home2.read((rd) => rd.getPath('skills/demo/SKILL.md'))?.contentHash, sha256Hex('v1\n'))
    await home2.close()
  } finally {
    cleanup(f.dir)
  }
})

test('CAS stale, no-op and duplicate paths are rejected without partial writes', async () => {
  const f = await makeHome('cas')
  try {
    await f.home.apply(writePlan('v1', null))
    await assert.rejects(() => f.home.apply(writePlan('v2', null)), (e: { code?: string }) => e.code === 'STALE')
    assert.throws(() => writePlan('v1', sha256Hex('v1')), (e: { code?: string }) => e.code === 'PLAN_INVALID')
    assert.throws(() => validatePlanShape({
      ...writePlan('v1', null),
      ops: [
        { op: 'write', path: 'skills/demo/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex('a'), kind: 'skill', text: 'a' }, expectedBefore: null },
        { op: 'write', path: 'skills/demo/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex('b'), kind: 'skill', text: 'b' }, expectedBefore: null },
      ],
    }), (e: { code?: string }) => e.code === 'PLAN_INVALID')
    assert.equal(f.home.read((rd) => rd.getPath('skills/demo/SKILL.md'))?.contentHash, sha256Hex('v1'))
  } finally {
    await f.close()
  }
})

test('proposal: requiresApproval=false can still be proposed and approved; stored plan is used; TTL -> rejected', async () => {
  const f = await makeHome('proposal')
  try {
    const p = await f.home.propose(writePlan('p1', null, { policy: { requiresApproval: false } }))
    assert.equal(p.status, 'pending')
    assert.equal(p.applicable, true)
    assert.equal(f.home.read((rd) => rd.quickStats()).dirty, 0)
    assert.equal(existsSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md')), false)
    const d = await f.home.decide(p.proposalId, 'approve', { type: 'user', id: 'admin' })
    assert.equal(d.status, 'applied')
    assert.equal(d.plan, null)
    assert.ok(d.appliedTx)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'p1')
    // pendingOnly cannot be auto-applied
    await assert.rejects(() => f.home.apply(writePlan('p2', sha256Hex('p1'), { policy: { requiresApproval: false, pendingOnly: true } })), (e: { code?: string }) => e.code === 'APPROVAL_REQUIRED')
    // TTL expires -> rejected (never applied), error PROPOSAL_EXPIRED
    const p3 = await f.home.propose(writePlan('p3', sha256Hex('p1'), { policy: { requiresApproval: false } }))
    await assert.rejects(() => f.home.decide(p3.proposalId, 'approve', { type: 'user' }, { ttlMs: 1, now: p3.createdAt + 100 }), (e: { code?: string }) => e.code === 'PROPOSAL_EXPIRED')
    const after = f.home.read((rd) => rd.getProposal(p3.proposalId))!
    assert.equal(after.status, 'rejected')
    assert.equal(after.reason, 'ttl_expired')
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'p1')
    await assert.rejects(() => f.home.decide(p3.proposalId, 'approve', { type: 'user' }), (e: { code?: string }) => e.code === 'PROPOSAL_EXPIRED')
  } finally {
    await f.close()
  }
})

test('proposal becomes stale on CAS conflict and cannot be approved later', async () => {
  const f = await makeHome('stale')
  try {
    await f.home.apply(writePlan('v1', null))
    const p = await f.home.propose(writePlan('v2', sha256Hex('v1'), { policy: { requiresApproval: true } }))
    await f.home.apply(writePlan('other', sha256Hex('v1')))
    await assert.rejects(() => f.home.decide(p.proposalId, 'approve', { type: 'user' }), (e: { code?: string }) => e.code === 'PROPOSAL_STALE')
    const view = f.home.read((rd) => rd.getProposal(p.proposalId))!
    assert.equal(view.status, 'stale')
    assert.equal(view.plan, null)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'other')
  } finally {
    await f.close()
  }
})

test('apply(auto) rejects requiresApproval and reserved kinds', async () => {
  const f = await makeHome('guard')
  try {
    await assert.rejects(() => f.home.apply(writePlan('x', null, { policy: { requiresApproval: true } })), (e: { code?: string }) => e.code === 'APPROVAL_REQUIRED')
    assert.throws(() => writePlan('x', null, { kind: 'migration.batch' }), (e: { code?: string }) => e.code === 'PLAN_INVALID')
    assert.throws(() => writePlan('x', null, { kind: 'external.import' }), (e: { code?: string }) => e.code === 'PLAN_INVALID')
  } finally {
    await f.close()
  }
})

test('restore to a historical content version and undo the restore', async () => {
  const f = await makeHome('undo')
  try {
    const r1 = await f.home.apply(writePlan('v1', null))
    const r2 = await f.home.apply(writePlan('v2', sha256Hex('v1')))
    assert.ok(r1.contentRev && r2.contentRev && r2.contentRev > r1.contentRev)
    const versions = f.history.versions({ skillId: 'demo' })
    assert.equal(versions[0]!.version, r2.contentRev)
    assert.equal(versions[0]!.undoable, false)
    assert.equal(versions[1]!.undoable, true)
    const rp = f.history.buildRestorePlan({ skillId: 'demo', to: r1.contentRev, actor: { type: 'user' } })
    assert.equal(rp.kind, 'plan')
    assert.equal(rp.plan!.kind, 'restore')
    const r3 = await f.home.apply(rp.plan!)
    assert.notEqual(r3.txId, r2.txId)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'v1')
    const up = f.history.buildUndoPlan({ txId: r3.txId, actor: { type: 'user' } })
    assert.equal(up.kind, 'plan')
    assert.equal(up.plan!.kind, 'undo')
    await f.home.apply(up.plan!)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'v2')
    // already current -> noop
    const again = f.history.buildRestorePlan({ skillId: 'demo', to: r2.contentRev, actor: { type: 'user' } })
    assert.equal(again.kind, 'noop')
    // forged undo rejected
    const forged = { ...up.plan!, ops: [{ ...up.plan!.ops[0]!, expectedBefore: sha256Hex('nope') }] }
    await assert.rejects(() => f.home.apply(forged), (e: { code?: string }) => e.code === 'PLAN_INVALID' || e.code === 'STALE')
  } finally {
    await f.close()
  }
})

test('external edit import, deletion, internal temp skip and unknown issue', async () => {
  const f = await makeHome('sync')
  try {
    await f.home.apply(writePlan('v1', null))
    const target = join(f.paths.skillsRoot, 'demo', 'SKILL.md')
    writeFileSync(target, 'external')
    const s = await f.home.syncExternal({ scope: 'paths', paths: ['skills/demo/SKILL.md'], mode: 'hash' })
    assert.deepEqual(s.imported, ['skills/demo/SKILL.md'])
    assert.equal(f.home.read((rd) => rd.getPath('skills/demo/SKILL.md'))?.contentHash, sha256Hex('external'))
    assert.equal(f.home.read((rd) => rd.getPath('skills/demo/SKILL.md'))?.materializedHash, sha256Hex('external'))
    // new support file discovered in scope=all; internal temp/trash skipped; unknown top-level issue
    mkdirSync(join(f.paths.skillsRoot, 'demo', 'references'), { recursive: true })
    writeFileSync(join(f.paths.skillsRoot, 'demo', 'references', 'a.md'), 'ref')
    writeFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md.evolution-tmp-deadbeef'), 'half')
    writeFileSync(join(f.paths.skillsRoot, 'unknown.txt'), 'x')
    const s2 = await f.home.syncExternal({ scope: 'all', mode: 'hash' })
    assert.ok(s2.imported.includes('skills/demo/references/a.md'))
    assert.ok(!s2.imported.some((p) => p.includes('.evolution-tmp-')))
    assert.ok(s2.skipped.some((p) => p.includes('.evolution-tmp-')))
    assert.ok(s2.issues.some((i) => i.path.includes('unknown.txt')))
    // external delete
    unlinkSync(target)
    const s3 = await f.home.syncExternal({ scope: 'paths', paths: ['skills/demo/SKILL.md'], mode: 'hash' })
    assert.deepEqual(s3.deleted, ['skills/demo/SKILL.md'])
    const row = f.home.read((rd) => rd.getPath('skills/demo/SKILL.md'))!
    assert.equal(row.deleted, true)
    assert.equal(row.contentHash, null)
  } finally {
    await f.close()
  }
})

test('run claim is single-flight; heartbeat/finish; expired lease can be taken over', async () => {
  const f = await makeHome('runs')
  try {
    const owner = { instanceId: f.home.instanceId, pid: process.pid }
    const c1 = await f.home.run.claim({ kind: 'maintain', key: 'k', owner, ttlMs: 1000 })
    assert.equal(c1.claimed, true)
    assert.ok(c1.runId)
    const c2 = await f.home.run.claim({ kind: 'maintain', key: 'k', owner: { instanceId: 'other', pid: 999999 }, ttlMs: 1000 })
    assert.equal(c2.claimed, false)
    assert.equal(c2.busy, true)
    assert.equal(c2.activeRun?.runId, c1.runId)
    assert.equal(await f.home.run.heartbeat(c1.runId!, owner, 1000), true)
    assert.equal(await f.home.run.heartbeat(c1.runId!, { instanceId: 'other', pid: 999999 }, 1000), false)
    const run = f.home.run.get(c1.runId!)!
    const future = run.leaseExpiresAt + 10_000
    const c3 = await f.home.run.claim({ kind: 'maintain', key: 'k', owner: { instanceId: 'next', pid: 12345 }, ttlMs: 1000 })
    // not expired yet under real clock; simulate by calling takeoverExpired with future epoch
    const taken = await f.home.run.takeoverExpired(future)
    assert.equal(taken.length, 1)
    assert.equal(taken[0]!.status, 'interrupted')
    const c4 = await f.home.run.claim({ kind: 'maintain', key: 'k', owner: { instanceId: 'next', pid: 12345 }, ttlMs: 1000 })
    assert.equal(c4.claimed, true)
    await assert.rejects(() => f.home.run.finish(c4.runId!, owner, 'succeeded'), (e: { code?: string }) => e.code === 'RUN_NOT_OWNER')
    const fin = await f.home.run.finish(c4.runId!, { instanceId: 'next', pid: 12345 }, 'succeeded', { txId: c1.runId })
    assert.equal(fin.status, 'succeeded')
    void c3
  } finally {
    await f.close()
  }
})

test('backup refuses dirty? (clean backup works) and rebuild restores missing files', async () => {
  const f = await makeHome('backup')
  try {
    await f.home.apply(writePlan('v1', null))
    const backup = join(f.dir, 'backup.db')
    const b = await f.home.backupTo(backup)
    assert.equal(b.quickCheck, true)
    assert.ok(existsSync(backup))
    unlinkSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'))
    const rb = await f.home.rebuildMaterialized({ mode: 'missing' })
    assert.equal(rb.written, 1)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'v1')
  } finally {
    await f.close()
  }
})

test('fault after commit leaves dirty; reopen heals and materializes without re-running the tx', async () => {
  const dir = tempDir('crash')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const home = new HomeKernel({
    paths,
    lock: createInMemoryLockPort(),
    now: () => ++clock,
    fault: (point) => {
      if (point === 'apply.after-commit') throw new Error('simulated-crash')
    },
  })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    await assert.rejects(() => home.apply(writePlan('durable', null)), /simulated-crash/)
    // DB committed + dirty persisted, disk not yet written
    assert.equal(home.read((rd) => rd.getPath('skills/demo/SKILL.md'))?.contentHash, sha256Hex('durable'))
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 1)
    assert.equal(existsSync(join(paths.skillsRoot, 'demo', 'SKILL.md')), false)
    await home.close()
    const home2 = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => ++clock })
    home2.registerPlanHandler({ kind: 'test', validate() {} })
    await home2.open()
    assert.equal(home2.read((rd) => rd.quickStats()).dirty, 0)
    assert.equal(readFileSync(join(paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'durable')
    await home2.close()
  } finally {
    cleanup(dir)
  }
})

test('foreign platform-like DB is refused and never modified; migration states fail closed', async () => {
  const dir = tempDir('foreign')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  mkdirSync(paths.homeDir, { recursive: true })
  const foreign = new DatabaseSync(paths.dbFile)
  foreign.exec('PRAGMA user_version = 1; CREATE TABLE t(x)')
  foreign.close()
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => 1_700_000_000_000 })
  await assert.rejects(() => home.open(), (e: { code?: string }) => e.code === 'HOME_DB_FOREIGN')
  const read = new DatabaseSync(paths.dbFile)
  assert.equal((read.prepare('PRAGMA application_id').get() as { application_id: number }).application_id, 0)
  read.close()
  cleanup(dir)

  // old skills without DB -> HOME_NOT_MIGRATED (and no DB created)
  const dir2 = tempDir('legacy')
  const dshHome2 = join(dir2, 'dsh')
  mkdirSync(join(dshHome2, 'evolution', 'skills', 'old-skill'), { recursive: true })
  writeFileSync(join(dshHome2, 'evolution', 'skills', 'old-skill', 'SKILL.md'), 'old')
  const paths2 = resolveHomePaths({ dshHome: dshHome2 })
  const home2 = new HomeKernel({ paths: paths2, lock: createInMemoryLockPort(), now: () => 1_700_000_000_000 })
  await assert.rejects(() => home2.open(), (e: { code?: string }) => e.code === 'HOME_NOT_MIGRATED')
  assert.equal(existsSync(paths2.dbFile), false)
  cleanup(dir2)
})

test('limits: oversized content is rejected; oversized plan is rejected', async () => {
  const f = await makeHome('limits')
  try {
    assert.throws(() => writePlan('x'.repeat(8 * 1024 * 1024 + 1), null), (e: { code?: string }) => e.code === 'PLAN_TOO_LARGE')
    // plan JSON too large via many ops (each under content limit)
    const big = 'a'.repeat(4 * 1024 * 1024)
    const ops = Array.from({ length: 5 }, (_, i) => ({
      op: 'write' as const, path: `skills/s/${i}.txt`, pathKind: 'support' as const,
      content: { hash: sha256Hex(big), kind: 'support', text: big }, expectedBefore: null,
    }))
    assert.throws(() => validatePlanShape({
      kind: 'test', actor: { type: 'user' }, title: 't', rationale: '', baseRevision: 0, inputs: [], ops,
      events: [], preview: { files: [] }, policy: { requiresApproval: false },
    }), (e: { code?: string }) => e.code === 'PLAN_TOO_LARGE')
  } finally {
    await f.close()
  }
})

test('module isolation: kernel imports only node builtins and kernel/shared', () => {
  const kernelDir = join(process.cwd(), 'packages', 'evolution', 'src', 'kernel')
  const files = execFileSync(process.execPath, ['-e', `const fs=require('fs'); console.log(JSON.stringify(fs.readdirSync(${JSON.stringify(kernelDir)})))`], { encoding: 'utf8' })
  void files
  for (const name of ['ids.ts', 'schema.ts', 'db.ts', 'lock.ts', 'registry.ts', 'materialize.ts', 'plan.ts', 'read.ts', 'home.ts', 'runs.ts', 'sync.ts', 'retention.ts']) {
    const src = readFileSync(join(kernelDir, name), 'utf8')
    assert.ok(!src.includes("@deepseek-ai/"), `${name} must not import platform values`)
    assert.ok(!src.includes("from '../rows"), `${name} must not import rows`)
    assert.ok(!src.includes("from '../domain"), `${name} must not import domain`)
  }
  for (const name of ['errors.ts', 'limits.ts', 'content.ts', 'paths.ts', 'events.ts']) {
    const src = readFileSync(join(process.cwd(), 'packages', 'evolution', 'src', 'shared', name), 'utf8')
    assert.ok(!src.includes('@deepseek-ai/'), `shared/${name} must stay platform-free`)
    assert.ok(!src.includes("from '../domain"), `shared/${name} must not import domain`)
  }
  const domain = readFileSync(join(process.cwd(), 'packages', 'evolution', 'src', 'domain', 'history.ts'), 'utf8')
  assert.ok(!domain.includes('@deepseek-ai/'), 'domain must not import platform values')
})

test('gc keeps current content, prunes old skill versions/events/content, and stays FK-clean', async () => {
  const f = await makeHome('gc')
  try {
    const r1 = await f.home.apply(writePlan('v1', null))
    const r2 = await f.home.apply(writePlan('v2', sha256Hex('v1')))
    const r3 = await f.home.apply(writePlan('v3', sha256Hex('v2')))
    f.setNow(1_700_000_000_000 + 100 * 24 * 60 * 60 * 1000)
    const report = await f.home.gc({
      skillVersionKeep: 1,
      txOpRetentionDays: 1,
      eventRetentionDays: 1,
      artifactRetentionDays: 2,
      contentGraceDays: 1,
      proposalRetentionDays: 1,
      runRetentionDays: 1,
      txRetentionDays: 1,
      tombstoneRetentionDays: 1,
    })
    assert.ok(report.prunedSkillUnits >= 2)
    assert.ok(report.deletedEvents >= 1)
    assert.ok(report.deletedContent >= 1)
    const versionsAfter = f.history.versions({ skillId: 'demo' })
    assert.deepEqual(versionsAfter.map((v) => v.hash), [r3.files[0]!.afterHash])
    assert.equal(f.home.read((rd) => rd.getContent(r1.files[0]!.afterHash!)), null)
    // r3's before_hash still references v2 for undo; v1 has no remaining reference and is collected.
    assert.ok(f.home.read((rd) => rd.getContent(r2.files[0]!.afterHash!)))
    assert.ok(f.home.read((rd) => rd.getContent(r3.files[0]!.afterHash!)))
    const raw = new DatabaseSync(f.paths.dbFile)
    assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(), [])
    raw.close()
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'v3')
  } finally {
    await f.close()
  }
})

test('touched dirty blocks apply with HOME_DIRTY_UNRESOLVED until the target is repaired', async () => {
  const dir = tempDir('dirty')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  let crashCount = 0
  const home = new HomeKernel({
    paths,
    lock: createInMemoryLockPort(),
    now: () => ++clock,
    fault: (point) => {
      if (point === 'apply.after-commit' && crashCount++ === 0) throw new Error('crash')
    },
  })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    await assert.rejects(() => home.apply(writePlan('durable', null)), /crash/)
    const target = join(paths.skillsRoot, 'demo', 'SKILL.md')
    mkdirSync(target, { recursive: true })
    await assert.rejects(() => home.apply(writePlan('next', sha256Hex('durable'))), (e: { code?: string }) => e.code === 'HOME_DIRTY_UNRESOLVED')
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 1)
    rmSync(target, { recursive: true, force: true })
    const healed = await home.heal()
    assert.equal(healed.failed.length, 0)
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 0)
    assert.equal(readFileSync(target, 'utf8'), 'durable')
    await home.apply(writePlan('next', sha256Hex('durable')))
    assert.equal(readFileSync(target, 'utf8'), 'next')
  } finally {
    await home.close()
    cleanup(dir)
  }
})

test('lock release failure after commit returns committed receipt with LOCK_RELEASE_FAILED warning', async () => {
  const inner = createInMemoryLockPort()
  let failRelease = false
  const port: LockPort = {
    async withLock<T>(anchor, opts, fn): Promise<T> {
      const r = await inner.withLock(anchor, opts, fn)
      if (failRelease) throw new LockReleaseError({ simulated: true })
      return r
    },
    async tryRepairOwnStaleLock() {
      return 'absent'
    },
  }
  const f = await makeHome('lock-release', port)
  try {
    failRelease = true
    const r = await f.home.apply(writePlan('v1', null))
    assert.ok(r.warnings.some((w) => w.code === 'LOCK_RELEASE_FAILED'))
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'v1')
    assert.equal(f.home.read((rd) => rd.getPath('skills/demo/SKILL.md'))?.contentHash, sha256Hex('v1'))
  } finally {
    await f.close()
  }
})
