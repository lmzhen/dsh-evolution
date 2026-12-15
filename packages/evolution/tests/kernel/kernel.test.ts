import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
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
    const staleTmp = join(f.paths.skillsRoot, 'demo', 'SKILL.md.evolution-tmp-deadbeef')
    writeFileSync(staleTmp, 'half')
    writeFileSync(join(f.paths.skillsRoot, 'unknown.txt'), 'x')
    const s2 = await f.home.syncExternal({ scope: 'all', mode: 'hash' })
    assert.ok(s2.imported.includes('skills/demo/references/a.md'))
    assert.ok(!s2.imported.some((p) => p.includes('.evolution-tmp-')))
    // R19: sync heals first, and heal removes stale internal temp files (never imported, never left behind).
    assert.equal(existsSync(staleTmp), false)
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
  const srcRoot = resolve(fileURLToPath(new URL('../../src', import.meta.url)))
  const kernelDir = join(srcRoot, 'kernel')
  for (const name of readdirSync(kernelDir).filter((f) => f.endsWith('.ts'))) {
    const src = readFileSync(join(kernelDir, name), 'utf8')
    assert.ok(!src.includes("@deepseek-ai/"), `${name} must not import platform values`)
    assert.ok(!src.includes("from '../rows"), `${name} must not import rows`)
    assert.ok(!src.includes("from '../domain"), `${name} must not import domain`)
  }
  for (const name of readdirSync(join(srcRoot, 'shared')).filter((f) => f.endsWith('.ts'))) {
    const src = readFileSync(join(srcRoot, 'shared', name), 'utf8')
    assert.ok(!src.includes('@deepseek-ai/'), `shared/${name} must stay platform-free`)
    assert.ok(!src.includes("from '../domain"), `shared/${name} must not import domain`)
    assert.ok(!src.includes("from '../kernel"), `shared/${name} must not import kernel`)
  }
  for (const name of readdirSync(join(srcRoot, 'domain')).filter((f) => f.endsWith('.ts'))) {
    const domain = readFileSync(join(srcRoot, 'domain', name), 'utf8')
    assert.ok(!domain.includes('@deepseek-ai/'), `${name} must not import platform values`)
    assert.ok(!domain.includes("from '../platform"), `${name} must not import platform`)
    assert.ok(!domain.includes("from '../rows"), `${name} must not import rows`)
  }
  for (const name of readdirSync(join(srcRoot, 'platform')).filter((f) => f.endsWith('.ts'))) {
    const src = readFileSync(join(srcRoot, 'platform', name), 'utf8')
    assert.ok(!src.includes("from '../kernel/home") || src.includes("import type"), `${name} platform must not import kernel values except error classes`)
  }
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

function customPlan(ops: TxPlan['ops'], policy: TxPlan['policy'] = { requiresApproval: false }, extra: Partial<TxPlan> = {}): TxPlan {
  return validatePlanShape({
    kind: 'test',
    actor: { type: 'user', id: 'u1' },
    title: 'custom',
    rationale: 'test',
    baseRevision: 0,
    inputs: [],
    ops,
    events: [],
    preview: { files: [] },
    policy,
    ...extra,
  })
}

test('archive and marker namespaces materialize under .archive and skill root; deletion/undo preserve skill identity', async () => {
  const f = await makeHome('archive')
  try {
    const archiveLogical = 'archive/demo-2026/SKILL.md'
    const a = await f.home.apply(customPlan([{
      op: 'write', path: archiveLogical, pathKind: 'archive', skillId: 'demo',
      content: { hash: sha256Hex('archived'), kind: 'archive', text: 'archived' }, expectedBefore: null,
    }]))
    assert.equal(readFileSync(join(f.paths.skillsRoot, '.archive', 'demo-2026', 'SKILL.md'), 'utf8'), 'archived')
    assert.equal(f.home.read((rd) => rd.getPath(archiveLogical))?.skillId, 'demo')
    const m = await f.home.apply(customPlan([{
      op: 'write', path: 'markers/demo/.pinned', pathKind: 'marker',
      content: { hash: sha256Hex('pinned'), kind: 'marker', text: 'pinned' }, expectedBefore: null,
    }]))
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', '.pinned'), 'utf8'), 'pinned')
    const archiveHash = sha256Hex('archived')
    const del = await f.home.apply(customPlan([{ op: 'delete', path: archiveLogical, pathKind: 'archive', skillId: 'demo', expectedBefore: archiveHash }]))
    assert.equal(existsSync(join(f.paths.skillsRoot, '.archive', 'demo-2026', 'SKILL.md')), false)
    const undo = f.history.buildUndoPlan({ txId: del.txId, actor: { type: 'user' } })
    assert.equal(undo.kind, 'plan')
    await f.home.apply(undo.plan!)
    assert.equal(readFileSync(join(f.paths.skillsRoot, '.archive', 'demo-2026', 'SKILL.md'), 'utf8'), 'archived')
    void a
    void m
  } finally {
    await f.close()
  }
})

