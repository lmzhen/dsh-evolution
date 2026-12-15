import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { HomeKernel } from '../../src/kernel/home.ts'
import { createInMemoryLockPort, LockReleaseError, type LockPort } from '../../src/kernel/lock.ts'
import { validatePlanShape, type TxPlan } from '../../src/kernel/plan.ts'
import { openHomeDb } from '../../src/kernel/db.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { resolveHomePaths } from '../../src/shared/paths.ts'

const ROOT = join(tmpdir(), 'evolution-review-p2')
function tempDir(prefix: string): string {
  mkdirSync(ROOT, { recursive: true })
  return mkdtempSync(join(ROOT, `${prefix}-`))
}
function cleanup(dir: string): void {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 }) } catch { /* ignore */ }
}
function writePlan(text: string, before: string | null, extra: Partial<TxPlan> = {}, contentMode?: number): TxPlan {
  return validatePlanShape({
    kind: 'test', actor: { type: 'user', id: 'u1' }, title: 'write', rationale: 'test', baseRevision: 0, inputs: [],
    ops: [{ op: 'write', path: 'skills/demo/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex(text), kind: 'skill', text, ...(contentMode !== undefined ? { mode: contentMode } : {}) }, expectedBefore: before }],
    events: [], preview: { files: [] }, policy: { requiresApproval: false }, ...extra,
  })
}

test('R16 conflict finalize returns materialized partial + MATERIALIZE_CONFLICT; R24 content.mode honored', async () => {
  const dir = tempDir('r16')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  let raced = false
  const home = new HomeKernel({
    paths, lock: createInMemoryLockPort(), now: () => ++clock,
    fault: (point) => {
      if (point === 'apply.before-commit' && !raced) {
        raced = true
        mkdirSync(join(paths.skillsRoot, 'demo'), { recursive: true })
        writeFileSync(join(paths.skillsRoot, 'demo', 'SKILL.md'), 'race-external')
      }
    },
  })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    const r = await home.apply(writePlan('v1', null))
    assert.equal(r.materialized, 'partial')
    assert.ok(r.warnings.some((w) => w.code === 'MATERIALIZE_CONFLICT'))
    assert.equal(readFileSync(join(paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'race-external')
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 0)
    // R24: content.mode is honored when op.mode is absent.
    const r2 = await home.apply(validatePlanShape({
      kind: 'test', actor: { type: 'user', id: 'u1' }, title: 'mode', rationale: 'test', baseRevision: 0, inputs: [],
      ops: [{ op: 'write', path: 'skills/mode/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex('m'), kind: 'skill', text: 'm', mode: 0o755 }, expectedBefore: null }],
      events: [], preview: { files: [] }, policy: { requiresApproval: false },
    }))
    assert.equal(r2.materialized, 'done')
    assert.equal(home.read((rd) => rd.getPath('skills/mode/SKILL.md'))?.mode, 0o755)
  } finally {
    await home.close()
    cleanup(dir)
  }
})

test('R17 backup path safety; R18 pruneUnknown; R19 stale temp/trash cleanup', async () => {
  const dir = tempDir('r17')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => ++clock })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    await home.apply(writePlan('v1', null))
    // R17: backups inside managed roots / the live DB are refused before touching disk.
    await assert.rejects(() => home.backupTo(join(paths.skillsRoot, 'demo', 'backup.db')), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.reason === 'backup-inside-managed')
    await assert.rejects(() => home.backupTo(paths.dbFile), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.reason === 'backup-inside-managed')
    assert.equal(existsSync(join(paths.skillsRoot, 'demo', 'backup.db')), false)
    const ok = await home.backupTo(join(dir, 'backups', 'home.db'))
    assert.equal(ok.quickCheck, true)
    assert.equal(existsSync(join(dir, 'backups', 'home.db')), true)
    // R19: stale internal temp/trash files are removed by heal.
    const staleTrash = join(paths.skillsRoot, 'demo', 'SKILL.md.evolution-trash-dead')
    const staleTmp = join(paths.skillsRoot, 'demo', 'x.evolution-tmp-dead')
    writeFileSync(staleTrash, 't')
    writeFileSync(staleTmp, 't')
    await home.rebuildMaterialized({ mode: 'missing' })
    assert.equal(existsSync(staleTrash), false)
    assert.equal(existsSync(staleTmp), false)
    // R18: pruneUnknown removes untracked files and reports them; tracked files stay.
    const junk = join(paths.skillsRoot, 'demo', 'junk.txt')
    writeFileSync(junk, 'untracked')
    mkdirSync(join(paths.skillsRoot, 'orphan'), { recursive: true })
    writeFileSync(join(paths.skillsRoot, 'orphan', 'stray.txt'), 'stray')
    const rb = await home.rebuildMaterialized({ mode: 'missing', pruneUnknown: true })
    assert.ok(rb.unknown.includes('skills/demo/junk.txt'))
    assert.ok(rb.unknown.includes('skills/orphan/stray.txt'))
    assert.equal(existsSync(junk), false)
    assert.equal(existsSync(join(paths.skillsRoot, 'orphan', 'stray.txt')), false)
    assert.equal(readFileSync(join(paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'v1')
  } finally {
    await home.close()
    cleanup(dir)
  }
})

test('R20 state reserved meta keys and invalid usage window are rejected', async () => {
  const dir = tempDir('r20')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => ++clock })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    for (const key of ['created_at', 'migration.info', 'migration.legacy_map', 'approval.executed']) {
      await assert.rejects(() => home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key, value: 'x' }] }), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.reason === 'reserved-meta-key', key)
    }
    await assert.rejects(() => home.state({ kind: 'usage.bump', actor: { type: 'user' }, usage: [{ key: 'skill:demo', window: 123 as unknown as string, count: 1 }] }), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.reason === 'usage-window')
    const ok = await home.state({ kind: 'usage.bump', actor: { type: 'user' }, usage: [{ key: 'skill:demo', count: 1 }] })
    assert.equal(ok.rev > 0, true)
  } finally {
    await home.close()
    cleanup(dir)
  }
})

