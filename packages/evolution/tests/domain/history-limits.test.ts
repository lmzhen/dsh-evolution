import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { HistoryService } from '../../src/domain/history.ts'
import { validatePlanShape, type TxPlan } from '../../src/kernel/plan.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { makeFixture, type Fixture } from './write-fixture.ts'

function writePlan(f: Fixture, id: string, text: string, before: string | null): TxPlan {
  return validatePlanShape({
    kind: 'test', actor: { type: 'user', id: 'u1' }, title: `write ${id}`, rationale: 'history-limit test', baseRevision: f.home.revision(), inputs: [],
    ops: [{ op: 'write', path: `skills/${id}/SKILL.md`, pathKind: 'skill', content: { hash: sha256Hex(text), kind: 'skill', text }, expectedBefore: before }],
    events: [], preview: { files: [] }, policy: { requiresApproval: false },
  })
}

test('history/versions/restore stay correct for early skills after >500 content A transactions (R07)', async () => {
  const f = await makeFixture()
  const home = f.home
  const history = new HistoryService(home)
  try {
    // s0 gets two versions; then 500 other skills are written so s0's transactions fall outside the old 500-tx window.
    await home.apply(writePlan(f, 's0', 'v1', null))
    for (let i = 1; i <= 500; i++) await home.apply(writePlan(f, `s${i}`, `v-${i}`, null))
    const v2 = await home.apply(writePlan(f, 's0', 'v2', sha256Hex('v1')))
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
    assert.throws(() => history.buildRestorePlan({ skillId: 's1', unit: v2.txId, actor: { type: 'user' } }), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'UNDO_UNAVAILABLE' && e.params?.reason === 'unit-not-for-skill')
    // Restore the early version across the >500-tx gap.
    const rp = history.buildRestorePlan({ skillId: 's0', to: versions[1]!.version, actor: { type: 'user' } })
    assert.equal(rp.kind, 'plan')
    await home.apply(rp.plan!)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 's0', 'SKILL.md'), 'utf8'), 'v1')
  } finally {
    await f.close()
  }
})

test('restore by version reaches content older than the visible 500-version window', async () => {
  const f = await makeFixture()
  const home = f.home
  const history = new HistoryService(home)
  try {
    let first = 0
    let previous: string | null = null
    for (let i = 0; i <= 500; i += 1) {
      const text = `window-${i}`
      await home.apply(writePlan(f, 'window', text, previous))
      if (i === 0) first = history.versions({ skillId: 'window' })[0]!.version
      previous = sha256Hex(text)
    }
    assert.equal(history.versions({ skillId: 'window', limit: 500 }).some((v) => v.version === first), false)
    const restore = history.buildRestorePlan({ skillId: 'window', to: first, actor: { type: 'user' } })
    assert.equal(restore.kind, 'plan')
    await home.apply(restore.plan!)
    assert.equal(readFileSync(join(f.paths.skillsRoot, 'window', 'SKILL.md'), 'utf8'), 'window-0')
  } finally {
    await f.close()
  }
})