test('binary support content and executable mode survive write, reopen and external sync', async () => {
  const f = await makeHome('binary')
  try {
    const bytes = Buffer.from([0, 1, 2, 127, 128, 254, 255])
    const hash = sha256Hex(bytes)
    const plan = customPlan([{
      op: 'write', path: 'skills/demo/scripts/run.bin', pathKind: 'support',
      content: { hash, kind: 'support', bytesBase64: bytes.toString('base64'), mode: 0o755 }, expectedBefore: null, mode: 0o755,
    }])
    await f.home.apply(plan)
    const target = join(f.paths.skillsRoot, 'demo', 'scripts', 'run.bin')
    assert.deepEqual(readFileSync(target), bytes)
    const row = f.home.read((rd) => rd.getPath('skills/demo/scripts/run.bin'))!
    assert.equal(row.contentHash, hash)
    assert.equal(row.mode, 0o755)
    assert.equal(f.home.read((rd) => rd.getContent(hash))?.text, null)
    assert.equal(f.home.read((rd) => rd.getContent(hash))?.size, bytes.length)
  } finally {
    await f.close()
  }
})

test('materialize conflict preserves external file, records conflict event, then external sync imports it', async () => {
  const dir = tempDir('conflict')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  let crashed = false
  const home = new HomeKernel({
    paths,
    lock: createInMemoryLockPort(),
    now: () => ++clock,
    fault: (point) => {
      if (point === 'apply.after-commit' && !crashed) {
        crashed = true
        throw new Error('crash')
      }
    },
  })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    await assert.rejects(() => home.apply(writePlan('durable', null)), /crash/)
    const target = join(paths.skillsRoot, 'demo', 'SKILL.md')
    mkdirSync(join(paths.skillsRoot, 'demo'), { recursive: true })
    writeFileSync(target, 'external-wins')
    const healed = await home.heal()
    assert.deepEqual(healed.conflicts, ['skills/demo/SKILL.md'])
    assert.equal(readFileSync(target, 'utf8'), 'external-wins')
    const row = home.read((rd) => rd.getPath('skills/demo/SKILL.md'))!
    assert.equal(row.contentHash, sha256Hex('durable'))
    assert.equal(row.materializedHash, null)
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 0)
    const events = home.read((rd) => rd.listEvents({ types: ['conflict'] }))
    assert.equal(events.length, 1)
    assert.equal((events[0]!.payload as Record<string, unknown>).diskHash, sha256Hex('external-wins'))
    // R03: rebuild in missing mode must not overwrite a preserved external file after a conflict.
    const rb = await home.rebuildMaterialized({ mode: 'missing' })
    assert.ok(rb.conflicts.includes('skills/demo/SKILL.md'))
    assert.equal(readFileSync(target, 'utf8'), 'external-wins')
    assert.equal(home.read((rd) => rd.getPath('skills/demo/SKILL.md'))?.materializedHash, null)
    const sync = await home.syncExternal({ scope: 'paths', paths: ['skills/demo/SKILL.md'], mode: 'hash' })
    assert.deepEqual(sync.imported, ['skills/demo/SKILL.md'])
    const after = home.read((rd) => rd.getPath('skills/demo/SKILL.md'))!
    assert.equal(after.contentHash, sha256Hex('external-wins'))
    assert.equal(after.materializedHash, sha256Hex('external-wins'))
  } finally {
    await home.close()
    cleanup(dir)
  }
})