test('R21 foreign DB is rejected without changing its journal mode or header', () => {
  const dir = tempDir('r21')
  const file = join(dir, 'foreign.db')
  try {
    const raw = new DatabaseSync(file)
    raw.exec('CREATE TABLE t (x TEXT)')
    raw.exec('INSERT INTO t VALUES (\'a\')')
    const beforeMode = String((raw.prepare('PRAGMA journal_mode').get() as { journal_mode?: string }).journal_mode)
    assert.equal(beforeMode, 'delete')
    raw.close()
    assert.throws(() => openHomeDb(file), (e: { code?: string }) => e.code === 'HOME_DB_FOREIGN')
    const check = new DatabaseSync(file)
    const afterMode = String((check.prepare('PRAGMA journal_mode').get() as { journal_mode?: string }).journal_mode)
    check.close()
    assert.equal(afterMode, 'delete')
  } finally {
    cleanup(dir)
  }
})

test('R13 external import stores the real file mtime/size (stat fast path matches)', async () => {
  const dir = tempDir('r13')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => ++clock })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    await home.apply(writePlan('v1', null))
    const target = join(paths.skillsRoot, 'demo', 'SKILL.md')
    writeFileSync(target, 'external')
    const sync = await home.syncExternal({ scope: 'paths', paths: ['skills/demo/SKILL.md'], mode: 'hash' })
    assert.deepEqual(sync.imported, ['skills/demo/SKILL.md'])
    const row = home.read((rd) => rd.getPath('skills/demo/SKILL.md'))!
    const st = statSync(target)
    assert.equal(row.diskSize, st.size)
    assert.ok(row.diskMtimeMs !== null && Math.abs(row.diskMtimeMs - st.mtimeMs) <= 1.5)
  } finally {
    await home.close()
    cleanup(dir)
  }
})

test('R22 commit-aware non-apply operations: claim/state/heal/gc return committed results when release fails', async () => {
  const dir = tempDir('r22')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  const inner = createInMemoryLockPort()
  let failRelease = false
  const port: LockPort = {
    async withLock<T>(anchor, opts, fn): Promise<T> {
      const r = await inner.withLock(anchor, opts, fn)
      if (failRelease) throw new LockReleaseError({ simulated: true })
      return r
    },
    async tryRepairOwnStaleLock() { return 'absent' },
  }
  let clock = 1_700_000_000_000
  const home = new HomeKernel({ paths, lock: port, now: () => ++clock })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    failRelease = true
    const owner = { instanceId: home.instanceId, pid: process.pid }
    const claim = await home.run.claim({ kind: 'maintain', key: 'k', owner, ttlMs: 60_000 })
    assert.equal(claim.claimed, true)
    assert.ok(claim.runId)
    const st = await home.state({ kind: 'usage.bump', actor: { type: 'user' }, usage: [{ key: 'skill:demo', count: 2 }] })
    assert.ok(st.rev > 0)
    const heal = await home.heal()
    assert.equal(heal.rev > 0, true)
    const gc = await home.gc()
    assert.equal(gc.rev > 0, true)
    failRelease = false
    assert.equal(home.read((rd) => rd.getRun(claim.runId!))?.status, 'running')
    assert.equal(home.read((rd) => rd.getUsage({ prefix: 'skill:' }))[0]!.count, 2)
  } finally {
    failRelease = false
    await home.close()
    cleanup(dir)
  }
})

test('fault at finalize.before-commit keeps dirty; reopen heal finalizes without re-running the A tx', async () => {
  const dir = tempDir('fault-finalize')
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  let crashed = false
  const home = new HomeKernel({
    paths, lock: createInMemoryLockPort(), now: () => ++clock,
    fault: (point) => { if (point === 'finalize.before-commit' && !crashed) { crashed = true; throw new Error('fault-finalize') } },
  })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  try {
    await home.open()
    const r = await home.apply(writePlan('v1', null))
    assert.equal(r.materialized, 'partial')
    assert.ok(r.warnings.some((w) => w.code === 'MATERIALIZE_PENDING'))
    assert.equal(home.read((rd) => rd.quickStats()).dirty, 1)
    const revBefore = home.read((rd) => rd.revision())
    await home.close()
    const home2 = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => ++clock })
    home2.registerPlanHandler({ kind: 'test', validate() {} })
    await home2.open()
    assert.equal(home2.read((rd) => rd.quickStats()).dirty, 0)
    const row = home2.read((rd) => rd.getPath('skills/demo/SKILL.md'))!
    assert.equal(row.materializedHash, sha256Hex('v1'))
    assert.ok(home2.read((rd) => rd.revision()) >= revBefore)
    assert.equal(readFileSync(join(paths.skillsRoot, 'demo', 'SKILL.md'), 'utf8'), 'v1')
    // Only one content A tx exists (A tx not re-run; heal only finalized).
    assert.equal(home2.read((rd) => rd.listTx({ class: 'A' })).length, 1)
    await home2.close()
  } finally {
    cleanup(dir)
  }
})
