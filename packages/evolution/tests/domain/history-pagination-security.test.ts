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

const ROOT = join(tmpdir(), 'evolution-history-security')

function plan(id: string, text: string, before: string | null, meta?: Record<string, unknown>): TxPlan {
  return validatePlanShape({
    kind: 'test', actor: { type: 'user', id: 'u1' }, title: `write ${id}`, rationale: 'test', baseRevision: 0, inputs: [],
    ops: [{ op: 'write', path: `skills/${id}/SKILL.md`, pathKind: 'skill', content: { hash: sha256Hex(text), kind: 'skill', text }, expectedBefore: before }],
    events: [], preview: { files: [] }, policy: { requiresApproval: false }, ...(meta ? { meta } : {}),
  })
}

test('history cursor paginates multiple ops in the same tx (R14) and builtin plans reject forged mode/events/undo_of (R15)', async () => {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'sec-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort(), now: () => ++clock })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  const history = new HistoryService(home)
  try {
    await home.open()
    // One tx with two ops: pagination must not lose the second op of the same rev.
    const twoOps = validatePlanShape({
      kind: 'test', actor: { type: 'user', id: 'u1' }, title: 'two', rationale: 'test', baseRevision: 0, inputs: [],
      ops: [
        { op: 'write', path: 'skills/a/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex('a1'), kind: 'skill', text: 'a1' }, expectedBefore: null },
        { op: 'write', path: 'skills/b/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex('b1'), kind: 'skill', text: 'b1' }, expectedBefore: null },
      ],
      events: [], preview: { files: [] }, policy: { requiresApproval: false },
    })
    await home.apply(twoOps)
    const p1 = history.history({ limit: 1 })
    assert.equal(p1.items.length, 1)
    assert.ok(p1.nextCursor !== null)
    const p2 = history.history({ limit: 1, cursor: p1.nextCursor! })
    assert.equal(p2.items.length, 1)
    assert.deepEqual([p1.items[0]!.path, p2.items[0]!.path].sort(), ['skills/a/SKILL.md', 'skills/b/SKILL.md'])
    assert.equal(p2.nextCursor, null)
    assert.throws(() => history.history({ cursor: 'not-a-cursor' }), (e: { code?: string }) => e.code === 'PLAN_INVALID')

    // Restore plan: forged mode/events must be rejected; genuine derived plan applies.
    await home.apply(plan('s0', 'v1', null))
    const r2 = await home.apply(plan('s0', 'v2', sha256Hex('v1')))
    const s0Versions = history.versions({ skillId: 's0' })
    const oldVersion = s0Versions[s0Versions.length - 1]!.version
    const restore = history.buildRestorePlan({ skillId: 's0', to: oldVersion, actor: { type: 'user' } })
    assert.equal(restore.kind, 'plan')
    const forgedMode = JSON.parse(JSON.stringify(restore.plan)) as TxPlan
    ;(forgedMode.ops[0] as { mode?: number }).mode = 0o777
    await assert.rejects(() => home.apply(forgedMode), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.reason === 'builtin-mode-mismatch')
    const forgedEvents = JSON.parse(JSON.stringify(restore.plan)) as TxPlan
    forgedEvents.events.push({ type: 'merge.applied', payload: { forged: true } })
    await assert.rejects(() => home.apply(forgedEvents), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.reason === 'builtin-events-mismatch')
    await home.apply(restore.plan!)
    assert.equal(readFileSync(join(paths.skillsRoot, 's0', 'SKILL.md'), 'utf8'), 'v1')

    // Undo plan: forged events rejected.
    await home.apply(plan('s0', 'v3', sha256Hex('v1')))
    const latest = home.read((rd) => rd.listTx({ class: 'A', limit: 1 }))[0]!
    const undoOk = history.buildUndoPlan({ txId: latest.txId, actor: { type: 'user' } })
    assert.equal(undoOk.kind, 'plan')
    const forgedUndo = JSON.parse(JSON.stringify(undoOk.plan)) as TxPlan
    forgedUndo.events.push({ type: 'merge.applied', payload: { forged: true } })
    await assert.rejects(() => home.apply(forgedUndo), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.reason === 'builtin-events-mismatch')

    // An ordinary plan cannot forge tx.undo_of; only kind='undo' may set it.
    const ordinary = await home.apply(plan('forge', 'x', null, { undoOf: r2.txId }))
    assert.equal(home.read((rd) => rd.getTx(ordinary.txId))?.undoOf, null)
  } finally {
    await home.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 })
  }
})
