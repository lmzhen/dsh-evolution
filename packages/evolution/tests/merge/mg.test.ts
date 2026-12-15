/**
 * Regression coverage for the 04-merge audit findings that map onto the 1.0 design:
 *  - MG-14: candidate identity comes from the DB skill id (directory/registry name), never the
 *    frontmatter `name`; frontmatter mismatches cannot drop or misroute candidates.
 *  - MG-01/02/05/13: no pair ledger, unit journal, staging tree or recovery index exists — the
 *    in-memory authoring stage leaves no on-disk state, authoring failure leaves no row/proposal,
 *    and re-running is always safe.
 *  - MG-09: a missing body is a typed SKILL_NOT_FOUND, never a forged empty body.
 *  - MG-23: protectionUnknown is excluded fail-closed (pure admission projection; see selection.test).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { USER, authoringOf, decisionOf, makeMergeFixture } from './fixture.ts'
import { MERGED_RUNBOOKS, PAIR, mergedDeployMd, rawApply, seedDeployScenario } from './scenario.ts'

test('MG-14: candidate identity is the DB skill id (directory name), even when frontmatter name differs or collides', async () => {
  const f = await makeMergeFixture()
  try {
    const mismatched = (name: string): string => `---\nname: other-name\ndescription: "same capability"\n---\n\n# ${name}\n\n## Steps\n\nDo the same thing.\n`
    await rawApply(f, [
      { path: 'skills/dir-one/SKILL.md', text: mismatched('dir-one') },
      { path: 'markers/dir-one/.hermes-managed', text: '' },
      { path: 'skills/dir-two/SKILL.md', text: mismatched('dir-two') },
      { path: 'markers/dir-two/.hermes-managed', text: '' },
    ])
    // the DB skill ids are authoritative (dir-one / dir-two), not the shared frontmatter name
    assert.deepEqual(f.skill.list(), ['dir-one', 'dir-two'])
    const discovery = f.merge.candidates()
    assert.equal(discovery.skills, 2)
    assert.equal(discovery.candidates.length, 1)
    const found = discovery.candidates[0]!
    assert.equal(found.a, 'dir-one')
    assert.equal(found.b, 'dir-two')
    assert.equal(found.pairKey, 'dir-one\u0000dir-two')
    assert.equal(discovery.excluded.length, 0, 'both DB skills are managed; frontmatter mismatch does not break admission')
    assert.equal(discovery.selected.length, 1)
    assert.deepEqual(found.reasons, ['duplicate'])
    assert.equal(found.pairKey.includes('other-name'), false)
  } finally {
    await f.close()
  }
})

test('MG-01/02/05/13: no ledger/journal/staging tree exists; the authoring stage is in-memory and failure leaves no row/proposal', async () => {
  const f = await seedDeployScenario({ 'merge.mergeApproval': true })
  try {
    // no staging tree / pair ledger files/dirs are created by opening or failing authoring (paths under the temp home)
    const stageRoot = f.paths.stageRoot
    const homeFilesBefore = f.home.read((reader) => reader.listPaths({ includeDeleted: true }).map((row) => row.path).filter((path) => path.startsWith('merge/') || path.startsWith('stage/')))
    assert.deepEqual(homeFilesBefore, [], 'no merge/* or stage/* logical paths exist in the DB projection')
    // in-memory stage: opening does not touch disk
    const opened = f.merge.openStage({ actor: USER, origin: 'command', pair: PAIR, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
    assert.equal(f.merge.openStageCount, 1)
    assert.equal(existsSync(stageRoot), false, 'opening the in-memory stage creates no staging directory')
    if (opened.ok) f.merge.closeStage(opened.runId)
    assert.equal(f.merge.openStageCount, 0)
    // a failed authoring round leaves no proposal/row and clears the stage
    const failed = await f.merge.runAuthoring({ actor: USER, origin: 'command', pair: PAIR, decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), childId: 'c-fail' })
    assert.equal(failed.ok, false)
    assert.deepEqual([failed.ok, !failed.ok ? failed.code : null], [false, 'NEEDS_LIVE_SESSION'])
    assert.equal(f.merge.view().counts.pending, 0)
    assert.equal(f.merge.rows({ queue: 'pending' }).rows.length, 0)
    assert.equal(f.merge.openStageCount, 0)
    // a submitted (pending) proposal needs no journal/recovery artifact: only proposal/tx rows, no merge/* paths
    const built = f.merge.planMerge({ actor: USER, origin: 'command', decision: decisionOf({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR }), pair: PAIR, authoring: authoringOf(mergedDeployMd(), [...MERGED_RUNBOOKS]) })
    assert.equal(built.ok, true)
    if (!built.ok) return
    const submitted = await f.merge.submit(built.plan)
    assert.equal(submitted.ok && submitted.pending, true)
    const stillNoJournal = f.home.read((reader) => reader.listPaths({ includeDeleted: true }).map((row) => row.path).filter((path) => path.startsWith('merge/') || path.startsWith('stage/')))
    assert.deepEqual(stillNoJournal, [], 'pending merge plans are Proposal rows only; no merge/* journal or staging index')
    assert.equal(existsSync(stageRoot), false)
    const post = f.home.read((reader) => reader.listPaths({ includeDeleted: true }).map((row) => row.path).filter((path) => path.startsWith('merge/') || path.startsWith('stage/')))
    assert.deepEqual(post, [], 'still no merge/* or stage/* second-state paths')
  } finally {
    await f.close()
  }
})

test('MG-09: a missing body is a typed SKILL_NOT_FOUND (never a forged empty string); live/archive sides resolve exact ids', async () => {
  const f = await seedDeployScenario()
  try {
    // missing live side
    assert.throws(() => f.merge.body({ id: '', name: 'ghost', side: 'live' }), (error: unknown) => (error as { code?: string }).code === 'SKILL_NOT_FOUND')
    // existing live body is returned verbatim with its byte count
    const live = f.merge.body({ id: '', name: 'deploy-alpha', side: 'live' })
    assert.equal(live.text.includes('Part of the deploy-service umbrella.'), true)
    assert.equal(live.truncated, false)
    assert.equal(live.totalBytes, Buffer.byteLength(live.text, 'utf8'))
    // archive side absent before any merge -> typed SKILL_NOT_FOUND (not '')
    assert.throws(() => f.merge.body({ id: '', name: 'deploy-alpha', side: 'archive' }), (error: unknown) => (error as { code?: string }).code === 'SKILL_NOT_FOUND')
    // invalid side -> typed bad-query
    assert.throws(() => f.merge.body({ id: '', name: 'deploy-alpha', side: 'bogus' as 'live' }), (error: unknown) => {
      const e = error as { code?: string; params?: { reason?: string; field?: string } }
      return e.code === 'PLAN_INVALID' && e.params?.reason === 'merge-bad-query' && e.params?.field === 'side'
    })
  } finally {
    await f.close()
  }
})