test('runId apply/history includes recursive undo chain; apply rejects non-running or missing run', async () => {
  const f = await makeHome('runid')
  try {
    const owner = { instanceId: f.home.instanceId, pid: process.pid }
    const claim = await f.home.run.claim({ kind: 'merge.author', key: 'r1', owner, ttlMs: 60_000 })
    assert.equal(claim.claimed, true)
    const r1 = await f.home.apply(writePlan('run-v1', null), { runId: claim.runId })
    assert.equal(r1.txId.length > 0, true)
    let h = f.history.history({ runId: claim.runId })
    assert.equal(h.items.length, 1)
    assert.equal(h.items[0]!.runId, claim.runId)
    const undo1 = f.history.buildUndoPlan({ runId: claim.runId, actor: { type: 'user' } })
    assert.equal(undo1.kind, 'plan')
    const r2 = await f.home.apply(undo1.plan!)
    h = f.history.history({ runId: claim.runId })
    assert.equal(h.items.length, 2)
    assert.ok(h.items.some((i) => i.action === 'undo'))
    const undo2 = f.history.buildUndoPlan({ txId: r2.txId, actor: { type: 'user' } })
    await f.home.apply(undo2.plan!)
    h = f.history.history({ runId: claim.runId })
    assert.equal(h.items.length, 3)
    const fin = await f.home.run.finish(claim.runId!, owner, 'succeeded', { txId: r1.txId })
    assert.equal(fin.status, 'succeeded')
    await assert.rejects(() => f.home.apply(writePlan('late', sha256Hex('run-v1')), { runId: claim.runId }), (e: { code?: string }) => e.code === 'RUN_NOT_ACTIVE')
    await assert.rejects(() => f.home.apply(writePlan('late2', sha256Hex('run-v1')), { runId: 'run_missing' }), (e: { code?: string }) => e.code === 'RUN_NOT_FOUND')
  } finally {
    await f.close()
  }
})

test('decide reject/cancel/approve idempotency, expireProposals and TTL=0 never expiry', async () => {
  const f = await makeHome('decide')
  try {
    const p1 = await f.home.propose(writePlan('a', null))
    const rej = await f.home.decide(p1.proposalId, 'reject', { type: 'user', id: 'admin' })
    assert.equal(rej.status, 'rejected')
    assert.equal((await f.home.decide(p1.proposalId, 'reject', { type: 'user' })).status, 'rejected')
    await assert.rejects(() => f.home.decide(p1.proposalId, 'approve', { type: 'user' }), (e: { code?: string }) => e.code === 'PROPOSAL_NOT_PENDING')
    const p2 = await f.home.propose(writePlan('b', null))
    assert.equal((await f.home.decide(p2.proposalId, 'cancel', { type: 'user' })).status, 'cancelled')
    assert.equal((await f.home.decide(p2.proposalId, 'cancel', { type: 'user' })).status, 'cancelled')
    const p3 = await f.home.propose(writePlan('c', null))
    const p4 = await f.home.propose(writePlan('d', null))
    const res = await f.home.expireProposals(p4.createdAt + 1_000_000)
    assert.deepEqual(res.expired.sort(), [p3.proposalId, p4.proposalId].sort())
    for (const id of [p3.proposalId, p4.proposalId]) {
      const v = f.home.read((rd) => rd.getProposal(id))!
      assert.equal(v.status, 'rejected')
      assert.equal(v.reason, 'ttl_expired')
    }
    const p5 = await f.home.propose(writePlan('e', null))
    const applied = await f.home.decide(p5.proposalId, 'approve', { type: 'user' }, { ttlMs: 0, now: p5.createdAt + 10_000_000 })
    assert.equal(applied.status, 'applied')
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'e')
    assert.equal((await f.home.decide(p5.proposalId, 'approve', { type: 'user' })).status, 'applied')
  } finally {
    await f.close()
  }
})

