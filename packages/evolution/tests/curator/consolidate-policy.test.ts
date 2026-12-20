/**
 * `skill.consolidate` — the single-TxPlan umbrella consolidation (DCR-G3-1): the curator builder +
 * the WritePolicy rule share one recompute. Covers the applied atomic write (target writes + all
 * source archives in one A tx), whole-tx undo, reference mode, support re-homing, stale/state
 * drift, tampered plans, model evidence, pin/marker protection, approval staging + decide replay
 * (`PROPOSAL_STALE`), and the typed build refusals.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { archivedText, makeFixture, rawWrite, rejectsWith, skillMd, MODEL, USER, type Fixture } from '../domain/write-fixture.ts'
import { buildConsolidateTxPlan } from '../../src/domain/curator/consolidate.ts'
import { HistoryService } from '../../src/domain/history.ts'
import type { TxPlan } from '../../src/kernel/plan.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { txPlanBlobs } from '../../src/change/legacy-txplan.ts'

async function seed(f: Fixture): Promise<void> {
  await rawWrite(f, 'skills/umbrella/SKILL.md', skillMd('umbrella', 'Umbrella body.'))
  await rawWrite(f, 'skills/src-a/SKILL.md', skillMd('src-a', 'Lesson A: run the build twice.'))
  await rawWrite(f, 'skills/src-b/SKILL.md', skillMd('src-b', 'Lesson B: verify the output.'))
}

function build(f: Fixture, over: { target?: string; sources?: string[]; mode?: 'append' | 'reference'; referenceRewrite?: 'off' | 'plan' | 'apply'; actor?: { type: 'user' | 'session' | 'system'; id?: string }; origin?: 'command' | 'background_review' | 'system'; allowBundled?: boolean } = {}): TxPlan {
  const built = buildConsolidateTxPlan(f.host, {
    target: over.target ?? 'umbrella',
    sources: over.sources ?? ['src-a'],
    ...(over.mode === undefined ? {} : { mode: over.mode }),
    ...(over.referenceRewrite === undefined ? {} : { referenceRewrite: over.referenceRewrite }),
    actor: over.actor ?? { type: 'user', id: 'u1' },
    origin: over.origin ?? 'command',
    ...(over.allowBundled === undefined ? {} : { allowBundled: over.allowBundled }),
  })
  if (!built.ok) return assert.fail(`build failed: ${built.code} ${built.message}`)
  return built.plan
}

test('D-03 validatePlan authorizes transient plan blobs without writing them', async () => {
  const f = await makeFixture()
  try {
    await seed(f)
    const plan = build(f, { sources: ['src-a', 'src-b'] })
    const blobs = txPlanBlobs(plan).filter((item) => f._vault.readBlob(item.blob) === null)
    assert.ok(blobs.length > 0)
    const validated = f.home.validatePlan(plan)
    assert.deepEqual(validated, { ok: true, issues: [] })
    for (const item of blobs) assert.equal(f._vault.readBlob(item.blob), null)
  } finally {
    await f.close()
  }
})

test('append apply: one atomic A tx writes the target, archives all sources with .archive-name/.archive-reason, deletes live paths; whole-tx undo restores both sides', async () => {
  const f = await makeFixture()
  try {
    await seed(f)
    const plan = build(f, { sources: ['src-a', 'src-b'] })
    assert.equal(plan.kind, 'skill.consolidate')
    assert.equal(plan.meta?.consolidate !== undefined, true)
    const validated = f.home.validatePlan(plan)
    assert.deepEqual(validated, { ok: true, issues: [] })
    const receipt = await f.home.apply(plan)
    assert.equal(receipt.class, 'A')
    assert.equal(receipt.kind, 'skill.consolidate')
    assert.equal(receipt.events.some((e) => e.type === 'curator.action' && e.payload.action === 'consolidate'), true)
    assert.equal(receipt.events.filter((e) => e.type === 'skill.changed' && e.payload.action === 'archived').length, 2)
    assert.equal(receipt.events.some((e) => e.type === 'skill.changed' && e.payload.action === 'updated' && e.payload.skillId === 'umbrella'), true)
    // Target body carries both appended sections.
    const body = f.skill.read('umbrella') ?? ''
    assert.match(body, /consolidated from src-a/)
    assert.match(body, /consolidated from src-b/)
    assert.match(body, /Lesson A: run the build twice\./)
    // Sources are gone from the live tree and present in archive packages.
    assert.equal(f.skill.read('src-a'), null)
    assert.equal(f.skill.read('src-b'), null)
    const archivePaths = f.home.read((reader) => reader.listPaths({ kind: 'archive' }).map((row) => row.path))
    assert.ok(archivePaths.includes('archive/src-a/SKILL.md'))
    assert.ok(archivePaths.includes('archive/src-a/.archive-name'))
    assert.ok(archivePaths.includes('archive/src-b/SKILL.md'))
    const reason = archivedText(f, 'src-a', '.archive-reason')
    assert.match(reason ?? '', /Consolidated into umbrella/)
    assert.equal(archivedText(f, 'src-a', '.archive-name'), 'src-a\n')
    // Exactly one content tx with this kind (atomic: target + archives in the same tx).
    const txs = f.home.read((reader) => reader.listTx({ kind: 'skill.consolidate', limit: 10 }))
    assert.equal(txs.length, 1)
    // Whole-tx undo: target back to before, both sources restored, archive rows removed.
    const history = new HistoryService(f.home)
    const undo = history.buildUndoPlan({ txId: receipt.txId, actor: USER })
    assert.equal(undo.kind, 'plan')
    if (undo.kind !== 'plan') return
    const undoReceipt = await f.home.apply(undo.plan)
    assert.equal(undoReceipt.kind, 'undo')
    assert.equal(f.skill.read('umbrella'), skillMd('umbrella', 'Umbrella body.'))
    assert.equal(f.skill.read('src-a'), skillMd('src-a', 'Lesson A: run the build twice.'))
    assert.equal(f.skill.read('src-b'), skillMd('src-b', 'Lesson B: verify the output.'))
    assert.equal(f.home.read((reader) => reader.listPaths({ kind: 'archive' }).length), 0)
  } finally {
    await f.close()
  }
})

test('append re-homes a cited support file and rewrites the body reference (referenceRewrite=apply); an uncited support file stays in the archived package', async () => {
  const f = await makeFixture()
  try {
    await rawWrite(f, 'skills/umbrella/SKILL.md', skillMd('umbrella', 'Umbrella body.'))
    await rawWrite(f, 'skills/src-a/SKILL.md', skillMd('src-a', 'See [guide](references/guide.md) before running.'))
    await rawWrite(f, 'skills/src-a/references/guide.md', 'Guide content.\n')
    await rawWrite(f, 'skills/src-a/references/unused.md', 'Never cited.\n')
    const plan = build(f, { sources: ['src-a'], referenceRewrite: 'apply' })
    const receipt = await f.home.apply(plan)
    assert.equal(receipt.kind, 'skill.consolidate')
    // The cited guide is re-homed under the target and the appended body still points at it.
    assert.equal(f.skill.readSupport('umbrella', 'references/guide.md'), 'Guide content.\n')
    assert.match(f.skill.read('umbrella') ?? '', /references\/guide\.md/)
    // The uncited file stays with the archived package (recoverable), not orphaned into the target.
    assert.equal(f.skill.readSupport('umbrella', 'references/unused.md'), null)
    assert.equal(archivedText(f, 'src-a', 'references/unused.md'), 'Never cited.\n')
    assert.equal(f.skill.readSupport('src-a', 'references/guide.md'), null)
  } finally {
    await f.close()
  }
})

test('append with a support rewrite under the default policy "plan" refuses; reference mode demotes the source body to references/<source>.md', async () => {
  const f = await makeFixture()
  try {
    await rawWrite(f, 'skills/umbrella/SKILL.md', skillMd('umbrella', 'Umbrella body.'))
    await rawWrite(f, 'skills/src-a/SKILL.md', skillMd('src-a', 'See [guide](references/guide.md).'))
    await rawWrite(f, 'skills/src-a/references/guide.md', 'Guide content.\n')
    const refused = buildConsolidateTxPlan(f.host, { target: 'umbrella', sources: ['src-a'], mode: 'append', actor: USER, origin: 'command' })
    assert.equal(refused.ok, false)
    if (refused.ok) return
    assert.equal(refused.code, 'SKILL_INVALID')
    assert.match(refused.message, /re-home|合并被拒绝/)
    // Reference mode: the source body is demoted into the umbrella's references/ and the umbrella gets a pointer block.
    const plan = build(f, { sources: ['src-a'], mode: 'reference', referenceRewrite: 'apply' })
    const receipt = await f.home.apply(plan)
    assert.equal(receipt.kind, 'skill.consolidate')
    const demoted = f.skill.readSupport('umbrella', 'references/src-a.md')
    assert.notEqual(demoted, null)
    assert.match(demoted ?? '', /demoted from src-a/)
    // The demoted file sits in `references/`, so its citation is rewritten relative to that dir (same-dir `guide.md`).
    assert.match(demoted ?? '', /See \[guide\]\(guide\.md\)/)
    assert.match(f.skill.read('umbrella') ?? '', /> 详见 references\/src-a\.md/)
    assert.equal(f.skill.readSupport('umbrella', 'references/guide.md'), 'Guide content.\n')
    assert.equal(f.skill.read('src-a'), null)
    assert.notEqual(archivedText(f, 'src-a', 'SKILL.md'), null)
  } finally {
    await f.close()
  }
})

test('build refusals: invalid/self/missing names and missing skills are typed, never a partial plan', async () => {
  const f = await makeFixture()
  try {
    await seed(f)
    const self = buildConsolidateTxPlan(f.host, { target: 'umbrella', sources: ['umbrella'], actor: USER, origin: 'command' })
    assert.equal(self.ok, false)
    if (!self.ok) assert.equal(self.code, 'SKILL_INVALID')
    const badName = buildConsolidateTxPlan(f.host, { target: 'umbrella', sources: ['Bad Name'], actor: USER, origin: 'command' })
    assert.equal(badName.ok, false)
    const badTarget = buildConsolidateTxPlan(f.host, { target: 'Nope', sources: ['src-a'], actor: USER, origin: 'command' })
    assert.equal(badTarget.ok, false)
    if (!badTarget.ok) assert.equal(badTarget.code, 'SKILL_INVALID')
    const missing = buildConsolidateTxPlan(f.host, { target: 'umbrella', sources: ['ghost'], actor: USER, origin: 'command' })
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.code, 'SKILL_NOT_FOUND')
    const missingTarget = buildConsolidateTxPlan(f.host, { target: 'ghost', sources: ['src-a'], actor: USER, origin: 'command' })
    assert.equal(missingTarget.ok, false)
    if (!missingTarget.ok) assert.equal(missingTarget.code, 'SKILL_NOT_FOUND')
  } finally {
    await f.close()
  }
})

test('state drift: target changed after planning -> STALE; a stored proposal whose source changed -> PROPOSAL_STALE on decide (no partial apply)', async () => {
  // Auto path (approval off): target changes after plan build -> the baseline check is STALE.
  const f = await makeFixture()
  try {
    await seed(f)
    const plan = build(f, { sources: ['src-a'] })
    assert.equal(plan.policy.requiresApproval, false)
    await rawWrite(f, 'skills/umbrella/SKILL.md', skillMd('umbrella', 'Umbrella body changed.'))
    await rejectsWith(() => f.home.apply(plan), 'STALE')
  } finally {
    await f.close()
  }
  // Proposed path (approval on): source changes after propose -> decide replay reports
  // PROPOSAL_STALE and marks the proposal stale; nothing is half-applied.
  const f2 = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    await seed(f2)
    const proposed = build(f2, { sources: ['src-a'], actor: USER, origin: 'command' })
    assert.equal(proposed.policy.requiresApproval, true, 'evolution-approval.enabled + stageForeground stages the plan')
    const view = await f2.home.propose(proposed)
    assert.equal(view.status, 'pending')
    await rawWrite(f2, 'skills/src-a/SKILL.md', skillMd('src-a', 'Lesson A changed after staging.'))
    const err = await rejectsWith(() => f2.home.decide(view.proposalId, 'approve', USER), 'PROPOSAL_STALE')
    assert.equal(err.params.proposalId, view.proposalId)
    const after = f2.home.read((reader) => reader.getProposal(view.proposalId))
    assert.equal(after?.status, 'stale')
    assert.ok(after?.plan !== null, 'stale proposals retain their plan for approval.restage')
    assert.equal(f2.skill.read('umbrella'), skillMd('umbrella', 'Umbrella body.'))
    assert.equal(f2.skill.read('src-a'), skillMd('src-a', 'Lesson A changed after staging.'))
    assert.equal(f2.home.read((reader) => reader.listPaths({ kind: 'archive' }).length), 0)
  } finally {
    await f2.close()
  }
})

test('approval: a staged consolidate plan applies on operator approve and its writes are recorded via the tx (same plan, same tx)', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    await seed(f)
    const plan = build(f, { sources: ['src-a'], actor: USER, origin: 'command' })
    assert.equal(plan.policy.requiresApproval, true)
    // No auto apply while approval is required.
    await rejectsWith(() => f.home.apply(plan), 'APPROVAL_REQUIRED')
    const proposed = await f.home.propose(plan)
    assert.equal(proposed.status, 'pending')
    const decided = await f.home.decide(proposed.proposalId, 'approve', USER)
    assert.equal(decided.status, 'applied')
    assert.notEqual(decided.appliedTx, null)
    assert.equal(f.skill.read('src-a'), null)
    assert.match(f.skill.read('umbrella') ?? '', /Lesson A/)
    const tx = f.home.read((reader) => reader.getTx(decided.appliedTx as string))
    assert.equal(tx?.kind, 'skill.consolidate')
  } finally {
    await f.close()
  }
})

test('WP8 consolidate allowBundled projection permits system pruning of bundled sources but not without capability', async () => {
  const f = await makeFixture()
  try {
    await seed(f)
    await rawWrite(f, 'markers/src-a/.bundled', '')
    const denied = build(f, { actor: { type: 'system', id: 'curator' }, origin: 'system' })
    await rejectsWith(() => f.home.apply(denied), 'PROTECTED')
    assert.equal(f.skill.read('src-a') !== null, true)
    const allowed = build(f, { actor: { type: 'system', id: 'curator' }, origin: 'system', allowBundled: true })
    const receipt = await f.home.apply(allowed)
    assert.equal(receipt.kind, 'skill.consolidate')
    assert.equal(f.skill.read('src-a'), null)
    assert.match(f.skill.read('umbrella') ?? '', /Lesson A/)
  } finally { await f.close() }
})
