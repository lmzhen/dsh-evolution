import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { freshVault, human } from './helpers.ts'

const SKILL = 'skills/demo/SKILL.md'
const GONE = 'archive/old/SKILL.md'

function skillText(version: number): string {
  return `---\nname: demo\ndescription: Demo skill\n---\n\n# Demo\n\nversion ${version}\n`
}

test('path-history projection is built once per vault head, reused across reads, and invalidated by a new commit', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const c1 = await vault.commit({
      base: 0, intent: 'skill.create', summary: 'create demo',
      changes: [{ op: 'put', path: SKILL, blob: vault.putText(skillText(1), 'skill-doc') }],
    }, { actor: human, origin: 'ui' })
    const c2 = await vault.commit({
      base: c1.headSeq, intent: 'skill.archive', summary: 'archive old',
      changes: [{ op: 'put', path: GONE, blob: vault.putText('archived body', 'archive-doc') }],
    }, { actor: human, origin: 'ui' })
    const c3 = await vault.commit({
      base: c2.headSeq, intent: 'skill.archive', summary: 'remove archive old',
      changes: [{ op: 'delete', path: GONE }],
    }, { actor: human, origin: 'ui' })
    const revOf = (seq: number): number => vault.db.getCommitGlobalRev(seq)

    let scans = 0
    const limits: Array<number | undefined> = []
    const original = vault.db.listCommitChanges.bind(vault.db)
    vault.db.listCommitChanges = (limit?: number) => { scans += 1; limits.push(limit); return original(limit) }

    // First read builds the projection with ONE compact changes scan; includeDeleted reuses it.
    const first = home.read((reader) => reader.listPaths({ includeDeleted: true }))
    assert.equal(scans, 1)
    assert.equal(limits[0], Number.MAX_SAFE_INTEGER, 'history index must not truncate at 100k commits')
    const skillRow = first.find((row) => row.path === SKILL)
    assert.equal(skillRow?.updatedTx, c1.commit.id)
    assert.equal(skillRow?.updatedRev, revOf(c1.commit.seq))
    const goneRow = first.find((row) => row.path === GONE)
    assert.deepEqual(goneRow, {
      path: GONE, kind: 'archive', skillId: 'old', contentHash: null, materializedHash: null, diskSize: null,
      diskMtimeMs: null, mode: 0o644, deleted: true, updatedTx: c3.commit.id, updatedRev: revOf(c3.commit.seq),
    })

    // New reader instances at the same head hit the shared read-only projection (listPaths/getPath).
    const plain = home.read((reader) => reader.listPaths())
    assert.equal(scans, 1)
    assert.equal(plain.some((row) => row.path === GONE), false, 'deleted archive rows require includeDeleted')
    const viaGet = home.read((reader) => reader.getPath(SKILL))
    assert.equal(viaGet?.updatedTx, c1.commit.id)
    assert.equal(viaGet?.updatedRev, revOf(c1.commit.seq))
    assert.equal(scans, 1)

    // Another vault instance never shares the first vault's projection.
    const other = await freshVault()
    try {
      const otherCommit = await other.vault.commit({
        base: 0, intent: 'skill.create', summary: 'other skill',
        changes: [{ op: 'put', path: 'skills/other/SKILL.md', blob: other.vault.putText(skillText(9), 'skill-doc') }],
      }, { actor: human, origin: 'ui' })
      const otherHome = new VaultMemoryHome(other.vault)
      const otherRows = otherHome.read((reader) => reader.listPaths({ includeDeleted: true }))
      assert.deepEqual(otherRows.map((row) => row.path), ['skills/other/SKILL.md'])
      assert.equal(otherRows[0]?.updatedTx, otherCommit.commit.id)
      assert.equal(scans, 1, 'unrelated vault reads do not touch the first vault cache')
    } finally { other.vault.close() }

    // A new commit advances head: the next read rebuilds once and reports the newest touching commit.
    const c4 = await vault.commit({
      base: c3.headSeq, intent: 'skill.update', summary: 'update demo',
      changes: [{ op: 'put', path: SKILL, blob: vault.putText(skillText(2), 'skill-doc') }],
    }, { actor: human, origin: 'ui' })
    const after = home.read((reader) => reader.listPaths({ includeDeleted: true }))
    assert.equal(scans, 2)
    assert.equal(limits[1], Number.MAX_SAFE_INTEGER)
    const updated = after.find((row) => row.path === SKILL)
    assert.equal(updated?.updatedTx, c4.commit.id)
    assert.equal(updated?.updatedRev, revOf(c4.commit.seq))
    const stillGone = after.find((row) => row.path === GONE)
    assert.equal(stillGone?.deleted, true)
    assert.equal(stillGone?.updatedTx, c3.commit.id)
    assert.equal(stillGone?.updatedRev, revOf(c3.commit.seq))
    home.read((reader) => reader.listPaths())
    assert.equal(scans, 2, 'the rebuilt projection is reused at the new head')
  } finally { vault.close() }
})