test('run claim takes over an expired lease on the next claim', async () => {
  const f = await makeHome('takeover')
  try {
    const owner = { instanceId: f.home.instanceId, pid: process.pid }
    const c1 = await f.home.run.claim({ kind: 'maintain', key: 'due', owner, ttlMs: 1000 })
    assert.equal(c1.claimed, true)
    f.setNow(f.now() + 10_000)
    const c2 = await f.home.run.claim({ kind: 'maintain', key: 'due', owner: { instanceId: 'other', pid: 4242 }, ttlMs: 5000 })
    assert.equal(c2.claimed, true)
    assert.notEqual(c2.runId, c1.runId)
    assert.equal(f.home.run.get(c1.runId!)!.status, 'interrupted')
    const events = f.home.read((rd) => rd.listEvents({ types: ['run.finished'] }))
    assert.ok(events.some((e) => e.payload.runId === c1.runId && e.payload.status === 'interrupted'))
  } finally {
    await f.close()
  }
})

test('home path boundary validation is fail-closed', () => {
  const dir = tempDir('paths')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  try {
    assert.throws(() => resolveHomePaths({ dshHome: 'relative\\home' }), (e: { code?: string }) => e.code === 'HOME_ROOT_UNRESOLVED')
    assert.throws(() => resolveHomePaths({ dshHome, skillsRoot: join(dshHome, 'evolution') }), (e: { code?: string }) => e.code === 'HOME_ROOT_UNRESOLVED')
    assert.throws(() => resolveHomePaths({ dshHome, memoryRoot: join(dshHome, 'evolution', 'skills', 'm') }), (e: { code?: string }) => e.code === 'HOME_ROOT_UNRESOLVED')
    assert.throws(() => resolveHomePaths({ dshHome, memoryRoot: join(dshHome, 'evolution', 'stage', 'm') }), (e: { code?: string }) => e.code === 'HOME_ROOT_UNRESOLVED')
    assert.throws(() => resolveHomePaths({ dshHome, skillsRoot: join(dshHome, 'evolution', 'skills'), memoryRoot: join(dshHome, 'evolution', 'skills', 'nested') }), (e: { code?: string }) => e.code === 'HOME_ROOT_UNRESOLVED')
    const ok = resolveHomePaths({ dshHome })
    assert.equal(ok.skillsRoot, join(ok.homeDir, 'skills'))
    assert.equal(ok.memoryRoot, join(ok.dshHome, 'memories'))
  } finally {
    cleanup(dir)
  }
})

function symlinkDir(target: string, link: string): void {
  symlinkSync(realpathSync.native(target), link, process.platform === 'win32' ? 'junction' : 'dir')
}

