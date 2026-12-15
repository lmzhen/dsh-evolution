import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HistoryService } from '../../src/domain/history.ts'
import { HomeKernel } from '../../src/kernel/home.ts'
import { createInMemoryLockPort } from '../../src/kernel/lock.ts'
import { validatePlanShape, type TxPlan } from '../../src/kernel/plan.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { resolveHomePaths } from '../../src/shared/paths.ts'

const ROOT = join(tmpdir(), 'evolution-history-tests')

function writePlan(id: string, text: string, before: string | null): TxPlan {
  return validatePlanShape({
    kind: 'test', actor: { type: 'user', id: 'u1' }, title: `write ${id}`, rationale: 'history-limit test', baseRevision: 0, inputs: [],
    ops: [{ op: 'write', path: `skills/${id}/SKILL.md`, pathKind: 'skill', content: { hash: sha256Hex(text), kind: 'skill', text }, expectedBefore: before }],
    events: [], preview: { files: [] }, policy: { requiresApproval: false },
  })
}

test('history/versions/restore stay correct for early skills after >500 content A transactions (R07)', async () => {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'history-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => ++clock })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  const history = new HistoryService(home)
  try {
    await home.open()
    // s0 gets two versions; then 500 other skills are written so s0's transactions fall outside the old 500-tx window.
    await home.apply(writePlan('s0', 'v1', null))
    for (let i = 1; i <= 500; i++) await home.apply(writePlan(`s${i}`, `v-${i}`, null))
    const v2 = await home.apply(writePlan('s0', 'v2', sha256Hex('v1')))
    assert.equal(home.read((rd) => rd.listTx({ class: 'A', limit: 1000 }).length), 502)
    const versions = history.versions({ skillId: 's0' })
    assert.equal(versions.length, 2)
    assert.deepEqual(versions.map((v) => v.hash), [sha256Hex('v2'), sha256Hex('v1')])
    const h = history.history({ skillId: 's0' })
    assert.equal(h.items.length, 2)
    assert.ok(h.items.some((i) => i.hash === sha256Hex('v1')))
    // Undo of the newest write resolves without the 500-tx cap (current content == v2).
    const up = history.buildUndoPlan({ txId: v2.txId, actor: { type: 'user' } })
    assert.equal(up.kind, 'plan')
    // Restore the early version across the >500-tx gap.
    const rp = history.buildRestorePlan({ skillId: 's0', to: versions[1]!.version, actor: { type: 'user' } })
    assert.equal(rp.kind, 'plan')
    await home.apply(rp.plan!)
    assert.equal(readFileSync(join(paths.skillsRoot, 's0', 'SKILL.md'), 'utf8'), 'v1')
  } finally {
    await home.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 })
  }
})

test('R12: GC keeps the run root tx while a retained undo tx references it via undo_of', async () => {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'gc-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => ++clock })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  const history = new HistoryService(home)
  try {
    await home.open()
    const owner = { instanceId: home.instanceId, pid: process.pid }
    const claim = await home.run.claim({ kind: 'merge.author', key: 'r', owner, ttlMs: 60_000 })
    // Run tx T1 writes a support file; 21 content edits to the same skill push T1's unit out of keep=20.
    const t1 = await home.apply(validatePlanShape({
      kind: 'test', actor: { type: 'user', id: 'u1' }, title: 'support', rationale: 'r', baseRevision: 0, inputs: [],
      ops: [{ op: 'write', path: 'skills/demo/references/r.md', pathKind: 'support', content: { hash: sha256Hex('ref1'), kind: 'support', text: 'ref1' }, expectedBefore: null }],
      events: [], preview: { files: [] }, policy: { requiresApproval: false },
    }), { runId: claim.runId })
    let prev: string | null = null
    for (let i = 0; i < 21; i++) {
      const text = `body-${i}`
      await home.apply(writePlan('demo', text, prev))
      prev = sha256Hex(text)
    }
    const up = history.buildUndoPlan({ txId: t1.txId, actor: { type: 'user' } })
    assert.equal(up.kind, 'plan')
    const u1 = await home.apply(up.plan!)
    assert.equal(home.read((rd) => rd.getTx(u1.txId))?.undoOf, t1.txId)
    clock += 100 * 24 * 60 * 60 * 1000
    await home.gc({ skillVersionKeep: 20, txOpRetentionDays: 90, eventRetentionDays: 90, txRetentionDays: 90, runRetentionDays: 90 })
    assert.notEqual(home.read((rd) => rd.getTx(t1.txId)), null)
    assert.equal(home.read((rd) => rd.getTx(u1.txId))?.undoOf, t1.txId)
    assert.equal(history.history({ runId: claim.runId! }).items.length, 1)
  } finally {
    await home.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 })
  }
})