test('symlink escape: materialize/sync/rebuild refuse symlinked parent or target (no outside write/read)', async () => {
  const dir = tempDir('symlink')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  const outside = join(dir, 'outside')
  mkdirSync(outside, { recursive: true })
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: (() => { let c = 1_700_000_000_000; return () => ++c })() })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    mkdirSync(paths.skillsRoot, { recursive: true })
    symlinkDir(outside, join(paths.skillsRoot, 'evil'))
    // 1) write through symlinked parent: pre-apply sync rejects the unsafe touched path; nothing outside changes.
    await assert.rejects(
      () => home.apply(customPlan([{ op: 'write', path: 'skills/evil/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex('escaped'), kind: 'skill', text: 'escaped' }, expectedBefore: null }])),
      (e: { code?: string }) => e.code === 'EXTERNAL_UNRESOLVED',
    )
    assert.equal(existsSync(join(outside, 'SKILL.md')), false)
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 0)
    assert.equal(home.read((rd) => rd.getPath('skills/evil/SKILL.md')), null)
    // 2) external sync must not import an outside file through the symlinked parent.
    writeFileSync(join(outside, 'SKILL.md'), 'outside-data')
    const sync = await home.syncExternal({ scope: 'paths', paths: ['skills/evil/SKILL.md'], mode: 'hash' })
    assert.deepEqual(sync.imported, [])
    assert.ok(sync.issues.some((i) => i.path === 'skills/evil/SKILL.md' && i.issue.startsWith('unsafe-symlink:')))
    assert.equal(readFileSync(join(outside, 'SKILL.md'), 'utf8'), 'outside-data')
    // 3) target itself symlinked: refuse too (apply precheck).
    mkdirSync(join(paths.skillsRoot, 'demo'), { recursive: true })
    writeFileSync(join(outside, 'target.md'), 'outside-target')
    symlinkSync(join(outside, 'target.md'), join(paths.skillsRoot, 'demo', 'SKILL.md'))
    await assert.rejects(
      () => home.apply(customPlan([{ op: 'write', path: 'skills/demo/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex('new'), kind: 'skill', text: 'new' }, expectedBefore: null }])),
      (e: { code?: string }) => e.code === 'EXTERNAL_UNRESOLVED',
    )
    assert.equal(readFileSync(join(outside, 'target.md'), 'utf8'), 'outside-target')
  } finally {
    await home.close().catch(() => {})
    cleanup(dir)
  }
})

test('symlink escape guard also applies to heal/materialize of a row committed before the parent became a symlink', async () => {
  const dir = tempDir('symlink-heal')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  const outside = join(dir, 'outside')
  mkdirSync(outside, { recursive: true })
  let crash = false
  const home = new HomeKernel({
    paths, lock: createInMemoryLockPort(), now: (() => { let c = 1_700_000_000_000; return () => ++c })(),
    fault: (point) => { if (point === 'apply.after-commit' && !crash) { crash = true; throw new Error('crash-after-commit') } },
  })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    await assert.rejects(() => home.apply(writePlan('durable', null)), /crash-after-commit/)
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 1)
    // Swap the committed parent dir for a junction after commit, before heal.
    rmSync(join(paths.skillsRoot, 'demo'), { recursive: true, force: true })
    mkdirSync(paths.skillsRoot, { recursive: true })
    symlinkDir(outside, join(paths.skillsRoot, 'demo'))
    const healed = await home.heal()
    assert.ok(healed.failed.includes('skills/demo/SKILL.md'))
    assert.ok(healed.pendingPaths.includes('skills/demo/SKILL.md'))
    assert.equal(existsSync(join(outside, 'SKILL.md')), false)
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 1)
    const rebuild = await home.rebuildMaterialized({ mode: 'force' })
    assert.ok(rebuild.failed.includes('skills/demo/SKILL.md'))
    assert.equal(existsSync(join(outside, 'SKILL.md')), false)
  } finally {
    await home.close().catch(() => {})
    cleanup(dir)
  }
})

test('state(): B tx writes meta/usage/artifact/events with CAS, dedupe, limits; contentRevision unchanged', async () => {
  const f = await makeHome('state')
  try {
    await f.home.apply(writePlan('v1', null))
    const beforeContentRev = f.home.contentRevision()
    const beforeRev = f.home.revision()
    const r = await f.home.state({
      kind: 'meta.set',
      actor: { type: 'user', id: 'admin' },
      meta: [{ key: 'review_state:s1', value: JSON.stringify({ debt: 1 }) }],
      usage: [{ key: 'skill:demo', window: 'all', count: 3, meta: { used: true } }],
      artifacts: [{ id: 'art_report_1', kind: 'report', content: { text: 'report body' }, meta: { n: 1 } }],
      events: [{ type: 'maintenance.report', payload: { artifactId: 'art_report_1', n: 1 } }],
      dedupeKey: 'state-test-1',
    })
    assert.equal(r.class, 'B')
    assert.equal(r.deduped, false)
    assert.deepEqual(r.artifactIds, ['art_report_1'])
    assert.ok(r.rev > beforeRev)
    assert.equal(f.home.contentRevision(), beforeContentRev)
    assert.equal(f.home.read((rd) => rd.getMeta('review_state:s1')), JSON.stringify({ debt: 1 }))
    const usage = f.home.read((rd) => rd.getUsage({ prefix: 'skill:' }))
    assert.equal(usage.length, 1)
    assert.equal(usage[0]!.count, 3)
    assert.deepEqual(usage[0]!.meta, { used: true })
    const art = f.home.read((rd) => rd.getArtifact('art_report_1'))!
    assert.equal(art.kind, 'report')
    assert.equal(art.meta && (art.meta as Record<string, unknown>).n, 1)
    assert.equal(f.home.read((rd) => rd.getContent(art.contentHash))?.text, 'report body')
    const events = f.home.read((rd) => rd.listEvents({ types: ['maintenance.report'] }))
    assert.equal(events.length, 1)
    assert.equal(events[0]!.txId, r.txId)
    // Dedupe replay: same txId/rev, no extra writes.
    const replay = await f.home.state({
      kind: 'meta.set', actor: { type: 'user' }, dedupeKey: 'state-test-1',
      artifacts: [{ id: 'art_should_not_exist', kind: 'report', content: { text: 'other' } }],
    })
    assert.equal(replay.deduped, true)
    assert.equal(replay.txId, r.txId)
    assert.equal(replay.rev, r.rev)
    assert.equal(f.home.read((rd) => rd.getArtifact('art_should_not_exist')), null)
    // meta CAS + usage CAS
    await assert.rejects(() => f.home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key: 'review_state:s1', value: 'x', expect: 'wrong' }] }), (e: { code?: string }) => e.code === 'STALE')
    const m2 = await f.home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key: 'review_state:s1', value: 'next', expect: JSON.stringify({ debt: 1 }) }, { key: 'curator.state', value: null }] })
    assert.equal(f.home.read((rd) => rd.getMeta('review_state:s1')), 'next')
    assert.equal(f.home.read((rd) => rd.getMeta('curator.state')), null)
    await assert.rejects(() => f.home.state({ kind: 'usage.bump', actor: { type: 'user' }, usage: [{ key: 'skill:demo', window: 'all', count: 4, expectRev: 999 }] }), (e: { code?: string }) => e.code === 'STALE')
    const u2 = await f.home.state({ kind: 'usage.bump', actor: { type: 'user' }, usage: [{ key: 'skill:demo', window: 'all', count: 4, expectRev: r.rev }] })
    assert.equal(u2.rev > m2.rev, true)
    assert.equal(f.home.read((rd) => rd.getUsage({ prefix: 'skill:' }))[0]!.count, 4)
    // R09: unicode usage keys are valid (meta keys stay ASCII; usage keys allow non-control unicode).
    const uni = await f.home.state({ kind: 'usage.bump', actor: { type: 'user' }, usage: [{ key: 'skill:测试技能', window: 'all', count: 1 }] })
    assert.equal(uni.rev > u2.rev, true)
    assert.equal(f.home.read((rd) => rd.getUsage({ prefix: 'skill:测试' }))[0]!.count, 1)
    // artifact conflict + unknown kind + size + reserved
    await assert.rejects(() => f.home.state({ kind: 'artifact.put', actor: { type: 'user' }, artifacts: [{ id: 'art_report_1', kind: 'report', content: { text: 'different' } }] }), (e: { code?: string }) => e.code === 'PLAN_INVALID')
    await assert.rejects(() => f.home.state({ kind: 'nope', actor: { type: 'user' }, meta: [{ key: 'a', value: 'b' }] }), (e: { code?: string }) => e.code === 'STATE_KIND_UNKNOWN')
    await assert.rejects(() => f.home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key: 'revision', value: '1' }] }), (e: { code?: string }) => e.code === 'PLAN_INVALID')
    await assert.rejects(() => f.home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key: 'big', value: 'x'.repeat(256 * 1024 + 1) }] }), (e: { code?: string }) => e.code === 'META_TOO_LARGE')
    await assert.rejects(() => f.home.state({ kind: 'meta.set', actor: { type: 'user' } }), (e: { code?: string }) => e.code === 'PLAN_INVALID')
  } finally {
    await f.close()
  }
})

test('gc: markers do not consume skillVersionKeep units; archive retention report/prune (365d) removes path+file', async () => {
  const f = await makeHome('gc-markers-archive')
  try {
    await f.home.apply(writePlan('v1', null))
    await f.home.apply(customPlan([{ op: 'write', path: 'markers/demo/.pinned', pathKind: 'marker', content: { hash: sha256Hex('1'), kind: 'marker', text: '1' }, expectedBefore: null }]))
    await f.home.apply(writePlan('v2', sha256Hex('v1')))
    await f.home.apply(customPlan([{ op: 'delete', path: 'markers/demo/.pinned', pathKind: 'marker', expectedBefore: sha256Hex('1') }]))
    await f.home.apply(writePlan('v3', sha256Hex('v2')))
    const gc = await f.home.gc({ skillVersionKeep: 1 })
    assert.equal(gc.prunedSkillUnits, 2) // v1 + v2 are older units; keep=1 keeps only v3
    const markerOps = f.home.read((rd) => rd.listTx({ class: 'A' })).flatMap((t) => f.home.read((rd) => rd.listTxOps(t.txId))).filter((o) => o.path.startsWith('markers/'))
    assert.ok(markerOps.length >= 1, 'marker tx_ops use txOpRetentionDays and are not counted as version units')
    const skillOps = f.home.read((rd) => rd.listTx({ class: 'A' })).flatMap((t) => f.home.read((rd) => rd.listTxOps(t.txId))).filter((o) => o.path === 'skills/demo/SKILL.md')
    assert.equal(skillOps.length, 1)

    // archive retention: report counts, prune removes DB row + materialized file (no orphan re-import)
    const archive = 'archive/demo-2026/SKILL.md'
    const a = await f.home.apply(customPlan([{ op: 'write', path: archive, pathKind: 'archive', skillId: 'demo', content: { hash: sha256Hex('archived'), kind: 'archive', text: 'archived' }, expectedBefore: null }]))
    const target = join(f.paths.skillsRoot, '.archive', 'demo-2026', 'SKILL.md')
    assert.equal(readFileSync(target, 'utf8'), 'archived')
    f.setNow(f.now() + 400 * 24 * 60 * 60 * 1000)
    const rep = await f.home.gc({ archiveRetention: 'report', archiveRetentionDays: 365, skillVersionKeep: 20 })
    assert.equal(rep.archiveExpired, 1)
    assert.equal(rep.wouldDeleteArchive, 1)
    assert.equal(rep.deletedArchivePaths, 0)
    assert.equal(f.home.read((rd) => rd.getPath(archive))?.deleted, false)
    assert.equal(existsSync(target), true)
    // R11: externally edited archive bytes must never be deleted by prune (kept + reported).
    writeFileSync(target, 'user-edited-archive')
    const keepPr = await f.home.gc({ archiveRetention: 'prune', archiveRetentionDays: 365, skillVersionKeep: 20 })
    assert.equal(keepPr.deletedArchivePaths, 0)
    assert.equal(keepPr.archiveKept, 1)
    assert.equal(f.home.read((rd) => rd.getPath(archive))?.deleted, false)
    assert.equal(readFileSync(target, 'utf8'), 'user-edited-archive')
    writeFileSync(target, 'archived')
    const pr = await f.home.gc({ archiveRetention: 'prune', archiveRetentionDays: 365, skillVersionKeep: 20 })
    assert.equal(pr.archiveExpired, 1)
    assert.equal(pr.deletedArchivePaths, 1)
    assert.equal(f.home.read((rd) => rd.getPath(archive)), null)
    assert.equal(existsSync(target), false)
    void a
  } finally {
    await f.close()
  }
})

test('sync discovery: listPaths prefix + archive import, unknown dirs refused, huge file not read, scope=all exceeds 200', async () => {
  const f = await makeHome('sync-rules')
  try {
    await f.home.open()
    // 250 real skills (more than the old 200 maxItems clamp / 500 history cap).
    for (let i = 0; i < 250; i++) {
      const id = `s${String(i).padStart(3, '0')}`
      mkdirSync(join(f.paths.skillsRoot, id), { recursive: true })
      writeFileSync(join(f.paths.skillsRoot, id, 'SKILL.md'), `---\nname: ${id}\ndescription: skill ${i}\n---\n\n# ${id}\n`)
    }
    // Unknown dirs: support/marker without SKILL.md and without DB rows must not be imported.
    mkdirSync(join(f.paths.skillsRoot, 'orphan'), { recursive: true })
    writeFileSync(join(f.paths.skillsRoot, 'orphan', 'notes.txt'), 'stray')
    mkdirSync(join(f.paths.skillsRoot, 'orphan2'), { recursive: true })
    writeFileSync(join(f.paths.skillsRoot, 'orphan2', '.pinned'), '1')
    // Huge file: size > maxContentBytes (8 MiB) => size-only guard, issue too-large, no import.
    mkdirSync(join(f.paths.skillsRoot, 'huge'), { recursive: true })
    writeFileSync(join(f.paths.skillsRoot, 'huge', 'SKILL.md'), Buffer.alloc(8 * 1024 * 1024 + 1, 0x61))
    // Archive dir with .archive-name: archive identity uses listPaths({prefix}) (R01 regression).
    mkdirSync(join(f.paths.skillsRoot, '.archive', 'old'), { recursive: true })
    writeFileSync(join(f.paths.skillsRoot, '.archive', 'old', 'SKILL.md'), 'archived')
    writeFileSync(join(f.paths.skillsRoot, '.archive', 'old', '.archive-name'), 'old\n')
    // Astral skillId: prefix queries/imports must handle non-BMP characters (R32).
    mkdirSync(join(f.paths.skillsRoot, '😀'), { recursive: true })
    writeFileSync(join(f.paths.skillsRoot, '😀', 'SKILL.md'), '---\nname: 😀\ndescription: astral\n---\n\n# astral\n')

    const r = await f.home.syncExternal({ scope: 'all', mode: 'hash', maxItems: 5000 })
    assert.equal(r.skipped.length, 0, 'scope=all must process the whole discovery, not stop at 200')
    assert.ok(r.imported.length >= 253, `imported ${r.imported.length}`)
    assert.ok(r.imported.includes('skills/s000/SKILL.md'))
    assert.ok(r.imported.includes('skills/s249/SKILL.md'))
    assert.ok(r.imported.includes('skills/😀/SKILL.md'))
    assert.ok(r.imported.includes('archive/old/SKILL.md'))
    assert.equal(f.home.read((rd) => rd.getPath('skills/orphan/notes.txt')), null)
    assert.equal(f.home.read((rd) => rd.getPath('markers/orphan2/.pinned')), null)
    assert.equal(f.home.read((rd) => rd.getPath('skills/huge/SKILL.md')), null)
    assert.ok(r.issues.some((i) => i.path === 'skills/orphan/notes.txt' && i.issue === 'unknown:no-skill'))
    assert.ok(r.issues.some((i) => i.path === 'markers/orphan2/.pinned' && i.issue === 'unknown:orphan-marker'))
    assert.ok(r.issues.some((i) => i.path === 'skills/huge/SKILL.md' && i.issue === 'too-large'))
    const archiveRow = f.home.read((rd) => rd.getPath('archive/old/SKILL.md'))
    assert.equal(archiveRow?.kind, 'archive')
    assert.equal(archiveRow?.skillId, 'old')
    // R01 regression: prefix query works for normal, nested and unicode prefixes.
    assert.equal(f.home.read((rd) => rd.listPaths({ prefix: 'skills/s000/' })).length, 1)
    assert.equal(f.home.read((rd) => rd.listPaths({ prefix: 'skills/😀/' })).length, 1)
    assert.equal(f.home.read((rd) => rd.listPaths({ prefix: 'skills/' })).length, 251)
    // A second full sync is clean (no re-import/re-issues beyond unknown/huge).
    const r2 = await f.home.syncExternal({ scope: 'all', mode: 'fast', maxItems: 5000 })
    assert.deepEqual(r2.imported, [])
    assert.deepEqual(r2.skipped, [])
  } finally {
    await f.close()
    cleanup(f.dir)
  }
})

test('gc archive prune refuses a symlinked archive dir (never unlinks outside home)', async () => {
  const f = await makeHome('gc-archive-symlink')
  try {
    await f.home.open()
    const archive = 'archive/evil/SKILL.md'
    await f.home.apply(customPlan([{ op: 'write', path: archive, pathKind: 'archive', skillId: 'evil', content: { hash: sha256Hex('archived'), kind: 'archive', text: 'archived' }, expectedBefore: null }]))
    const outside = join(f.dir, 'outside')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'SKILL.md'), 'outside-data')
    const archiveDir = join(f.paths.skillsRoot, '.archive', 'evil')
    rmSync(archiveDir, { recursive: true, force: true })
    symlinkDir(outside, archiveDir)
    f.setNow(f.now() + 400 * 24 * 60 * 60 * 1000)
    const gc = await f.home.gc({ archiveRetention: 'prune', archiveRetentionDays: 365, skillVersionKeep: 20 })
    assert.equal(gc.deletedArchivePaths, 0)
    assert.equal(gc.archiveKept, 1)
    assert.equal(readFileSync(join(outside, 'SKILL.md'), 'utf8'), 'outside-data')
    assert.equal(f.home.read((rd) => rd.getPath(archive))?.deleted, false)
  } finally {
    await f.close()
  }
})
